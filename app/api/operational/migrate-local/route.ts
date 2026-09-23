import { NextResponse } from "next/server";
import { authErrorResponse, AuthError } from "@/lib/server/auth";
import { requireOperationalActor, logOperationalFailure } from "@/lib/server/operational/authz";
import { previewLocalOperationalData } from "@/lib/migrate/local-operational-import";
import type { TemporaryLocalData } from "@/services/data/temporaryLocalDataStore";
import { createSupabaseAdminClient, hasSupabaseAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured } from "@/lib/supabase/config";

type MigrateBody = {
  mode: "preview" | "import";
  localData?: TemporaryLocalData | null;
  confirmImport?: boolean;
  backupAcknowledged?: boolean;
};

/**
 * Controlled local → Supabase migration.
 * - preview: inspect counts/duplicates without writing
 * - import: upsert into authenticated business only after explicit confirm
 * Blocks synthetic demo imports into non-demo businesses.
 */
export async function POST(request: Request) {
  if (!isSupabaseConfigured() || !hasSupabaseAdminClient()) {
    return NextResponse.json({ error: "Operational backend is not configured." }, { status: 503 });
  }

  try {
    const actor = await requireOperationalActor({ write: true });
    if (actor.role !== "owner" && actor.role !== "admin") {
      throw new AuthError("Only owner/admin can migrate local operational data.", 403);
    }

    const body = (await request.json()) as MigrateBody;
    const preview = previewLocalOperationalData(body.localData || null);

    if (body.mode === "preview") {
      return NextResponse.json({ ok: true, preview, targetBusinessId: actor.businessId, targetBusinessGroupId: actor.businessGroupId });
    }

    if (body.mode !== "import") {
      return NextResponse.json({ error: "mode must be preview or import." }, { status: 400 });
    }
    if (!body.confirmImport || !body.backupAcknowledged) {
      return NextResponse.json({ error: "Import requires confirmImport and backupAcknowledged." }, { status: 400 });
    }
    if (!body.localData) {
      return NextResponse.json({ error: "localData is required for import." }, { status: 400 });
    }
    if (preview.isDemo && !actor.isDemo) {
      throw new AuthError("Synthetic demo data cannot be imported into a real merchant account.", 403);
    }

    const admin = createSupabaseAdminClient();
    const bg = actor.businessGroupId;
    const data = body.localData;
    const imported: Record<string, number> = {};
    const conflicts: string[] = [];

    // Locations
    for (const location of data.locations || []) {
      const { error } = await admin.from("inventory_locations").upsert({
        id: location.id,
        business_group_id: bg,
        name: location.name,
        location_type: location.location_type,
        is_active: true,
      });
      if (error) conflicts.push(`location ${location.id}: ${error.message}`);
      else imported.locations = (imported.locations || 0) + 1;
    }

    // Parties
    for (const party of data.parties || []) {
      const { error } = await admin.from("external_parties").upsert({
        id: party.id,
        business_group_id: bg,
        name: party.name,
        party_type: party.party_type,
        phone: party.phone,
        notes: party.notes,
      });
      if (error) conflicts.push(`party ${party.id}: ${error.message}`);
      else imported.parties = (imported.parties || 0) + 1;
    }

    // Products
    for (const product of data.products || []) {
      const { error } = await admin.from("products").upsert({
        id: product.id,
        business_group_id: bg,
        title: product.title,
        product_type: product.product_type || product.category || "item",
        category: product.category,
        status: product.status || "active",
        current_entity_id: product.current_entity_id,
        current_location_id: product.current_location_id,
        supplier_id: product.supplier_id,
        palki_sku: product.palki_sku,
        barcode: product.barcode,
        internal_code: product.business_product_code || product.barcode,
      });
      if (error) conflicts.push(`product ${product.id}: ${error.message}`);
      else imported.products = (imported.products || 0) + 1;
    }

    // Inventory units
    for (const unit of data.inventoryUnits || []) {
      const { error } = await admin.from("inventory_units").upsert({
        id: unit.id,
        product_id: unit.product_id,
        company_entity_id: unit.company_entity_id,
        location_id: unit.location_id,
        sku: unit.sku,
        barcode: unit.barcode,
        quantity: unit.quantity,
        status: unit.status === "transferred" ? "in_transit" : unit.status,
        cost_price: unit.cost_price,
        selling_price: unit.selling_price,
        received_date: unit.received_date,
      });
      if (error) conflicts.push(`unit ${unit.id}: ${error.message}`);
      else imported.inventoryUnits = (imported.inventoryUnits || 0) + 1;
    }

    // Purchases + lines (confirmed only)
    for (const purchase of data.purchases || []) {
      const { error } = await admin.from("purchase_entries").upsert({
        id: purchase.id,
        business_group_id: bg,
        company_entity_id: purchase.company_entity_id,
        supplier_id: purchase.supplier_id,
        invoice_number: purchase.invoice_number,
        invoice_date: purchase.invoice_date,
        status: purchase.status,
        subtotal: purchase.subtotal,
        tax_total: purchase.tax_total,
        total: purchase.total,
        created_by: actor.userId,
      });
      if (error) conflicts.push(`purchase ${purchase.id}: ${error.message}`);
      else imported.purchases = (imported.purchases || 0) + 1;
    }
    for (const line of data.purchaseLines || []) {
      const { error } = await admin.from("purchase_line_items").upsert({
        id: line.id,
        purchase_entry_id: line.purchase_entry_id,
        product_id: line.product_id,
        raw_description: line.raw_description,
        quantity: line.quantity,
        unit: line.unit,
        rate: line.rate,
        hsn_code: line.hsn_code,
        gst_rate: line.gst_rate,
        line_total: line.line_total,
        is_new_product: line.is_new_product,
        internal_code: line.internal_code,
      });
      if (error) conflicts.push(`purchase_line ${line.id}: ${error.message}`);
      else imported.purchaseLines = (imported.purchaseLines || 0) + 1;
    }

    // Sales
    for (const sale of data.saleEntries || []) {
      const { error } = await admin.from("sale_entries").upsert({
        id: sale.id,
        business_group_id: bg,
        company_entity_id: sale.company_entity_id,
        invoice_number: sale.invoice_number,
        sale_date: sale.sale_date,
        total: sale.total,
        status: sale.status,
        customer_name: sale.customer_name,
        created_by: actor.userId,
      });
      if (error) conflicts.push(`sale ${sale.id}: ${error.message}`);
      else imported.sales = (imported.sales || 0) + 1;
    }

    // Movements (append-ish via upsert)
    for (const movement of data.movements || []) {
      const { error } = await admin.from("inventory_movements").upsert({
        id: movement.id,
        business_group_id: bg,
        product_id: movement.product_id,
        from_entity_id: movement.from_entity_id,
        to_entity_id: movement.to_entity_id,
        from_location_id: movement.from_location_id,
        to_location_id: movement.to_location_id,
        movement_type: movement.movement_type,
        quantity: movement.quantity,
        reason: movement.reason,
        authorized_by: actor.userId,
        created_by: actor.userId,
        created_at: movement.created_at,
      });
      if (error) conflicts.push(`movement ${movement.id}: ${error.message}`);
      else imported.movements = (imported.movements || 0) + 1;
    }

    await logOperationalFailure({
      businessId: actor.businessId,
      operation: "local_import",
      actorUserId: actor.userId,
      errorCategory: conflicts.length ? "import_partial" : "import_ok",
      message: conflicts.length ? `Imported with ${conflicts.length} conflicts` : "Local import completed",
      metadata: { imported, conflictCount: conflicts.length },
    });

    // Source localStorage is NOT cleared — caller must confirm separately.
    return NextResponse.json({
      ok: true,
      imported,
      conflicts: conflicts.slice(0, 100),
      conflictCount: conflicts.length,
      note: "Source local data preserved until you explicitly clear it after verification.",
    });
  } catch (error) {
    return authErrorResponse(error);
  }
}

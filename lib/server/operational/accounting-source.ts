import type { AccountingLocalEntityType } from "@/lib/integrations/accounting/types";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

type Admin = ReturnType<typeof createSupabaseAdminClient>;

/**
 * Builds an accounting payload from the posted row that belongs to this business.
 * Client-supplied amounts are never used.
 */
export async function deriveAccountingSnapshot(
  admin: Admin,
  businessGroupId: string,
  entityType: AccountingLocalEntityType,
  entityId: string,
): Promise<Record<string, unknown> | null> {
  if (entityType === "sales_invoice") {
    const { data: sale, error } = await admin
      .from("sale_entries")
      .select("id, invoice_number, customer_id, sale_date, business_group_id")
      .eq("id", entityId)
      .eq("business_group_id", businessGroupId)
      .maybeSingle();
    if (error || !sale) return null;
    // The legacy connector assumes exclusive per-item rates and cannot represent
    // visit-level charges, return-credit allocation, or custom-order lines yet.
    // Fail closed rather than export an invoice with GST added twice.
    const { data: workspace, error: workspaceError } = await admin.from("sales_visits").select("id").eq("sale_id", sale.id).maybeSingle();
    if (workspace) throw new Error("Sales v3 external export needs the inclusive-price/credit mapping. The internal accounting entry is retained.");
    if (workspaceError && !["42P01", "PGRST205"].includes(workspaceError.code)) throw new Error("Could not verify the invoice price basis for accounting export.");
    const { data: lines, error: lineError } = await admin
      .from("sale_line_items")
      .select("product_id, quantity, selling_price, discount, gst_rate")
      .eq("sale_entry_id", sale.id);
    if (lineError) throw new Error(lineError.message);
    return {
      id: sale.id,
      reference: sale.invoice_number || sale.id,
      customerId: sale.customer_id || "",
      invoiceDate: sale.sale_date,
      lines: (lines || []).map((line) => ({
        itemId: line.product_id,
        quantity: Number(line.quantity || 0),
        rate: Number(line.selling_price || 0),
        discount: line.discount == null ? null : Number(line.discount),
        gstRate: line.gst_rate == null ? null : Number(line.gst_rate),
      })),
    };
  }

  if (entityType === "purchase_entry") {
    const { data: purchase, error } = await admin
      .from("purchase_entries")
      .select("id, invoice_number, supplier_id, invoice_date, business_group_id, status")
      .eq("id", entityId)
      .eq("business_group_id", businessGroupId)
      .maybeSingle();
    if (error || !purchase || purchase.status === "received") return null;
    const { data: lines, error: lineError } = await admin
      .from("purchase_line_items")
      .select("product_id, quantity, rate, gst_rate, raw_description, unit")
      .eq("purchase_entry_id", purchase.id);
    if (lineError) throw new Error(lineError.message);
    return {
      id: purchase.id,
      reference: purchase.invoice_number || purchase.id,
      supplierId: purchase.supplier_id || "",
      billDate: purchase.invoice_date,
      vendorInvoiceNumber: purchase.invoice_number,
      lines: (lines || []).map((line) => ({
        itemId: line.product_id,
        description: line.raw_description,
        quantity: Number(line.quantity || 0),
        rate: Number(line.rate || 0),
        gstRate: line.gst_rate == null ? null : Number(line.gst_rate),
        unit: line.unit,
      })),
    };
  }

  if (entityType === "sales_return") {
    const { data, error } = await admin
      .from("sales_returns")
      .select("id, sale_id, product_id, quantity, refund_amount, reason, business_group_id, created_at")
      .eq("id", entityId)
      .eq("business_group_id", businessGroupId)
      .maybeSingle();
    if (error || !data) return null;
    const { data: sale } = await admin
      .from("sale_entries")
      .select("customer_id")
      .eq("id", data.sale_id)
      .maybeSingle();
    return {
      id: data.id,
      reference: data.id,
      customerId: sale?.customer_id || "",
      originalSalesInvoiceId: data.sale_id,
      returnDate: String(data.created_at || "").slice(0, 10),
      notes: data.reason,
      lines: [{
        itemId: data.product_id,
        quantity: Number(data.quantity || 0),
        rate: Number(data.refund_amount || 0),
      }],
    };
  }

  if (entityType === "purchase_return") {
    const { data, error } = await admin
      .from("purchase_returns")
      .select("id, purchase_entry_id, product_id, quantity, total_amount, reason, supplier_id, created_at")
      .eq("id", entityId)
      .maybeSingle();
    if (error || !data) return null;
    const { data: purchase } = await admin
      .from("purchase_entries")
      .select("id, business_group_id, supplier_id")
      .eq("id", data.purchase_entry_id)
      .eq("business_group_id", businessGroupId)
      .maybeSingle();
    if (!purchase) return null;
    return {
      id: data.id,
      reference: data.id,
      supplierId: data.supplier_id || purchase.supplier_id || "",
      originalPurchaseId: data.purchase_entry_id,
      returnDate: String(data.created_at || "").slice(0, 10),
      reason: data.reason,
      lines: [{
        itemId: data.product_id,
        quantity: Number(data.quantity || 0),
        rate: Number(data.quantity)>0?Number(data.total_amount || 0)/Number(data.quantity):0,
      }],
    };
  }

  if (entityType === "item") {
    const { data, error } = await admin
      .from("products")
      .select("id, title, internal_code, business_group_id")
      .eq("id", entityId)
      .eq("business_group_id", businessGroupId)
      .maybeSingle();
    if (error || !data) return null;
    return { id: data.id, name: data.title || "Item", sku: data.internal_code || null };
  }

  if (entityType === "supplier") {
    const { data, error } = await admin
      .from("external_parties")
      .select("id, name, phone, business_group_id")
      .eq("id", entityId)
      .eq("business_group_id", businessGroupId)
      .maybeSingle();
    if (error || !data) return null;
    return { id: data.id, name: data.name || "Supplier", phone: data.phone || null };
  }

  const { data, error } = await admin
    .from("customers")
    .select("id, name, phone, business_group_id")
    .eq("id", entityId)
    .eq("business_group_id", businessGroupId)
    .maybeSingle();
  if (error || !data) return null;
  return { id: data.id, name: data.name || "Customer", phone: data.phone || null };
}

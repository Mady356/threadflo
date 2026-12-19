import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import {
  requireOperationalActor,
  assertOperationRole,
} from "@/lib/server/operational/authz";
import { assertCaptureAccess } from "@/lib/server/capture-access";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { resolveCandidates } from "@/lib/scanner/identity";
import { UUID } from "@/lib/server/sales-workspace";
import { purchaseReversalLines } from "@/lib/threadflo/purchase-reversal";
import {
  calculate,
  type VoucherDocument,
} from "@/lib/threadflo/voucher-config";
import { invoiceInterstate } from "@/lib/threadflo/purchase-invoice";
import { purchaseFinancialPosition, type PurchaseFinancialState } from "@/lib/threadflo/purchase-financial-basis";
export async function GET(request: Request) {
  try {
    const actor = await requireOperationalActor();
    assertOperationRole(actor.role, "purchase_return");
    const params = new URL(request.url).searchParams,
      id = params.get("id") || "",
      code = params.get("code") || "";
    if (!UUID.test(id) || code.length > 160)
      throw new AuthError("Invalid purchase or item code.", 400);
    const db = createSupabaseAdminClient();
    const purchase = await db
      .from("purchase_entries")
      .select(
        "id,company_entity_id,supplier_id,total,invoice_number,invoice_date",
      )
      .eq("id", id)
      .eq("business_group_id", actor.businessGroupId)
      .maybeSingle();
    if (purchase.error || !purchase.data)
      throw new AuthError("Purchase unavailable.", 404);
    const p = purchase.data;
    await assertCaptureAccess(db, actor, p.company_entity_id, "invoice");
    if (params.get("view") === "pieces") {
      const offset = Number(params.get("offset") || 0);
      if (!Number.isSafeInteger(offset) || offset < 0 || offset > 2147483647)
        throw new AuthError("Invalid return piece page.", 400);
      const { data, error } = await db.rpc("purchase_return_piece_page", {
        p_business: actor.businessId, p_group: actor.businessGroupId, p_actor: actor.userId,
        p_purchase: id, p_query: code, p_offset: offset,
      });
      if (error) throw new AuthError("Could not load original pieces. Retry to refresh availability.", 503);
      return NextResponse.json(data, { headers: { "Cache-Control": "private, no-store" } });
    }
    const [lines, state, locations, receipt] = await Promise.all([
      db
        .from("purchase_line_items")
        .select("id,product_id,quantity,line_total")
        .eq("purchase_entry_id", id),
      db.rpc("purchase_financial_state", { p_business: actor.businessId, p_group: actor.businessGroupId, p_actor: actor.userId, p_purchase: id }),
      db
        .from("inventory_locations")
        .select("id,name")
        .eq("company_entity_id", p.company_entity_id),
      db
        .from("purchase_invoice_receipts")
        .select("document,line_ids")
        .eq("purchase_id", id)
        .eq("business_id", actor.businessId)
        .maybeSingle(),
    ]);
    if (lines.error || state.error || locations.error || receipt.error)
      throw new AuthError(
        "Could not load reversal details. Retry without leaving this screen.",
        503,
      );
    const financialState = state.data as PurchaseFinancialState;
    const returns = { data: financialState.returns };
    const ids = Array.from(
      new Set((lines.data || []).map((l) => l.product_id)),
    );
    const [products, stock, supplier] = await Promise.all([
      ids.length
        ? db
            .from("products")
            .select("id,internal_code,title,image_url,metadata")
            .in("id", ids)
            .eq("business_group_id", actor.businessGroupId)
        : Promise.resolve({ data: [], error: null }),
      db.rpc("purchase_return_availability", {
        p_business: actor.businessId,
        p_group: actor.businessGroupId,
        p_actor: actor.userId,
        p_purchase: id,
      }),
      db
        .from("external_parties")
        .select("name")
        .eq("id", p.supplier_id)
        .eq("business_group_id", actor.businessGroupId)
        .maybeSingle(),
    ]);
    if (products.error || stock.error || supplier.error)
      throw new AuthError("Could not load return availability.", 503);
    const availableRows = (Array.isArray(stock.data) ? stock.data : []) as {
      product_id: string;
      location_id: string;
      quantity: number;
      identified?: number;
      metadata: Record<string, string>;
    }[];
    // Stock received on a colourway still belongs to the design's purchase line.
    // Read each unknown product's design so the line can count its colourways' stock.
    const colourwayIds = [...new Set(availableRows.map((u) => u.product_id).filter((pid) => !ids.includes(pid)))];
    const colourways = colourwayIds.length
      ? await db.from("products").select("id,parent_product_id").in("id", colourwayIds).eq("business_group_id", actor.businessGroupId)
      : { data: [], error: null };
    if (colourways.error) throw new AuthError("Could not load return availability.", 503);
    const designOf = new Map((colourways.data || []).map((row) => [row.id as string, row.parent_product_id as string]));
    const stockRows = availableRows.map((unit) => ({ ...unit, product_id: designOf.get(unit.product_id) || unit.product_id }));
    let rows;
    try {
      rows = purchaseReversalLines(
        Number(p.total),
        lines.data || [],
        returns.data || [],
        Object.fromEntries(
          (products.data || []).map((x) => [x.id, x.internal_code]),
        ),
      );
    } catch {
      throw new AuthError(
        "Saved invoice amounts or quantities need review before reversal.",
        409,
      );
    }
    let financial = null;
    const document = receipt.data?.document as VoucherDocument | undefined;
    if (
      document?.form === "pe" &&
      Array.isArray(document.lines) &&
      document.h
    ) {
      const t = calculate(document, invoiceInterstate(document));
      if (Number.isFinite(t.net) && Math.abs(t.net - Number(p.total)) < 0.011)
        financial = {
          total: t.net,
          base: t.taxable,
          cgst: t.cgst,
          sgst: t.sgst,
          igst: t.igst,
          other: t.net - t.taxable - t.cgst - t.sgst - t.igst,
        };
    }
    let items: any[] = [];
    if (document?.form === "pe" && Array.isArray(receipt.data?.line_ids)) {
      const position = purchaseFinancialPosition(document, Number(p.total), financialState), bases = position.bases;
      items = document.lines
        .flatMap((line, index) => {
          const sourceLine = receipt.data!.line_ids[index],
            source = lines.data?.find((row) => row.id === sourceLine);
          if (!source || source.product_id !== line.pid) return [];
          const sourceReturns = (returns.data || []).filter(
            (row) => row.product_id === line.pid,
          );
          // Historical product-only returns cannot be assigned to one of several
          // differently priced source lines without an explicit reconciliation.
          if (
            sourceReturns.some((row) => !row.metadata?.sourceLine) &&
            document.lines.filter((row) => row.pid === line.pid).length > 1
          )
            return [];
          const returned = sourceReturns
            .filter(
              (row) =>
                row.metadata?.sourceLine === sourceLine ||
                !row.metadata?.sourceLine,
            )
            .reduce((sum, row) => sum + Number(row.quantity), 0);
          const available = stockRows.filter(
            (unit) =>
              unit.product_id === line.pid &&
              unit.metadata?.purchaseLineId === sourceLine &&
              !unit.metadata?.condition,
          );
          const variants = [
            ...available
              .reduce((map, unit) => {
                const colour = String(unit.metadata?.pieceColour || ""),
                  size = String(unit.metadata?.pieceSize || ""),
                  key = JSON.stringify([colour, size]),
                  group = map.get(key) || {
                    colour,
                    size,
                    identified: 0,
                    availability: [] as {
                      locationId: string;
                      quantity: number;
                    }[],
                  };
                group.identified += Number(unit.identified || 0);
                const location = group.availability.find(
                  (row) => row.locationId === unit.location_id,
                );
                if (location) location.quantity += Number(unit.quantity);
                else
                  group.availability.push({
                    locationId: unit.location_id,
                    quantity: Number(unit.quantity),
                  });
                map.set(key, group);
                return map;
              }, new Map<string, { colour: string; size: string; identified: number; availability: { locationId: string; quantity: number }[] }>())
              .values(),
          ];
          return variants.map((variant) => ({
            id: JSON.stringify([sourceLine, variant.colour, variant.size]),
            sourceLine,
            productId: line.pid,
            name: line.name,
            ...(line.photo && !line.photo.startsWith("blob:") ? {photo: line.photo} : {}),
            code: line.code,
            supplierCode: line.supplierCode,
            unit: line.unit || "pcs",
            colour: variant.colour,
            size: variant.size,
            availability: variant.availability,
            identified: variant.identified,
            quantity: Math.min(
              Number(source.quantity) - returned,
              variant.availability.reduce((sum, row) => sum + row.quantity, 0),
            ),
            returned,
            basis: bases[index],
          }));
        })
        .filter((item) => item.quantity > 0);
    }
    let scanItemIds: string[] = [];
    if (code) {
      const resolution=await db.rpc("scanner_label_candidates",{p_group:actor.businessGroupId,p_entity:p.company_entity_id,p_location:null,p_code:code,p_production:false,p_user:actor.userId});
      if(resolution.error)throw new AuthError("Barcode lookup unavailable. Search the original purchase or retry.",503);
      const result=resolveCandidates(resolution.data);
      if(result.kind==="ambiguous")throw new AuthError("Several records share this label. Select the exact item from the original purchase.",409);
      const stock=result.kind==="match" && (result.record.kind==="lot" || result.record.kind==="piece") ? result.record : null;
      const scanned=stock ? await db.from("inventory_units").select("product_id,status,quantity,metadata").eq("company_entity_id",p.company_entity_id).eq("id",stock.id) : {data:[],error:null};
      if(scanned.error)throw new AuthError("Barcode lookup unavailable. Search the original purchase or retry.",503);
      const units=(scanned.data || []).map(unit=>({...unit,product_id:designOf.get(unit.product_id)||unit.product_id}));
      scanItemIds = items
        .filter((item) =>
          stock
            ? units.some(
                (unit) =>
                  unit.metadata?.purchaseId === id &&
                  unit.status === "in_stock" &&
                  Number(unit.quantity) > 0 &&
                  !unit.metadata?.condition &&
                  !unit.metadata?.reservation &&
                  unit.metadata?.ownership !== "customer" &&
                  unit.metadata?.inventoryStage !== "wip" &&
                  unit.product_id === item.productId &&
                  unit.metadata?.purchaseLineId === item.sourceLine &&
                  String(unit.metadata?.pieceColour || "") === item.colour &&
                  String(unit.metadata?.pieceSize || "") === item.size,
              )
            : [item.code, item.supplierCode].some(
                (value) =>
                  String(value || "")
                    .trim()
                    .toLowerCase() === code.toLowerCase(),
              ),
        )
        .map((item) => item.id);
    }
    return NextResponse.json(
      {
        purchaseId: id,
        entity: p.company_entity_id,
        supplierId: p.supplier_id,
        supplier: supplier.data?.name || "Supplier",
        invoice: p.invoice_number,
        reference: document?.h.vchr && document.h.vchr!=='Auto on confirmation'?document.h.vchr:p.invoice_number,
        date: p.invoice_date,
        total: Number(p.total),
        financialVersion: financialState.version,
        sourceUrl: document?.sourceUrl,
        financial,
        items,
        scanItemIds,
        lines: rows.map((row) => {
          const product = products.data?.find(
            (product) => product.id === row.productId,
          );
          const eligible = stockRows.filter(
            (unit) =>
              unit.product_id === row.productId && !unit.metadata?.condition,
          );
          return {
            ...row,
            name: product?.title || row.code,
            photo: product?.image_url,
            supplierCode: product?.metadata?.supplier_item_code || "",
            unit: eligible[0]?.metadata?.unit || "pcs",
            availability: (locations.data || []).map((location) => ({
              locationId: location.id,
              quantity: eligible
                .filter((unit) => unit.location_id === location.id)
                .reduce((sum, unit) => sum + Number(unit.quantity), 0),
            })),
          };
        }),
        locations: locations.data || [],
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return authErrorResponse(error);
  }
}

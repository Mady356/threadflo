import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import {
  requireOperationalActor,
  assertOperationRole,
} from "@/lib/server/operational/authz";
import { assertCaptureAccess } from "@/lib/server/capture-access";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { UUID } from "@/lib/server/sales-workspace";
import { savedPurchaseFor, seesBuyingPrices } from "@/lib/buying-prices";
import { purchaseReturnReason } from "@/lib/threadflo/purchase-linked-history";
export async function GET(request: Request) {
  try {
    const actor = await requireOperationalActor();
    assertOperationRole(actor.role, "purchase_inward");
    // Staff see what came and who saved it. Amounts, returns and corrections are for people who see buying prices.
    const hidden = !seesBuyingPrices(actor.role);
    const id = new URL(request.url).searchParams.get("purchase") || "";
    if (!UUID.test(id)) throw new AuthError("Choose a purchase.", 400);
    const db = createSupabaseAdminClient(),
      purchase = await db
        .from("purchase_entries")
        .select("id,company_entity_id,supplier_id,invoice_number,invoice_date,total,created_at,created_by")
        .eq("id", id)
        .eq("business_group_id", actor.businessGroupId)
        .maybeSingle();
    if (purchase.error || !purchase.data)
      throw new AuthError("Original purchase unavailable.", 404);
    await assertCaptureAccess(
      db,
      actor,
      purchase.data.company_entity_id,
      "invoice",
    );
    const [receipts, returns, adjustments, credits, original, locations, recorder] = await Promise.all([
      db
        .from("purchase_receiving_events")
        .select("id,created_at,revision,response")
        .eq("business_id", actor.businessId)
        .eq("purchase_id", id)
        .order("created_at"),
      db
        .from("purchase_return_batches")
        .select("id,created_at,request,response")
        .eq("business_id", actor.businessId)
        .eq("purchase_id", id)
        .order("created_at"),
      db
        .from("purchase_amount_adjustments")
        .select("id,created_at,total_delta,reason,accounting_status")
        .eq("business_id", actor.businessId)
        .eq("purchase_id", id)
        .order("created_at"),
      db
        .from("purchase_supplier_credit_notes")
        .select("id,created_at,reference,amount,return_batch_id,adjustment_id")
        .eq("business_id", actor.businessId)
        .eq("purchase_id", id)
        .order("created_at"),
      db
        .from("purchase_invoice_receipts")
        .select("document")
        .eq("business_id", actor.businessId)
        .eq("purchase_id", id)
        .maybeSingle(),
      db
        .from("inventory_locations")
        .select("id,name")
        .eq("company_entity_id", purchase.data.company_entity_id),
      db.from("user_profiles").select("full_name")
        .eq("business_id", actor.businessId)
        .eq("user_id", purchase.data.created_by)
        .maybeSingle(),
    ]);
    if (receipts.error || returns.error || adjustments.error || credits.error || original.error || locations.error)
      throw new AuthError(
        "Linked Purchase history unavailable. Install the reviewed Purchase migrations before using linked events.",
        503,
      );
    return NextResponse.json(
      {
        purchase: {
          id,
          invoice: purchase.data.invoice_number,
          date: purchase.data.invoice_date,
          createdAt: purchase.data.created_at,
          recordedBy: recorder.error ? null : recorder.data?.full_name || null,
          ...(hidden ? {} : { total: Number(purchase.data.total) }),
          supplierId: purchase.data.supplier_id,
          document: savedPurchaseFor(actor.role, original.data?.document || null),
          locations: locations.data || [],
        },
        events: [
          ...(receipts.data || []).map((row) => ({
            id: row.id,
            kind: "receipt",
            at: row.created_at,
            title: "Received items saved",
            detail: `Receipt revision ${row.revision} · same original purchase`,
            href: `/r/${id}`,
          })),
          ...(returns.data || []).map((row) => ({
            id: row.id,
            kind: "return",
            at: row.created_at,
            title: "Purchase return recorded",
            detail: purchaseReturnReason(row.request),
            href: `/purchase/purchase-returns?purchase=${id}&event=${row.id}`,
          })),
          ...(adjustments.data || []).map((row) => ({
            id: row.id,
            kind: "correction",
            at: row.created_at,
            title: "Amount correction recorded",
            detail: `${row.total_delta < 0 ? "Reduction" : "Increase"} ₹${Math.abs(row.total_delta)} · ${row.reason}`,
            href: `/purchase/purchase-returns?purchase=${id}&mode=correction&event=${row.id}`,
          })),
          ...(credits.data || []).map((row) => ({
            id: row.id,
            kind: "credit",
            at: row.created_at,
            title: "Supplier credit note linked",
            detail: `${row.reference} · ₹${row.amount} · refund not settled by this link`,
            href: row.return_batch_id ? `/purchase/purchase-returns?purchase=${id}&event=${row.return_batch_id}` : row.adjustment_id ? `/purchase/purchase-returns?purchase=${id}&mode=correction&event=${row.adjustment_id}&creditNote=${row.id}` : `/r/${id}?creditNote=${row.id}`,
          })),
        ].filter((event) => !hidden || event.kind === "receipt").sort((a, b) => a.at.localeCompare(b.at)),
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return authErrorResponse(error);
  }
}

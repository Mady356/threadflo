import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import {
  requireOperationalActor,
  assertOperationRole,
} from "@/lib/server/operational/authz";
import { assertCaptureAccess } from "@/lib/server/capture-access";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { UUID } from "@/lib/server/sales-workspace";
export async function GET(request: Request) {
  try {
    const actor = await requireOperationalActor();
    assertOperationRole(actor.role, "purchase_return");
    const id = new URL(request.url).searchParams.get("purchase") || "";
    if (!UUID.test(id)) throw new AuthError("Choose a purchase.", 400);
    const db = createSupabaseAdminClient(),
      purchase = await db
        .from("purchase_entries")
        .select("company_entity_id")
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
    const [receipts, returns, adjustments, credits] = await Promise.all([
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
        .select("id,created_at,reference,amount,return_batch_id")
        .eq("business_id", actor.businessId)
        .eq("purchase_id", id)
        .order("created_at"),
    ]);
    if (receipts.error || returns.error || adjustments.error || credits.error)
      throw new AuthError(
        "Linked Purchase history unavailable. Install the reviewed Purchase migrations before using linked events.",
        503,
      );
    return NextResponse.json(
      {
        events: [
          ...(receipts.data || []).map((row) => ({
            id: row.id,
            at: row.created_at,
            title: "Received items saved",
            detail: `Receipt revision ${row.revision} · same original purchase`,
            href: `/r/${id}`,
          })),
          ...(returns.data || []).map((row) => ({
            id: row.id,
            at: row.created_at,
            title: "Purchase return recorded",
            detail: row.request[2],
            href: `/purchase/purchase-returns?purchase=${id}&event=${row.id}`,
          })),
          ...(adjustments.data || []).map((row) => ({
            id: row.id,
            at: row.created_at,
            title: "Amount correction recorded",
            detail: `${row.total_delta < 0 ? "Reduction" : "Increase"} ₹${Math.abs(row.total_delta)} · ${row.reason}`,
            href: `/purchase/purchase-returns?purchase=${id}&mode=correction&event=${row.id}`,
          })),
          ...(credits.data || []).map((row) => ({
            id: row.id,
            at: row.created_at,
            title: "Supplier credit note linked",
            detail: `${row.reference} · ₹${row.amount} · refund not settled by this link`,
            href: `/purchase/purchase-returns?purchase=${id}&event=${row.return_batch_id}`,
          })),
        ].sort((a, b) => a.at.localeCompare(b.at)),
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return authErrorResponse(error);
  }
}

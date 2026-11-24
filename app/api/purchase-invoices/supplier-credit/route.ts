import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { boundedBody } from "@/lib/server/vision-storage";
import { UUID } from "@/lib/server/sales-workspace";
import {
  purchaseCreditTarget,
  requirePurchaseCreditContext,
  assertPurchaseCreditTarget,
} from "@/lib/server/purchase-credit-evidence";
export async function GET(request: Request) {
  try {
    const q = new URL(request.url).searchParams,
      purchaseId = q.get("purchase") || "",
      target = purchaseCreditTarget({
        batchId: q.get("batch"),
        adjustmentId: q.get("adjustment"),
      });
    const context = await requirePurchaseCreditContext(purchaseId, false);
    await assertPurchaseCreditTarget(context, purchaseId, target);
    let query = context.db
      .from("purchase_supplier_credit_notes")
      .select("*")
      .eq("business_id", context.actor.businessId)
      .eq("purchase_id", purchaseId);
    query = target.batchId
      ? query.eq("return_batch_id", target.batchId)
      : query.is("return_batch_id", null);
    query = target.adjustmentId
      ? query.eq("adjustment_id", target.adjustmentId)
      : query.is("adjustment_id", null);
    const { data, error } = await query.order("created_at");
    if (error)
      throw new AuthError("Supplier credit-note evidence is unavailable.", 503);
    return NextResponse.json(
      { notes: data || [] },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return authErrorResponse(error);
  }
}
export async function POST(request: Request) {
  try {
    if (
      request.headers.get("origin") &&
      request.headers.get("origin") !== new URL(request.url).origin
    )
      throw new AuthError("Request not allowed.", 403);
    const body = await (await boundedBody(request, 16 * 1024)).json(),
      resolving = body.action === "resolve",
      target = purchaseCreditTarget(body);
    if (
      !UUID.test(body.id || "") ||
      !UUID.test(body.purchaseId || "") ||
      (!resolving &&
        (typeof body.reference !== "string" ||
          !body.reference.trim() ||
          body.reference.length > 100 ||
          typeof body.amount !== "number" ||
          !Number.isFinite(body.amount) ||
          body.amount <= 0 ||
          typeof body.date !== "string" ||
          !/^\d{4}-\d{2}-\d{2}$/.test(body.date) ||
          (body.attachmentId && !UUID.test(body.attachmentId))))
    )
      throw new AuthError("Review the supplier credit-note details.", 400);
    const context = await requirePurchaseCreditContext(body.purchaseId, true);
    await assertPurchaseCreditTarget(context, body.purchaseId, target);
    const { db, actor } = context;
    if (resolving) {
      const { data, error } = await db.rpc("purchase_financial_resolve", {
        p_business: actor.businessId,
        p_group: actor.businessGroupId,
        p_actor: actor.userId,
        p_purchase: body.purchaseId,
        p_event: body.id,
        p_kind: "credit",
        p_batch: target.batchId,
      });
      if (error)
        throw new AuthError(
          "Could not resolve and fence this credit-note request. Keep its saved details.",
          503,
        );
      if (
        data?.status === "committed" &&
        (data.record.id !== body.id.toLowerCase() ||
          data.record.purchase_id !== body.purchaseId.toLowerCase() ||
          (data.record.return_batch_id || null) !== target.batchId ||
          (data.record.adjustment_id || null) !== target.adjustmentId)
      )
        throw new AuthError(
          "The saved credit note belongs to a different recorded target.",
          409,
        );
      return NextResponse.json(data, {
        headers: { "Cache-Control": "private, no-store" },
      });
    }
    const { data, error } = await db.rpc("purchase_supplier_credit_link", {
      p_business: actor.businessId,
      p_group: actor.businessGroupId,
      p_actor: actor.userId,
      p_purchase: body.purchaseId,
      p_batch: target.batchId,
      p_event: body.id,
      p_request: body,
    });
    if (error)
      throw new AuthError(
        error.code === "23505"
          ? "This supplier credit-note reference is already linked. Inspect that record before adding another."
          : /already_linked/.test(error.message)
            ? "This credit-note request or return is already linked. Inspect the saved record."
            : "Verify the supplier document, date, amount and original purchase. No refund or extra supplier credit was recorded.",
        /function|schema cache/.test(error.message) ? 503 : 409,
      );
    return NextResponse.json(data, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return authErrorResponse(error);
  }
}

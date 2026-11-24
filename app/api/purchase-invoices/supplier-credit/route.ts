import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import {
  requireOperationalActor,
  assertOperationRole,
} from "@/lib/server/operational/authz";
import { assertCaptureAccess } from "@/lib/server/capture-access";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { boundedBody } from "@/lib/server/vision-storage";
import { UUID } from "@/lib/server/sales-workspace";
export async function POST(request: Request) {
  try {
    if (
      request.headers.get("origin") &&
      request.headers.get("origin") !== new URL(request.url).origin
    )
      throw new AuthError("Request not allowed.", 403);
    const actor = await requireOperationalActor({ write: true });
    assertOperationRole(actor.role, "purchase_return");
    const body = await (await boundedBody(request, 16 * 1024)).json();
    const resolving = body.action === "resolve";
    if (
      !UUID.test(body.id || "") ||
      !UUID.test(body.purchaseId || "") ||
      !UUID.test(body.batchId || "") ||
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
    const db = createSupabaseAdminClient(),
      purchase = await db
        .from("purchase_entries")
        .select("company_entity_id")
        .eq("business_group_id", actor.businessGroupId)
        .eq("id", body.purchaseId)
        .maybeSingle();
    if (purchase.error || !purchase.data)
      throw new AuthError("Original purchase unavailable.", 404);
    await assertCaptureAccess(
      db,
      actor,
      purchase.data.company_entity_id,
      "invoice",
    );
    if (resolving) {
      const { data, error } = await db.rpc("purchase_financial_resolve", {
        p_business: actor.businessId,
        p_group: actor.businessGroupId,
        p_actor: actor.userId,
        p_purchase: body.purchaseId,
        p_event: body.id,
        p_kind: "credit",
        p_batch: body.batchId,
      });
      if (error)
        throw new AuthError(
          "Could not resolve and fence this credit-note request. Keep its saved details.",
          503,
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
      p_batch: body.batchId,
      p_event: body.id,
      p_request: body,
    });
    if (error)
      throw new AuthError(
        error.code === "23505"
          ? "This supplier credit-note reference is already linked. Inspect that record before adding another."
          : /already_linked/.test(error.message)
            ? "A supplier credit note is already linked to this return."
            : "Verify the supplier document, date and amount against this return. No refund or extra supplier credit was recorded.",
        409,
      );
    return NextResponse.json(data, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return authErrorResponse(error);
  }
}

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
    assertOperationRole(actor.role, "purchase_inward");
    const body = await (await boundedBody(request, 512 * 1024)).json();
    const resolving = body.action === "resolve";
    if (
      !UUID.test(body.purchaseId || "") ||
      !UUID.test(body.eventId || "") ||
      (!resolving &&
        (!Number.isInteger(body.revision) ||
          body.revision < 0 ||
          !Array.isArray(body.lines) ||
          body.lines.length < 1 ||
          body.lines.length > 150))
    )
      throw new AuthError("Invalid receipt request.", 400);
    const db = createSupabaseAdminClient(),
      purchase = await db
        .from("purchase_entries")
        .select("company_entity_id")
        .eq("id", body.purchaseId)
        .eq("business_group_id", actor.businessGroupId)
        .maybeSingle();
    if (purchase.error)
      throw new AuthError(
        "Could not check the original purchase. Retry the saved request.",
        503,
      );
    if (!purchase.data) throw new AuthError("Purchase unavailable.", 404);
    await assertCaptureAccess(
      db,
      actor,
      purchase.data.company_entity_id,
      "invoice",
    );
    if (resolving) {
      const { data, error } = await db.rpc("purchase_receiving_resolve", {
        p_business: actor.businessId,
        p_group: actor.businessGroupId,
        p_actor: actor.userId,
        p_purchase: body.purchaseId,
        p_event: body.eventId,
      });
      if (error)
        throw new AuthError(
          "Could not resolve and fence the original receipt. Keep its saved request.",
          503,
        );
      return NextResponse.json(data, {
        headers: { "Cache-Control": "private, no-store" },
      });
    }
    const { data, error } = await db.rpc("purchase_receive_remaining", {
      p_business: actor.businessId,
      p_group: actor.businessGroupId,
      p_actor: actor.userId,
      p_purchase: body.purchaseId,
      p_event: body.eventId,
      p_revision: body.revision,
      p_lines: body.lines,
    });
    if (error) {
      if (/function|schema cache/.test(error.message))
        throw new AuthError(
          "The reviewed receiving database update is not installed. Your request is retained.",
          503,
        );
      if (/not_authorised|permission|outside_business/.test(error.message))
        throw new AuthError(
          "This receipt is outside your allowed role or location.",
          403,
        );
      throw new AuthError(
        /revision_conflict/.test(error.message)
          ? "This receipt changed. Reload the original purchase before receiving any more. Your saved request is retained."
          : /allocation_is_immutable/.test(error.message)
            ? "Earlier receipts cannot be moved or reallocated here. Add only newly received stock."
            : "Review the quantities, variants and locations. The original purchase is unchanged.",
        409,
      );
    }
    return NextResponse.json(data, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return authErrorResponse(error);
  }
}

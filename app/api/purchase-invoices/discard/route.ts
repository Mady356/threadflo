import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { draftAccess } from "@/lib/server/voucher-drafts";
import { boundedBody } from "@/lib/server/vision-storage";
import { requireOperationalActor } from "@/lib/server/operational/authz";
import { captureScope } from "@/lib/server/smart-capture";
export async function POST(request: Request) {
  try {
    if (
      request.headers.get("origin") &&
      request.headers.get("origin") !== new URL(request.url).origin
    )
      throw new AuthError("Request not allowed.", 403);
    const body = await (await boundedBody(request, 16384)).json();
    const access = await draftAccess(body.key);
    if (!access.db || typeof body.id !== "string")
      throw new AuthError(
        "Cloud draft service required. Keep your draft and retry.",
        503,
      );
    const current = await access.db
      .from("voucher_drafts")
      .select("document")
      .eq("business_id", access.businessId)
      .eq("user_id", access.userId)
      .eq("draft_key", access.key)
      .maybeSingle();
    if (current.error || !current.data)
      throw new AuthError("Draft unavailable.", 404);
    await captureScope(
      await requireOperationalActor({ write: true }),
      String(current.data.document.h?.company_entity_id || ""),
      "invoice",
    );
    const { data, error } = await access.db.rpc("discard_purchase_draft", {
      p_business: access.businessId,
      p_actor: access.userId,
      p_key: access.key,
      p_id: body.id,
      p_check: body.check === true,
    });
    if (error)
      throw new AuthError(
        /downstream/.test(error.message)
          ? "This purchase has received or posted effects. Use the existing return/correction workflow."
          : /access_denied/.test(error.message)
            ? "Your role cannot discard this draft."
            : /not_found/.test(error.message)
              ? "Save this draft to the cloud before deleting it."
              : "Could not confirm discard eligibility. Verify migration 042 and retry.",
        409,
      );
    return NextResponse.json(data, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (e) {
    return authErrorResponse(e);
  }
}

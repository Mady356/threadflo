import { NextResponse, after } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { draftAccess } from "@/lib/server/voucher-drafts";
import { boundedBody } from "@/lib/server/vision-storage";
import { assertCaptureAccess } from "@/lib/server/capture-access";
import { instrumentRoute, perfSpan } from "@/lib/server/performance";
import { cleanDiscardedDraftPhotos } from "@/lib/server/draft-photo-cleanup";
import {discardBranch} from '@/lib/threadflo/discard-branch';
export const maxDuration = 60;
async function handlePOST(request: Request) {
  try {
    if (
      request.headers.get("origin") &&
      request.headers.get("origin") !== new URL(request.url).origin
    )
      throw new AuthError("Request not allowed.", 403);
    const body = await (await boundedBody(request, 16384)).json();
    const access = await draftAccess(body.key);
    if (!access.db || !access.actor || typeof body.id !== "string")
      throw new AuthError(
        "Cloud draft service required. Keep your draft and retry.",
        503,
      );
    const current = await access.db
      .from("voucher_drafts")
      .select("entity:document->h->>company_entity_id")
      .eq("business_id", access.businessId)
      .eq("user_id", access.userId)
      .eq("draft_key", access.key)
      .maybeSingle();
    if (current.error || !current.data)
      throw new AuthError("Draft unavailable.", 404);
    const entity=discardBranch(current.data.entity,access.key);
    // Owner/admin can discard their own malformed, branchless draft. The RPC
    // still locks it and rejects all posted/received/downstream effects.
    if(!entity&&!['owner','admin'].includes(access.actor.role))throw new AuthError('An owner or administrator must remove this branchless draft.',403);
    if(entity)await assertCaptureAccess(
      access.db,
      access.actor,
      entity,
      "invoice",
    );
    const { data, error } = await perfSpan("discard_rpc", () =>
      access.db!.rpc("discard_purchase_draft", {
        p_business: access.businessId,
        p_actor: access.userId,
        p_key: access.key,
        p_id: body.id,
        p_check: body.check === true,
      }),
    );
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
    let cleanup = null;
    if (data?.discarded && body.deletePhotos === true) {
      const prepared = await access.db.rpc("prepare_discard_photo_cleanup", {
        p_business: access.businessId,
        p_actor: access.userId,
        p_id: body.id,
      });
      cleanup = prepared.error
        ? {
            status: "failed",
            error:
              "Draft deleted; photo cleanup could not start. Apply migration 045 and retry.",
          }
        : prepared.data;
      if (!prepared.error && cleanup?.status !== "completed")
        after(() => cleanDiscardedDraftPhotos(access.businessId, body.id));
    }
    return NextResponse.json(
      {
        eligible: data?.eligible === true,
        discarded: data?.discarded === true,
        cleanup,
      },
      {
        headers: { "Cache-Control": "no-store" },
      },
    );
  } catch (e) {
    return authErrorResponse(e);
  }
}
export const POST = instrumentRoute("purchase-discard", handlePOST);

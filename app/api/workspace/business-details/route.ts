import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { masterAccess } from "@/lib/server/master-access";
import { boundedBody } from "@/lib/server/vision-storage";
import { UUID } from "@/lib/server/sales-workspace";
import {
  businessProfileIssue,
  type BusinessProfile,
} from "@/lib/threadflo/business-details";
const headers = { "Cache-Control": "private, no-store" };
export async function GET(request: Request) {
  try {
    const entity = new URL(request.url).searchParams.get("entity") || "",
      { actor, db } = await masterAccess(request, entity);
    const result = await db.rpc("more_business_profile", {
      p_business: actor.businessId,
      p_group: actor.businessGroupId,
      p_entity: entity,
      p_actor: actor.userId,
    });
    if (result.error)
      throw new AuthError(
        "Business details unavailable. Apply the More business details migration.",
        503,
      );
    return NextResponse.json(
      {
        profile: result.data,
        editable: ["owner", "admin"].includes(actor.role),
      },
      { headers },
    );
  } catch (error) {
    return authErrorResponse(error);
  }
}
export async function POST(request: Request) {
  try {
    const body = await (await boundedBody(request, 8192)).json(),
      { actor, db } = await masterAccess(request, body.entity, true);
    if (!["owner", "admin"].includes(actor.role))
      throw new AuthError(
        "Only an owner or admin can change business details.",
        403,
      );
    if (
      !UUID.test(body.operationId || "") ||
      !Number.isSafeInteger(body.revision) ||
      body.revision < 0 ||
      !body.profile ||
      body.profile.entity !== body.entity
    )
      throw new AuthError(
        "Invalid save identity. Reload business details.",
        400,
      );
    const current = await db.rpc("more_business_profile", {
      p_business: actor.businessId,
      p_group: actor.businessGroupId,
      p_entity: body.entity,
      p_actor: actor.userId,
    });
    if (current.error)
      throw new AuthError("Business details unavailable.", 503);
    const profile = body.profile as BusinessProfile;
    if (
      [
        "businessName",
        "legalName",
        "address",
        "state",
        "gstStatus",
        "gstin",
        "defaultGodown",
      ].some((key) => typeof body.profile[key] !== "string")
    )
      throw new AuthError("Check the business fields.", 400);
    const issue = businessProfileIssue(profile, current.data.gstin);
    if (issue) throw new AuthError(issue, 400);
    const result = await db.rpc("save_more_business_profile", {
      p_business: actor.businessId,
      p_group: actor.businessGroupId,
      p_entity: body.entity,
      p_actor: actor.userId,
      p_operation: body.operationId,
      p_revision: body.revision,
      p_profile: profile,
    });
    if (result.error) {
      const message = result.error.message;
      if (/profile_(revision|operation)_changed/.test(message))
        throw new AuthError(
          "Business details changed elsewhere. Reload before editing.",
          409,
        );
      if (/profile_(scope|location)_denied/.test(message))
        throw new AuthError("Business or godown is not permitted.", 403);
      if (/profile_invalid/.test(message))
        throw new AuthError("Check the business and tax fields.", 400);
      throw new AuthError(
        "Save not confirmed. Check or retry the original request.",
        503,
      );
    }
    return NextResponse.json(
      { profile: result.data, editable: true },
      { headers },
    );
  } catch (error) {
    return authErrorResponse(error);
  }
}

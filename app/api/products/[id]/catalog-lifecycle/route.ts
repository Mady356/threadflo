import { NextResponse } from "next/server";
import { requireOperationalActor } from "@/lib/server/operational/authz";
import { passportAccess } from "@/lib/server/shared-passport";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
async function run(
  request: Request,
  context: { params: Promise<{ id: string }> },
  apply: boolean,
) {
  try {
    if (
      apply &&
      request.headers.get("origin") &&
      request.headers.get("origin") !== new URL(request.url).origin
    )
      throw new AuthError("Request not allowed.", 403);
    const actor = await requireOperationalActor({ write: apply }),
      id = (await context.params).id;
    const access = await passportAccess(actor, id);
    if (!access.canEdit || !["owner", "admin", "manager"].includes(actor.role))
      throw new AuthError("A manager must manage catalogue removal.", 403);
    const { data, error } = await createSupabaseAdminClient().rpc(
      "manage_product_catalog",
      {
        p_business: actor.businessId,
        p_group: actor.businessGroupId,
        p_actor: actor.userId,
        p_product: id,
        p_apply: apply,
      },
    );
    if (error)
      throw new AuthError(
        "Could not verify stock and history. Apply migration 043 and retry; nothing was removed.",
        503,
      );
    return NextResponse.json(data, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (e) {
    return authErrorResponse(e);
  }
}
export const GET = (r: Request, c: { params: Promise<{ id: string }> }) =>
  run(r, c, false);
export const POST = (r: Request, c: { params: Promise<{ id: string }> }) =>
  run(r, c, true);

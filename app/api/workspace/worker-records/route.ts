import { NextResponse } from "next/server";
import {
  productionActor,
  productionAccess,
} from "@/lib/server/production-workspace";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { canAccessFunction } from "@/lib/function-access";
import { UUID } from "@/lib/server/sales-workspace";
export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams,
      entity = params.get("entity") || "",
      worker = params.get("worker") || "",
      offset = Number(params.get("offset") || 0),
      actor = await productionActor(request),
      access = await productionAccess(actor, entity);
    if (
      !canAccessFunction(actor.role, "view_external_worker_ledger") ||
      access.grants.some(
        (grant) =>
          grant.company_entity_id === entity &&
          grant.permissions?.view_external_worker_ledger === false,
      )
    )
      throw new AuthError("Worker history is not permitted.", 403);
    if (
      !UUID.test(worker) ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      offset > 100000
    )
      throw new AuthError("Check worker history filters.", 400);
    const result = await createSupabaseAdminClient().rpc(
      "more_worker_records",
      {
        p_group: actor.businessGroupId,
        p_entity: entity,
        p_worker: worker,
        p_offset: offset,
      },
    );
    if (result.error)
      throw new AuthError(
        /more_worker_not_found/.test(result.error.message)
          ? "Worker not found."
          : "Worker records unavailable. Apply the More read models migration.",
        /more_worker_not_found/.test(result.error.message) ? 404 : 503,
      );
    return NextResponse.json(result.data, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return authErrorResponse(error);
  }
}

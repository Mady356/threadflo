import { NextResponse } from "next/server";
import { masterAccess } from "@/lib/server/master-access";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { UUID } from "@/lib/server/sales-workspace";
export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams,
      entity = params.get("entity") || "",
      employee = params.get("employee") || "",
      offset = Number(params.get("offset") || 0),
      { actor, db } = await masterAccess(request, entity);
    if (
      !UUID.test(employee) ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      offset > 100000
    )
      throw new AuthError("Check employee history filters.", 400);
    const result = await db.rpc("more_employee_history", {
      p_group: actor.businessGroupId,
      p_entity: entity,
      p_employee: employee,
      p_offset: offset,
    });
    if (result.error)
      throw new AuthError(
        /more_employee_not_found/.test(result.error.message)
          ? "Employee not found in this branch."
          : "Employee history unavailable. Apply the More read models migration.",
        /more_employee_not_found/.test(result.error.message) ? 404 : 503,
      );
    const rows = result.data?.rows || [];
    const actorIds = Array.from(
      new Set(
        rows
          .map((row: { actor_user_id?: string }) => row.actor_user_id)
          .filter(Boolean),
      ),
    ) as string[];
    // Posting accounts are resolved by their actual login ID, never by matching
    // an operational employee's name or phone to a login.
    const profiles = actorIds.length
      ? await db
          .from("user_profiles")
          .select("user_id,full_name")
          .eq("business_id", actor.businessId)
          .in("user_id", actorIds)
      : { data: [], error: null };
    const response = {
      ...result.data,
      rows: rows.map((row: { actor_user_id?: string }) => ({
        ...row,
        actor_name: profiles.error
          ? null
          : profiles.data?.find(
              (profile) => profile.user_id === row.actor_user_id,
            )?.full_name || null,
      })),
    };
    return NextResponse.json(response, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return authErrorResponse(error);
  }
}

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
    return NextResponse.json(result.data, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return authErrorResponse(error);
  }
}

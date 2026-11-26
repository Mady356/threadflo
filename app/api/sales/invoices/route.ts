import { NextResponse } from "next/server";
import {
  salesActor,
  allowedEntities,
  UUID,
} from "@/lib/server/sales-workspace";
import { salesDatabase } from "@/lib/server/sales-database";
import { canAccessFunction } from "@/lib/function-access";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
export async function GET(request: Request) {
  try {
    const actor = await salesActor(),
      params = new URL(request.url).searchParams,
      entity = params.get("entity") || "",
      query = (params.get("q") || "").trim(),
      offset = Number(params.get("offset") || 0);
    if (
      !canAccessFunction(actor.role, "sales_entry") &&
      !canAccessFunction(actor.role, "view_analytics")
    )
      throw new AuthError("Invoice history is not permitted.", 403);
    if (!UUID.test(entity) || !(await allowedEntities(actor)).includes(entity))
      throw new AuthError("Branch not authorised.", 403);
    if (
      query.length > 160 ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      offset > 100000
    )
      throw new AuthError("Check invoice search filters.", 400);
    const result = await salesDatabase().rpc("more_sales_invoices", {
      p_business: actor.businessId,
      p_group: actor.businessGroupId,
      p_entity: entity,
      p_query: query,
      p_offset: offset,
    });
    if (result.error)
      throw new AuthError(
        "Invoice history unavailable. Apply the More read models migration.",
        503,
      );
    return NextResponse.json(result.data, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return authErrorResponse(error);
  }
}

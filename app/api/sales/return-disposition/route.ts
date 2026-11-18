import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import {
  salesActor,
  allowedEntities,
  UUID,
} from "@/lib/server/sales-workspace";
import { salesDatabase } from "@/lib/server/sales-database";
import { boundedBody } from "@/lib/server/vision-storage";
export async function GET(request: Request) {
  try {
    const actor = await salesActor(),
      params = new URL(request.url).searchParams,
      entity = params.get("entity") || "",
      after = params.get("after") || "";
    if (
      actor.role !== "owner" ||
      !UUID.test(entity) ||
      !(await allowedEntities(actor)).includes(entity)
    )
      throw new AuthError("Owner approval access required.", 403);
    if (after && !UUID.test(after))
      throw new AuthError("Invalid approval cursor.", 400);
    let query = salesDatabase()
      .from("inventory_units")
      .select("id,product_id,sku,barcode,quantity,status,metadata")
      .eq("company_entity_id", entity)
      .in("status", ["damaged", "returned"])
      .contains("metadata", { condition: "held" })
      .gt("quantity", 0)
      .order("id")
      .range(0, 50);
    if (after) query = query.gt("id", after);
    const { data, error } = await query;
    if (error) throw new AuthError("Could not load held returns.", 503);
    const page = (data || []).slice(0, 50);
    return NextResponse.json(
      {
        rows: page.filter((row) => row.metadata?.returnLine),
        next: (data || []).length > 50 ? page.at(-1)?.id : null,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return e instanceof AuthError
      ? authErrorResponse(e)
      : NextResponse.json(
          { error: "Could not load held returns." },
          { status: 503 },
        );
  }
}
export async function POST(request: Request) {
  try {
    if (
      request.headers.get("origin") &&
      request.headers.get("origin") !== new URL(request.url).origin
    )
      throw new AuthError("Request not allowed", 403);
    const actor = await salesActor(true),
      body = await (await boundedBody(request, 4096)).json();
    if (actor.role !== "owner")
      throw new AuthError(
        "An owner must approve this return before it becomes available.",
        403,
      );
    if (
      !UUID.test(body.entity) ||
      !UUID.test(body.operation) ||
      !UUID.test(body.stock) ||
      !Number.isInteger(body.revision) ||
      body.revision < 0 ||
      typeof body.reason !== "string" ||
      body.reason.trim().length < 5 ||
      body.reason.length > 500
    )
      throw new AuthError(
        "Choose the held item and enter an approval reason.",
        400,
      );
    if (!(await allowedEntities(actor)).includes(body.entity))
      throw new AuthError("Location not authorised", 403);
    const { data, error } = await salesDatabase().rpc(
      "sales_return_disposition_command",
      {
        p_business: actor.businessId,
        p_group: actor.businessGroupId,
        p_actor: actor.userId,
        p_entity: body.entity,
        p_operation: body.operation,
        p_stock: body.stock,
        p_revision: body.revision,
        p_reason: body.reason,
      },
    );
    if (error) {
      const messages: Record<string, string> = {
        returned_stock_changed:
          "This item changed or was already released. Refresh the list before choosing another item.",
        return_approval_scope_denied: "This location is no longer authorised.",
        owner_return_approval_required:
          "Only an owner can approve availability.",
        return_approval_reason_required:
          "Choose the item and enter an approval reason.",
      };
      if (Object.hasOwn(messages, error.message))
        return NextResponse.json(
          { error: messages[error.message], outcome: "not_applied" },
          { status: 409 },
        );
      throw new AuthError(
        "Approval could not be confirmed. Keep the original operation identity and check again before changing the request.",
        503,
      );
    }
    return NextResponse.json(data, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (e) {
    return e instanceof AuthError
      ? authErrorResponse(e)
      : NextResponse.json(
          { error: "Could not confirm return approval." },
          { status: 503 },
        );
  }
}

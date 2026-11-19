import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import {
  allowedEntities,
  salesActor,
  UUID,
} from "@/lib/server/sales-workspace";
import { salesDatabase } from "@/lib/server/sales-database";
import { boundedBody } from "@/lib/server/vision-storage";
const headers = { "Cache-Control": "no-store" };
export async function GET(request: Request) {
  try {
    const actor = await salesActor(),
      q = new URL(request.url).searchParams;
    const entity = q.get("entity") || "",
      order = q.get("order") || "";
    if (!UUID.test(entity) || !UUID.test(order))
      throw new AuthError("Choose an order and store.", 400);
    if (!(await allowedEntities(actor)).includes(entity))
      throw new AuthError("Store not authorised.", 403);
    const { data, error } = await salesDatabase().rpc(
      "sales_order_fulfilment_state",
      {
        p_business: actor.businessId,
        p_group: actor.businessGroupId,
        p_actor: actor.userId,
        p_entity: entity,
        p_order: order,
      },
    );
    if (error)
      throw new AuthError(
        error.message === "order_scope_denied"
          ? "Order not found in this store."
          : "Order fulfilment update is required. No stock has moved.",
        error.message === "order_scope_denied" ? 404 : 503,
      );
    return NextResponse.json(data, { headers });
  } catch (e) {
    return e instanceof AuthError
      ? authErrorResponse(e)
      : NextResponse.json(
          { error: "Could not check order items." },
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
      throw new AuthError("Request not allowed.", 403);
    const actor = await salesActor(true),
      body = await (await boundedBody(request, 16384)).json();
    if (
      !UUID.test(body.entity) ||
      !UUID.test(body.order) ||
      !UUID.test(body.operation) ||
      !Number.isInteger(body.revision) ||
      body.revision < 1 ||
      !body.request ||
      !["match", "remove"].includes(body.request.action)
    )
      throw new AuthError("Review the matching request.", 400);
    if (!(await allowedEntities(actor)).includes(body.entity))
      throw new AuthError("Store not authorised.", 403);
    if (
      body.request.action === "match" &&
      (!UUID.test(body.request.lineId) ||
        !UUID.test(body.request.stockId) ||
        !Number.isFinite(body.request.quantity) ||
        body.request.quantity <= 0)
    )
      throw new AuthError("Choose an available piece or lot.", 400);
    if (body.request.action === "remove" && !UUID.test(body.request.matchId))
      throw new AuthError("Choose the matched item.", 400);
    const { data, error } = await salesDatabase().rpc(
      "sales_order_match_command",
      {
        p_business: actor.businessId,
        p_group: actor.businessGroupId,
        p_actor: actor.userId,
        p_entity: body.entity,
        p_operation: body.operation,
        p_order: body.order,
        p_revision: body.revision,
        p_request: body.request,
      },
    );
    if (error) {
      const known: Record<string, string> = {
        order_scope_denied: "Order not authorised.",
        order_not_open: "This order is no longer open.",
        order_revision_changed: "The order changed. Reload before matching.",
        order_match_stock_unavailable: "This stock is no longer available.",
        order_match_exceeds_demand:
          "Matched quantities exceed the remaining demand.",
        order_match_unit_changed: "The actual item uses a different unit.",
        ready_order_variant_changed: "Choose the requested ready-made variant.",
        invoiced_order_match_locked: "An invoiced match cannot be removed.",
        order_match_missing: "This match is no longer active.",
        order_line_missing:
          "This requested line no longer exists. Reload the order.",
        order_product_outside_business:
          "This item is not available to this business.",
        invalid_order_match_quantity:
          "Review the matching quantity (up to three decimal places).",
        whole_order_pieces_required: "Pieces require whole quantities.",
        order_operation_changed:
          "This request identity was already used for a different change.",
      };
      if (known[error.message])
        return NextResponse.json(
          { error: known[error.message], outcome: "not_applied" },
          { status: 409, headers },
        );
      throw new AuthError(
        "Matching could not be confirmed. Check the original request before trying another.",
        503,
      );
    }
    return NextResponse.json(data, { headers });
  } catch (e) {
    return e instanceof AuthError
      ? authErrorResponse(e)
      : NextResponse.json(
          { error: "Could not confirm matching. Check the original request." },
          { status: 503 },
        );
  }
}

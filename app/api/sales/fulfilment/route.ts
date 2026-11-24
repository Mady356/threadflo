import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import {
  allowedEntities,
  salesActor,
  UUID,
} from "@/lib/server/sales-workspace";
import { salesDatabase } from "@/lib/server/sales-database";
import { boundedBody } from "@/lib/server/vision-storage";
const headers = { "Cache-Control": "private, no-store" };
async function scope(entity: string, order: string, write = false) {
  const actor = await salesActor(write);
  if (!UUID.test(entity) || !UUID.test(order))
    throw new AuthError("Choose a saved Sales Order.", 400);
  if (!(await allowedEntities(actor)).includes(entity))
    throw new AuthError("Store not authorised.", 403);
  return actor;
}
export async function GET(request: Request) {
  try {
    const q = new URL(request.url).searchParams,
      entity = q.get("entity") || "",
      order = q.get("order") || "",
      operation = q.get("operation"),
      actor = await scope(entity, order);
    const db = salesDatabase();
    if (q.has("barcode")) {
      const line = q.get("line") || "", barcode = q.get("barcode")?.trim() || "";
      if (!UUID.test(line) || !barcode || barcode.length > 120)
        throw new AuthError("Enter an exact barcode and choose a ready order line.", 400);
      const result = await db.rpc("sales_v2_ready_barcode_lookup", {
        p_business: actor.businessId, p_group: actor.businessGroupId,
        p_entity: entity, p_actor: actor.userId, p_order: order,
        p_line: line, p_barcode: barcode,
      });
      if (result.error) {
        if (/scope_denied|permission denied/.test(result.error.message))
          throw new AuthError("Permission denied for this order or branch.", 403);
        if (/exact_barcode_required/.test(result.error.message))
          throw new AuthError("Enter the exact piece barcode.", 400);
        throw new AuthError("Barcode lookup unavailable. Try again.", 503);
      }
      if (result.data?.version !== 1) throw new AuthError("Barcode lookup unavailable. Try again.", 503);
      return NextResponse.json(result.data, { headers });
    }
    if (q.has("candidates")) {
      const line = q.get("candidates") || "";
      if (!UUID.test(line))
        throw new AuthError("Choose the source order line.", 400);
      const after = q.get("after") || "",
        query = q.get("query") || "";
      if ((after && !UUID.test(after)) || query.length > 120)
        throw new AuthError("Review the received-item search.", 400);
      const result = await db.rpc("sales_v2_purchase_candidates_page", {
        p_business: actor.businessId,
        p_group: actor.businessGroupId,
        p_entity: entity,
        p_actor: actor.userId,
        p_order: order,
        p_line: line,
        p_after: after || null,
        p_query: query,
      });
      if (result.error || result.data?.version !== 1)
        throw new AuthError(
          "Received Purchase items unavailable. Reload the source order.",
          503,
        );
      return NextResponse.json(result.data, { headers });
    }
    if (operation) {
      if (!UUID.test(operation))
        throw new AuthError("Keep the original operation.", 400);
      const prior = await db
        .from("sales_order_fulfilment_operations")
        .select("actor_id,result,order_id")
        .eq("business_id", actor.businessId)
        .eq("id", operation)
        .maybeSingle();
      if (prior.error)
        throw new AuthError("Could not check the original operation.", 503);
      if (
        prior.data &&
        (prior.data.actor_id !== actor.userId || prior.data.order_id !== order)
      )
        throw new AuthError("Operation not authorised.", 403);
      return NextResponse.json(
        { result: prior.data?.result || null, confirmedAbsent: !prior.data },
        { headers },
      );
    }
    const state = await db.rpc("sales_v2_order_fulfilment", {
      p_business: actor.businessId,
      p_group: actor.businessGroupId,
      p_entity: entity,
      p_actor: actor.userId,
      p_order: order,
    });
    if (state.error || state.data?.version !== 1)
      throw new AuthError(
        "Order fulfilment unavailable. Check the Sales V2 database update.",
        503,
      );
    return NextResponse.json(state.data, { headers });
  } catch (e) {
    return authErrorResponse(e);
  }
}
export async function POST(request: Request) {
  try {
    if (
      request.headers.get("origin") &&
      request.headers.get("origin") !== new URL(request.url).origin
    )
      throw new AuthError("Request not allowed.", 403);
    const body = await (await boundedBody(request, 65536)).json(),
      actor = await scope(body.entity, body.order, true);
    if (
      !UUID.test(body.operation || "") ||
      !body.request ||
      ![
        "reserve",
        "release",
        "preference",
        "advance",
        "matchPurchase",
      ].includes(body.request.action) ||
      !Number.isInteger(body.request.orderRevision) ||
      !Number.isInteger(body.request.revision)
    )
      throw new AuthError("Review this fulfilment request.", 400);
    const result = await salesDatabase().rpc("sales_v2_fulfilment_command", {
      p_business: actor.businessId,
      p_group: actor.businessGroupId,
      p_entity: body.entity,
      p_actor: actor.userId,
      p_order: body.order,
      p_operation: body.operation,
      p_request: body.request,
    });
    if (result.error) {
      if (/scope_denied|permission denied/.test(result.error.message))
        return NextResponse.json({ error: "Permission denied for this order or branch.", outcome: "not_applied" }, { status: 403, headers });
      const known =
        /order_not_open|order_revision_changed|exact_.*required|exact_piece_changed_or_reserved|ready_piece_not_eligible|ready_piece_unavailable|wrong_order|source_match_required|already_held|changed_or_reserved|sales_scope_denied|invalid_delivery/.test(
          result.error.message,
        );
      return NextResponse.json(
        {
          error: known
            ? (/changed_or_reserved|order_revision_changed/.test(result.error.message) ? "Stale result. " : "") + result.error.message.replaceAll("_", " ")
            : "Fulfilment status unknown. Check the original request.",
          outcome: known ? "not_applied" : "unknown",
        },
        { status: known ? 409 : 503, headers },
      );
    }
    return NextResponse.json(result.data, { headers });
  } catch (e) {
    return authErrorResponse(e);
  }
}

import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import {
  allowedEntities,
  salesActor,
  UUID,
} from "@/lib/server/sales-workspace";
import { salesDatabase } from "@/lib/server/sales-database";
import { boundedBody } from "@/lib/server/vision-storage";
import { validSourceMatches } from "@/lib/threadflo/sales-source-match";
import { readFulfilmentSource } from "@/lib/threadflo/sales-fulfilment-source";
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
    if (q.has("pieces")) {
      const optionalUuid = (key: string) => {
        const value = q.get(key);
        if (value !== null && !UUID.test(value))
          throw new AuthError(
            "Review the original order stock selection.",
            400,
          );
        return value;
      };
      const revision = (key: string) => {
        const value = q.get(key);
        if (value === null) return null;
        if (
          !/^\d+$/.test(value) ||
          !Number.isSafeInteger(Number(value)) ||
          Number(value) > 2147483647
        )
          throw new AuthError("Review the original order stock revision.", 400);
        return Number(value);
      };
      const after = optionalUuid("after"),
        snapshot = q.get("snapshot"),
        barcode = q.get("barcode");
      if (
        (after && !snapshot) ||
        (snapshot !== null && !/^[a-f0-9]{32}$/.test(snapshot)) ||
        (barcode !== null && (!barcode.trim() || barcode.length > 200))
      )
        throw new AuthError("Review the original stock page or barcode.", 400);
      const result = await db.rpc("sales_v2_order_pieces_page", {
        p_business: actor.businessId,
        p_group: actor.businessGroupId,
        p_entity: entity,
        p_actor: actor.userId,
        p_order: order,
        p_line: optionalUuid("line"),
        p_location: optionalUuid("location"),
        p_product: optionalUuid("product"),
        p_barcode: barcode,
        p_after: after,
        p_revision: revision("orderRevision"),
        p_fulfilment_revision: revision("fulfilmentRevision"),
        p_snapshot: snapshot,
      });
      if (result.error || result.data?.pieceProjectionVersion !== 1)
        throw new AuthError(
          "Original order stock unavailable or changed. Reload its saved records before selecting another piece. The reviewed stock-page update must be installed; nothing changed.",
          503,
        );
      return NextResponse.json(result.data, { headers });
    }
    if (["progress", "advance"].includes(q.get("view") || "")) {
      const advance = q.get("view") === "advance";
      const offset = Number(q.get("offset") || 0);
      if (!Number.isInteger(offset) || offset < 0 || offset > 100000)
        throw new AuthError("Invalid invoice page.", 400);
      const result = await db.rpc(
        advance ? "sales_v2_order_advance_page" : "sales_v2_order_invoice_page",
        {
          p_business: actor.businessId,
          p_group: actor.businessGroupId,
          p_entity: entity,
          p_actor: actor.userId,
          p_order: order,
          p_offset: offset,
        },
      );
      if (result.error || result.data?.version !== 1)
        throw new AuthError(
          advance
            ? "Could not verify the original advance ledger. The reviewed advance-projection update must be installed; nothing changed."
            : "Could not verify the original linked invoices. The reviewed order-projection update must be installed; nothing changed.",
          503,
        );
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
      const result = await db.rpc(
        q.get("unavailable") === "1"
          ? "sales_v2_purchase_unavailable_page"
          : "sales_v2_purchase_candidates_page",
        {
          p_business: actor.businessId,
          p_group: actor.businessGroupId,
          p_entity: entity,
          p_actor: actor.userId,
          p_order: order,
          p_line: line,
          p_after: after || null,
          p_query: query,
        },
      );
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
    const verified = readFulfilmentSource(state.data, order, entity);
    const sourceLines = verified.order.lines.filter(
      (line) => line.kind === "custom" && line.fulfilment === "Source",
    );
    if (sourceLines.length) {
      // One bounded read after the original order's authorization. A generic
      // allocated piece does not establish independent Purchase provenance.
      const saved = await db
        .from("sales_order_source_matches")
        .select(
          "id,line_id,stock_id,purchase_id,purchase_line_id,source_snapshot",
        )
        .eq("business_id", actor.businessId)
        .eq("company_entity_id", entity)
        .eq("order_id", order)
        .in(
          "line_id",
          sourceLines.map((line) => line.id),
        )
        .order("id", { ascending: true })
        .limit(201);
      if (saved.error || !Array.isArray(saved.data))
        throw new AuthError(
          "Original received-item matches unavailable. Nothing changed.",
          503,
        );
      const matches = saved.data.map((row) => ({
        id: row.id,
        lineId: row.line_id,
        stockId: row.stock_id,
        purchaseId: row.purchase_id,
        purchaseLineId: row.purchase_line_id,
        source: row.source_snapshot && {
          id: row.source_snapshot.id,
          name: row.source_snapshot.name,
          code: row.source_snapshot.code,
          instructions: row.source_snapshot.instructions,
          quantity: row.source_snapshot.quantity,
          unit: row.source_snapshot.unit,
        },
      }));
      if (!validSourceMatches(matches, verified.order))
        throw new AuthError(
          "Original received-item matches could not be verified. Nothing changed.",
          503,
        );
      verified.sourceMatches = matches;
    } else verified.sourceMatches = [];
    return NextResponse.json(verified, { headers });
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
    if (
      body.request.releaseHeld !== undefined &&
      (typeof body.request.releaseHeld !== "boolean" ||
        body.request.action !== "preference" ||
        (body.request.releaseHeld && body.request.preference !== "partial"))
    )
      throw new AuthError(
        "Review the explicit reservation release choice.",
        400,
      );
    if (body.request.releaseHeld) {
      const capability = await salesDatabase().rpc(
        "sales_v2_held_delivery_choice_version",
        {},
      );
      if (capability.error || capability.data !== 1)
        throw new AuthError(
          "The atomic reservation-choice update must be installed before releasing held pieces. Nothing new was submitted.",
          503,
        );
    }
    if (body.request.action === "reserve") {
      const capability = await salesDatabase().rpc(
        "sales_v2_reservation_balance_version",
        {},
      );
      if (capability.error || capability.data !== 1)
        throw new AuthError(
          "The reviewed reservation-balance update must be installed before holding stock. Nothing new was submitted.",
          503,
        );
    }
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
      const known =
        /order_not_open|order_revision_changed|exact_.*required|whole_source_lot_required|wrong_order|source_match_required|source_piece_matched_elsewhere|production_receipt_lineage_required|choose_make_or_source_before_reserving|already_held|changed_or_reserved|held_piece_changed|held_lot_balance_changed|reservation_reconciliation_required|sales_scope_denied|invalid_delivery/.test(
          result.error.message,
        );
      return NextResponse.json(
        {
          error: known
            ? result.error.message.replaceAll("_", " ")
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

import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import {
  salesActor,
  allowedEntities,
  UUID,
} from "@/lib/server/sales-workspace";
import { salesDatabase, salesLocalDB } from "@/lib/server/sales-database";
import { boundedBody } from "@/lib/server/vision-storage";
import { customerSearchPattern } from "@/lib/threadflo/customer-details";
import { validateSalesOrder } from "@/lib/threadflo/sales-order";
import {
  emptyOrderWorkFilters,
  validOrderWorkFilters,
} from "@/lib/threadflo/sales-order-worklist";
import { describeOrderImpacts } from "@/lib/server/sales-order-impact";
import { readServiceWorkPage } from "@/lib/threadflo/sales-service-worklist";
const headers = { "Cache-Control": "no-store" };
export async function GET(request: Request) {
  try {
    const actor = await salesActor(),
      params = new URL(request.url).searchParams,
      entity = params.get("entity") || "",
      id = params.get("id") || "",
      q = (params.get("q") || "").trim().slice(0, 100),
      offset = Number(params.get("offset") || 0);
    if (!UUID.test(entity) || !(await allowedEntities(actor)).includes(entity))
      throw new AuthError("Store not authorised.", 403);
    if (
      (id && !UUID.test(id)) ||
      !Number.isInteger(offset) ||
      offset < 0 ||
      offset > 100000
    )
      throw new AuthError("Invalid order request.", 400);
    const db = salesDatabase();
    if (params.get("review") === "cancellation") {
      if (!UUID.test(id)) throw new AuthError("Choose the saved order.", 400);
      const review = await db.rpc("sales_v2_cancellation_review", {
        p_business: actor.businessId,
        p_group: actor.businessGroupId,
        p_entity: entity,
        p_actor: actor.userId,
        p_order: id,
      });
      if (review.error || review.data?.version !== 1)
        throw new AuthError(
          "Could not verify cancellation details. The reviewed Sales cancellation update must be installed; nothing changed.",
          503,
        );
      return NextResponse.json(review.data, { headers });
    }
    if (id) {
      const { data, error } = await db
        .from("sales_orders")
        .select("*")
        .eq("id", id)
        .eq("business_id", actor.businessId)
        .eq("company_entity_id", entity)
        .maybeSingle();
      if (error)
        throw new AuthError(
          "Sales Order storage unavailable. Migration 092 must be staged first.",
          503,
        );
      if (!data)
        throw new AuthError("Sales Order not found in this store.", 404);
      const revisions = await db
        .from("sales_order_revisions")
        .select("revision,actor_id,action,document,created_at")
        .eq("order_id", id)
        .order("revision", { ascending: false })
        .range(0, 99);
      if (revisions.error)
        throw new AuthError("Could not load order history.", 503);
      const overview = await db.rpc("sales_v2_order_overview", {
        p_business: actor.businessId,
        p_group: actor.businessGroupId,
        p_entity: entity,
        p_actor: actor.userId,
        p_order: id,
      });
      if (
        overview.error &&
        !["PGRST202", "42883"].includes(overview.error.code || "")
      )
        throw new AuthError(
          "Could not verify linked order work. Nothing changed.",
          503,
        );
      return NextResponse.json(
        {
          order: data.document,
          revisions: revisions.data,
          overview: overview.error ? null : overview.data,
        },
        { headers },
      );
    }
    if (params.get("worklist") === "1") {
      let filters: unknown;
      try {
        filters = JSON.parse(
          params.get("filters") || JSON.stringify(emptyOrderWorkFilters),
        );
      } catch {
        throw new AuthError("Invalid order filters.", 400);
      }
      if (
        !validOrderWorkFilters(filters) ||
        (params.get("q") || "").length > 100
      )
        throw new AuthError("Invalid order filters.", 400);
      const services = params.get("services") === "1";
      const result = await db.rpc(
        services ? "sales_v2_service_worklist" : "sales_v2_order_worklist",
        {
          p_business: actor.businessId,
          p_group: actor.businessGroupId,
          p_entity: entity,
          p_actor: actor.userId,
          p_query: q,
          p_filters: filters,
          p_offset: offset,
        },
      );
      if (result.error)
        throw new AuthError(
          "Could not verify the order worklist. The reviewed Sales worklist update must be installed; your orders are unchanged.",
          503,
        );
      if (services) readServiceWorkPage(result.data, entity, offset);
      return NextResponse.json(result.data, { headers });
    }
    const local = salesLocalDB();
    let rows: { document: unknown }[];
    if (local) {
      rows = (
        await local.query(
          `select document from sales_orders where business_id=$1 and company_entity_id=$2 and status='open' and (reference ilike $3 or document->'customer'->>'name' ilike $3) order by updated_at desc,id limit 41 offset $4`,
          [
            actor.businessId,
            entity,
            `%${q.replace(/[\\%_]/g, (c) => "\\" + c)}%`,
            offset,
          ],
        )
      ).rows;
    } else {
      let query = db
        .from("sales_orders")
        .select("document")
        .eq("business_id", actor.businessId)
        .eq("company_entity_id", entity)
        .eq("status", "open");
      if (q)
        query = query.or(
          `reference.ilike.${customerSearchPattern(q)},document->customer->>name.ilike.${customerSearchPattern(q)}`,
        );
      const { data, error } = await query
        .order("updated_at", { ascending: false })
        .order("id")
        .range(offset, offset + 40);
      if (error)
        throw new AuthError(
          "Sales Orders unavailable. Migration 092 must be staged first.",
          503,
        );
      rows = data || [];
    }
    return NextResponse.json(
      {
        orders: rows.slice(0, 40).map((row) => row.document),
        next: rows.length > 40 ? offset + 40 : null,
      },
      { headers },
    );
  } catch (e) {
    return e instanceof AuthError
      ? authErrorResponse(e)
      : NextResponse.json(
          { error: "Could not load Sales Orders." },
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
      body = await (await boundedBody(request, 131072)).json();
    if (
      !UUID.test(body.entity) ||
      !UUID.test(body.operation) ||
      !["save", "cancel", "preview"].includes(body.action)
    )
      throw new AuthError("Invalid Sales Order identity.", 400);
    if (!(await allowedEntities(actor)).includes(body.entity))
      throw new AuthError("Store not authorised.", 403);
    try {
      validateSalesOrder(body.order);
    } catch (e) {
      throw new AuthError((e as Error).message, 400);
    }
    if (body.order.entity !== body.entity)
      throw new AuthError("Order belongs to a different store.", 403);
    if (body.action === "cancel") {
      const version = await salesDatabase().rpc(
        "sales_v2_cancellation_version",
        {},
      );
      if (version.error || version.data !== 1)
        throw new AuthError(
          "The reviewed Sales cancellation update must be installed. Nothing cancelled; your original request is retained.",
          503,
        );
    }
    if (
      body.order.lines.some(
        (line: { attachments?: unknown[] }) => line.attachments?.length,
      )
    ) {
      const protocol = await salesDatabase().rpc(
        "sales_v2_attachment_version",
        {},
      );
      if (protocol.error || protocol.data !== 1)
        throw new AuthError(
          "Instruction attachments need the reviewed Sales database update. Nothing saved; your original draft is retained.",
          503,
        );
    }
    if (
      body.order.lines.some(
        (line: { size?: string; referenceAssets?: string[] }) =>
          line.size || line.referenceAssets?.length,
      )
    ) {
      const protocol = await salesDatabase().rpc(
        "sales_v2_reference_version",
        {},
      );
      if (protocol.error || protocol.data !== 1)
        throw new AuthError(
          "Reference photos and size need the reviewed Sales V2 database update. Nothing saved.",
          503,
        );
    }
    if (body.action === "preview") {
      const impact = await salesDatabase().rpc("sales_v2_order_impact", {
        p_business: actor.businessId,
        p_group: actor.businessGroupId,
        p_entity: body.entity,
        p_actor: actor.userId,
        p_document: body.order,
      });
      if (impact.error)
        throw new AuthError(
          /revision_changed/.test(impact.error.message)
            ? "Order changed. Reload before reviewing Production impact."
            : "Could not verify linked Production plans. Nothing saved.",
          409,
        );
      return NextResponse.json(
        {
          impacts: await describeOrderImpacts(
            actor,
            body.entity,
            impact.data || [],
          ),
        },
        { headers },
      );
    }
    if (body.order.initialAdvance && body.action !== "save")
      throw new AuthError(
        "An initial advance belongs only to a new order save.",
        400,
      );
    if (body.order.initialAdvance) {
      const version = await salesDatabase().rpc(
        "sales_v2_initial_advance_version",
        {},
      );
      if (version.error || version.data !== 1)
        throw new AuthError(
          "The reviewed order-and-advance update must be installed. Nothing saved; your original draft is retained.",
          503,
        );
    }
    const { data, error } = await salesDatabase().rpc(
      body.order.initialAdvance
        ? "sales_v2_order_with_initial_advance"
        : "sales_order_command",
      {
        p_business: actor.businessId,
        p_group: actor.businessGroupId,
        p_actor: actor.userId,
        p_entity: body.entity,
        p_operation: body.operation,
        ...(body.order.initialAdvance ? {} : { p_action: body.action }),
        p_document: body.order,
      },
    );
    if (error) {
      const known: Record<string, string> = {
        initial_advance_new_order_only:
          "Initial advance must belong to a new order. Use the saved order advance ledger for later receipts.",
        verify_actual_advance_receipt:
          "Verify the advance amount, method, reference and actual receipt date. Neither order nor advance was saved.",
        allocated_order_customer_immutable:
          "Customer cannot change after an advance, reservation, invoice or Production allocation. Original customer obligations stay linked.",
        planned_order_unit_immutable:
          "A planned item must keep its original unit. Review the existing work in Production before creating different demand.",
        manage_customer_garment_through_custody:
          "Manage this customer-owned garment from Alteration services. It cannot be edited, cancelled or planned as merchant stock.",
        quantity_below_existing_production_allocation:
          "Quantity cannot fall below existing Production allocations. Review that work in Production; issued instructions stay unchanged.",
        production_impact_review_required:
          "Review the affected Production allocations before saving. Issued work is not changed automatically.",
        original_reference_photo_required:
          "A reference photo is not saved or does not belong to this exact order line. Keep the original and retry its upload.",
        original_instruction_attachment_required:
          "An instruction attachment is not saved or does not belong to this exact order line. Keep the original and finish its upload before retrying.",
        invalid_order_attachments:
          "Review the distinct saved instruction attachments. Up to sixteen may belong to one item.",
        invalid_reference_details:
          "Review the size and saved reference photos.",
        order_revision_changed: "The order changed. Reload before editing.",
        order_operation_changed:
          "The original operation has different contents. Resolve that request first.",
        order_not_open: "This order is no longer open.",
        order_missing: "This saved order no longer exists.",
        cancel_order_line_explicitly:
          "Saved demand must be cancelled explicitly, not removed by editing.",
        order_customer_required: "Choose an existing customer.",
        order_product_outside_business: "This item is outside the business.",
        order_below_committed_quantity:
          "Quantity cannot fall below invoiced or cancelled demand.",
        invoiced_order_identity_locked:
          "An invoiced item identity cannot be rewritten.",
        order_scope_denied: "Sales Order access is not authorised.",
      };
      if (
        Object.hasOwn(known, error.message) &&
        error.message !== "order_operation_changed"
      )
        return NextResponse.json(
          { error: known[error.message], outcome: "not_applied" },
          { status: 409 },
        );
      throw new AuthError(
        "Order save could not be confirmed. Check the original request before changing it.",
        503,
      );
    }
    return NextResponse.json(data, { headers });
  } catch (e) {
    return e instanceof AuthError
      ? authErrorResponse(e)
      : NextResponse.json(
          { error: "Could not confirm Sales Order save." },
          { status: 503 },
        );
  }
}

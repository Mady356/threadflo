import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import {
  salesActor,
  allowedEntities,
  UUID,
} from "@/lib/server/sales-workspace";
import { salesDatabase } from "@/lib/server/sales-database";
import { boundedBody } from "@/lib/server/vision-storage";
import { workerPartyTypes } from "@/lib/production/workers";
import { accountingToday } from "@/lib/threadflo/accounting-date";
const headers = { "Cache-Control": "private, no-store" };
async function scope(entity: string, write = false) {
  const actor = await salesActor(write);
  if (!UUID.test(entity) || !(await allowedEntities(actor)).includes(entity))
    throw new AuthError("Store not authorised.", 403);
  return actor;
}
export async function GET(request: Request) {
  try {
    const q = new URL(request.url).searchParams,
      entity = q.get("entity") || "",
      id = q.get("id") || "",
      operation = q.get("operation"),
      actor = await scope(entity),
      db = salesDatabase();
    if (operation) {
      if (!UUID.test(operation) || !UUID.test(id))
        throw new AuthError("Keep the original service request.", 400);
      const prior = await db
        .from("sales_customer_custody_events")
        .select("custody_id,actor_id,request,result")
        .eq("business_id", actor.businessId)
        .eq("id", operation)
        .maybeSingle();
      if (prior.error)
        throw new AuthError("Could not check the original request.", 503);
      if (
        prior.data &&
        (prior.data.custody_id !== id ||
          prior.data.actor_id !== actor.userId ||
          prior.data.request.entity !== entity)
      )
        throw new AuthError("Operation not authorised.", 403);
      return NextResponse.json(
        { result: prior.data?.result || null, confirmedAbsent: !prior.data },
        { headers },
      );
    }
    if (q.get("services") === "1") {
      const result = await db.rpc("sales_v2_service_items", {
        p_business: actor.businessId,
        p_group: actor.businessGroupId,
        p_entity: entity,
        p_actor: actor.userId,
        p_date: accountingToday(),
      });
      if (result.error || result.data?.version !== 1)
        throw new AuthError(
          "Reviewed service classifications unavailable.",
          503,
        );
      return NextResponse.json(
        {
          ...result.data,
          items: (result.data.items || []).map(
            (item: { profile: Record<string, unknown> }) => ({
              ...item,
              profile: {
                ...item.profile,
                evidence: "Reviewed",
                reviewedBy: undefined,
              },
            }),
          ),
        },
        { headers },
      );
    }
    if (q.get("workers") === "1") {
      const result = await db
        .from("external_parties")
        .select("id,name,metadata")
        .eq("business_group_id", actor.businessGroupId)
        .in("party_type", workerPartyTypes)
        .order("name")
        .limit(101);
      if (result.error)
        throw new AuthError("Job worker directory unavailable.", 503);
      return NextResponse.json(
        {
          workers: (result.data || [])
            .filter(
              (w) =>
                w.metadata?.archived !== true &&
                w.metadata?.status !== "archived",
            )
            .map((w) => ({ id: w.id, name: w.name })),
        },
        { headers },
      );
    }
    if (id) {
      if (!UUID.test(id)) throw new AuthError("Choose the saved service.", 400);
      const result = await db.rpc("sales_v2_custody_read", {
        p_business: actor.businessId,
        p_group: actor.businessGroupId,
        p_entity: entity,
        p_actor: actor.userId,
        p_id: id,
      });
      if (result.error || result.data?.version !== 1)
        throw new AuthError("Service unavailable in this store.", 404);
      return NextResponse.json(result.data, { headers });
    }
    const offset = Number(q.get("offset") || 0);
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100000)
      throw new AuthError("Invalid service page.", 400);
    const result = await db
      .from("sales_customer_custody")
      .select("id,order_id,customer_id,garment,quote,stage,revision,updated_at")
      .eq("business_id", actor.businessId)
      .eq("company_entity_id", entity)
      .order("updated_at", { ascending: false })
      .order("id")
      .range(offset, offset + 30);
    if (result.error)
      throw new AuthError(
        "Customer garment services need their reviewed database update.",
        503,
      );
    return NextResponse.json(
      {
        items: result.data?.slice(0, 30) || [],
        next: (result.data?.length || 0) > 30 ? offset + 30 : null,
      },
      { headers },
    );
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
      actor = await scope(body.entity, true);
    if (
      !UUID.test(body.id) ||
      !UUID.test(body.operation) ||
      !body.request ||
      !["intake", "issue", "receive", "handover"].includes(
        body.request.action,
      ) ||
      !Number.isInteger(body.request.revision)
    )
      throw new AuthError("Review the service request.", 400);
    if (
      body.request.action === "intake" &&
      body.request.referenceAssets?.length
    ) {
      if (!UUID.test(body.request.serviceLineId))
        throw new AuthError(
          "Keep the original garment photo's order line.",
          400,
        );
      const protocol = await salesDatabase().rpc(
        "sales_v2_reference_version",
        {},
      );
      if (protocol.error || protocol.data !== 1)
        throw new AuthError(
          "Saved reference photos need the reviewed database update. Nothing submitted.",
          503,
        );
    }
    const result = await salesDatabase().rpc("sales_v2_custody_command", {
      p_business: actor.businessId,
      p_group: actor.businessGroupId,
      p_entity: body.entity,
      p_actor: actor.userId,
      p_id: body.id,
      p_operation: body.operation,
      p_request: body.request,
    });
    if (result.error) {
      const known =
        /custody_|service_required|garment_received|operation_payload_changed|authorised_karigar|confirm_physical|original_reference_photo_required|invalid_reference_details/.test(
          result.error.message,
        );
      return NextResponse.json(
        {
          error: known
            ? result.error.message.replaceAll("_", " ")
            : "Service status unknown. Check the original request.",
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

import { instrumentRoute } from "@/lib/server/performance";
import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { boundedBody } from "@/lib/server/vision-storage";
import { salesDatabase } from "@/lib/server/sales-database";
import { notePosting } from "@/lib/observability/hooks";
import { salesHomePage } from "@/lib/server/sales-home";
import {
  UUID,
  allowedEntities,
  salesActor,
  salesCommand,
  visitDetails,
} from "@/lib/server/sales-workspace";
const json = (value: unknown) =>
  NextResponse.json(value, { headers: { "Cache-Control": "no-store" } });
async function handleGET(request: Request) {
  try {
    const actor = await salesActor(),
      url = new URL(request.url),
      id = url.searchParams.get("id");
    if (id) return json(await visitDetails(actor, id));
    const entities = await allowedEntities(actor),
      entity = url.searchParams.get("entity");
    if (entity && !entities.includes(entity))
      throw new AuthError("Location not authorised", 403);
    const customer=url.searchParams.get('customer');
    if(customer){
      if(!UUID.test(customer)||!entity)throw new AuthError('Choose an authorised customer and store.',400);
      const result=await salesDatabase().from('sales_visits').select('id,revision,document,updated_at,status,customer_id').eq('business_id',actor.businessId).eq('company_entity_id',entity).eq('customer_id',customer).eq('status','active').eq('created_by',actor.userId).order('updated_at',{ascending:false}).limit(30);
      if(result.error)throw new AuthError('Saved visits are unavailable.',503);
      return json({visits:result.data});
    }
    if (url.searchParams.get("home")) {
      const rawFilter = url.searchParams.get("filter") || "All";
      const filter = ["All", "In progress", "Completed", "To fulfil", "Payment due"].includes(rawFilter)
        ? rawFilter as "All" | "In progress" | "Completed" | "To fulfil" | "Payment due" : "All";
      const page = Math.max(1, Number(url.searchParams.get("page")) || 1);
      return json(await salesHomePage(actor, {
        entity: entity || entities[0], filter,
        query: (url.searchParams.get("q") || "").trim().slice(0, 120),
        offset: (page - 1) * 20, limit: 20,
      }));
    }
    const cursor = Number(url.searchParams.get("cursor") || 0);
    const offset = Number.isSafeInteger(cursor) && cursor >= 0 ? cursor : 0;
    const { data, error } = await salesDatabase()
      .from("sales_visits")
      .select("id,revision,status,document,sale_id,customer_id,updated_at,created_at,total,paid,returned,fulfilled")
      .eq("business_id", actor.businessId)
      .in("company_entity_id", entity ? [entity] : entities)
      .eq("status", "confirmed")
      .order("updated_at", { ascending: false })
      .range(offset, offset + 49);
    if (error) throw new AuthError("Sales visits unavailable. Apply migration 027.", 503);
    return json({ visits: data });
  } catch (e) {
    return e instanceof AuthError
      ? authErrorResponse(e)
      : NextResponse.json({ error: "Could not load sales" }, { status: 503 });
  }
}
async function handlePOST(request: Request) {
  let actor: Awaited<ReturnType<typeof salesActor>> | null = null,
    confirm: { id: string; eventId: string } | null = null;
  try {
    if (
      request.headers.get("origin") &&
      request.headers.get("origin") !== new URL(request.url).origin
    )
      throw new AuthError("Request not allowed", 403);
    actor = await salesActor(true);
    const body = await (await boundedBody(request, 512 * 1024)).json();
    if (body?.action === "confirm" && typeof body.eventId === "string" && typeof body.id === "string")
      confirm = { id: body.id, eventId: body.eventId };
    // Read before the command so a retry of an issued invoice is recorded as a replay.
    const prior = confirm ? await salesDatabase().from("sales_visit_events").select("id").eq("id", confirm.eventId).maybeSingle()
      .then(({ data }) => Boolean(data), () => false) : false;
    const result = await salesCommand(actor, body);
    if (confirm) await notePosting({ actor, name: "sale.completed", operationId: confirm.eventId,
      entityType: "sales_visit", entityId: confirm.id, outcome: prior ? "replay" : "first" });
    return json(result);
  } catch (e) {
    if (actor && confirm) await notePosting({ actor, name: "sale.failed", operationId: confirm.eventId,
      entityType: "sales_visit", entityId: confirm.id, outcome: "refused",
      httpStatus: e instanceof AuthError ? e.status : 503, message: e instanceof AuthError && e.status === 403 ? "forbidden" : "refused" });
    return e instanceof AuthError
      ? authErrorResponse(e)
      : NextResponse.json(
          { error: e instanceof Error ? e.message : "Could not save sale" },
          { status: 503 },
        );
  }
}

export const GET = instrumentRoute("sales-read", handleGET);

export const POST = instrumentRoute("sales-write", handlePOST);

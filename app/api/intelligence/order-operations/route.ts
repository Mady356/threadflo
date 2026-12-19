import { NextResponse } from "next/server";
import { AuthError } from "@/lib/server/auth";
import { intelligenceActor, uuid } from "@/lib/server/intelligence-workspace";
import { boundedBody, VisionError } from "@/lib/server/vision-storage";
import {
  advanceFixtureAction, attention, caseDetail, monitorOnce, observeOrder, orderProfile, queueMonitoring, reviewCase,
} from "@/lib/server/order-operations";

import { configuredPilot, requirePilot, pilotUnavailable } from "@/lib/server/merchant-agent-pilot";
export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };
const reply = (data: unknown, status = 200) => NextResponse.json(data, { status, headers });
const fail = (error: unknown) => (error instanceof AuthError || error instanceof VisionError)
  ? reply({ error: error.message }, error.status)
  : reply({ error: "Order Operations is temporarily unavailable." }, 503);

export async function GET(request: Request) {
  if (!configuredPilot().orders) return pilotUnavailable();
  try {
    const actor = await intelligenceActor();
    requirePilot("orders", actor.businessId);
    const query = new URL(request.url).searchParams;
    const entity = uuid(query.get("entity"));
    if (query.has("case")) return reply(await caseDetail(actor, entity, uuid(query.get("case"))));
    if (query.has("order")) return reply(await orderProfile(actor, entity, uuid(query.get("order"))));
    return reply(await attention(actor, entity));
  } catch (error) { return fail(error); }
}

export async function POST(request: Request) {
  if (!configuredPilot().orders) return pilotUnavailable();
  try {
    const origin = request.headers.get("origin");
    if (origin && origin !== new URL(request.url).origin) throw new AuthError("Request not allowed.", 403);
    const actor = await intelligenceActor();
    requirePilot("orders", actor.businessId);
    const body = await boundedBody(request, 4096);
    const data: Record<string, unknown> = await body.json().catch(() => { throw new AuthError("Enter a valid command.", 400); });
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new AuthError("Enter a valid command.", 400);
    const entity = uuid(data.entity);
    if (data.command === "monitor") {
      if (data.mode !== "full" && data.mode !== "incremental") throw new AuthError("Choose a monitoring mode.", 400);
      await queueMonitoring(actor, entity, data.mode);
      return reply(await monitorOnce(actor, entity));
    }
    if (data.command === "continue_monitoring") return reply(await monitorOnce(actor, entity));
    if (data.command === "observe") return reply(await observeOrder(actor, entity, uuid(data.order)));
    if (data.command === "review") return reply(await reviewCase(actor, entity, uuid(data.case), Number(data.revision), String(data.decision)));
    if (data.command === "fixture_action") return reply(await advanceFixtureAction(actor, entity, uuid(data.case), uuid(data.action)));
    throw new AuthError("Choose an Order Operations command.", 400);
  } catch (error) { return fail(error); }
}

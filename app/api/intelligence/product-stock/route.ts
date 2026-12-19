import { enqueueStockRun, readStockRuns, runStockBatch } from "@/lib/server/product-stock-worker";
import { currentReview, reviewPolicy } from "@/lib/server/product-stock-context";
import { NextResponse } from "next/server";
import { AuthError } from "@/lib/server/auth";
import { intelligenceActor, uuid } from "@/lib/server/intelligence-workspace";
import { boundedBody } from "@/lib/server/vision-storage";
import { monitorProductStock, planStockInvestigation, recordCustomerObservation, readStockHandoff, respondToStockHandoff, readStockAvailability, readStockOrderReview, readStockProfile, reviewStockCase, stockCaseHistory, stockCases, stockChoices, stockSelection } from "@/lib/server/product-stock";

import { configuredPilot, requirePilot, pilotUnavailable } from "@/lib/server/merchant-agent-pilot";
export const runtime = "nodejs";
export const maxDuration = 60;
const json = (data: unknown, status = 200) => NextResponse.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
const fail = (error: unknown) => error instanceof AuthError ? json({ error: error.message }, error.status)
  : json({ error: "Product & Stock is temporarily unavailable." }, 503);

export async function GET(request: Request) {
  if (!configuredPilot().stock) return pilotUnavailable();
  try {
    const actor = await intelligenceActor();
    requirePilot("stock", actor.businessId);
    const query = Object.fromEntries(new URL(request.url).searchParams);
    const entity = uuid(query.entity);
    if (query.view === "choices") return json(await stockChoices(actor, entity, query.location ? uuid(query.location) : undefined,
      [query.afterSubject?.slice(0, 200) ?? "", query.afterUnit?.slice(0, 40) ?? ""]));
    if (query.view === "policy") return json({ policy: await currentReview(actor, entity, query.audience ?? "branch", query.subject ?? "*") });
    const location = uuid(query.location);
    if (query.view === "advertising-handoff") return json(await readStockHandoff(actor, entity, location, uuid(query.id)));
    if (query.view === "order-review") return json(await readStockOrderReview(actor, stockSelection(query)));
    if (query.view === "availability") return json(await readStockAvailability(actor, stockSelection(query)));
    if (query.view === "runs") return json({ runs: await readStockRuns(actor, entity, location) });
    if (query.view === "cases") return json({ cases: await stockCases(actor, entity, location) });
    if (query.view === "history") return json({ events: await stockCaseHistory(actor, entity, location, uuid(query.id)) });
    if (query.view === "profile") return json({ profile: await readStockProfile(actor, stockSelection(query)) });
    throw new AuthError("Choose a Product & Stock view.", 400);
  } catch (error) { return fail(error); }
}

export async function POST(request: Request) {
  if (!configuredPilot().stock) return pilotUnavailable();
  try {
    const origin = request.headers.get("origin");
    if ((origin && origin !== new URL(request.url).origin) || request.headers.get("sec-fetch-site") === "cross-site")
      throw new AuthError("Request not allowed.", 403);
    if (!request.headers.get("content-type")?.startsWith("application/json"))
      throw new AuthError("A JSON request is required.", 415);
    const actor = await intelligenceActor();
    requirePilot("stock", actor.businessId);
    const bounded = await boundedBody(request, 12000);
    const body = await bounded.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new AuthError("Invalid request.", 400);
    if (body.action === "handoff-response") return json(await respondToStockHandoff(actor, uuid(body.entity), uuid(body.location), uuid(body.id), body));
    if (body.action === "policy") return json(await reviewPolicy(actor, uuid(body.entity), body));
    if (body.action === "observation") return json(await recordCustomerObservation(actor, stockSelection(body), body.kind, body.requestId));
    if (body.action === "scan") {
      const queued = await enqueueStockRun(actor, uuid(body.entity), uuid(body.location));
      if (typeof queued.id !== "string") throw new AuthError("The scan changed. Refresh and try again.", 409);
      const batch = await runStockBatch({ only: queued.id, size: 4, signal: request.signal });
      return json({ id: queued.id, batch });
    }
    if (body.action === "monitor") {
      if (!Array.isArray(body.scopes) || !body.scopes.length || body.scopes.length > 12 ||
          body.scopes.some((entry: unknown) => !entry || typeof entry !== "object" || Array.isArray(entry)))
        throw new AuthError("Choose between 1 and 12 exact product scopes.", 400);
      return json(await monitorProductStock(actor, body.scopes.map(stockSelection)));
    }
    if (body.action === "investigate") return json(await planStockInvestigation(actor, stockSelection(body)));
    if (body.action === "review") return json(await reviewStockCase(actor, {
      entity: uuid(body.entity), location: uuid(body.location), id: uuid(body.id),
      revision: body.revision, command: body.command, reason: typeof body.reason === "string" ? body.reason : undefined,
    }));
    throw new AuthError("Choose a Product & Stock action.", 400);
  } catch (error) { return fail(error); }
}

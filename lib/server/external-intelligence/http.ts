import { NextResponse } from "next/server";
import { externalIntelligenceOperator, type Operator } from "./access";
import { ExternalIntelligenceError } from "./store";

const MAX_BODY = 2_000_000;

export const json = (data: unknown, status = 200) =>
  NextResponse.json(data, { status, headers: { "Cache-Control": "private, no-store" } });

/** Operator gate + error mapping. Non-operators get the same 404 as a missing route. */
export async function operatorRoute(request: Request, work: (op: Operator) => Promise<Response>) {
  try {
    const op = await externalIntelligenceOperator();
    if (!op) return json({ error: "Not found" }, 404);
    if (request.method !== "GET") {
      const origin = request.headers.get("origin");
      if (origin && origin !== new URL(request.url).origin) return json({ error: "Origin mismatch" }, 403);
      if (request.headers.get("content-type")?.split(";")[0] !== "application/json") return json({ error: "Expected application/json" }, 415);
    }
    return await work(op);
  } catch (e) {
    if (e instanceof ExternalIntelligenceError) return json({ error: e.message, ...(e.details ? { problems: e.details } : {}) }, e.status);
    console.error("external-intelligence", e);
    return json({ error: "External Intelligence is unavailable" }, 500);
  }
}

export async function body(request: Request): Promise<Record<string, unknown>> {
  const raw = await request.text();
  if (raw.length > MAX_BODY) throw new ExternalIntelligenceError("File is larger than 2 MB; split the run", 413);
  try {
    const v = JSON.parse(raw);
    if (typeof v !== "object" || v === null || Array.isArray(v)) throw new Error();
    return v;
  } catch {
    throw new ExternalIntelligenceError("Body must be a JSON object", 400);
  }
}

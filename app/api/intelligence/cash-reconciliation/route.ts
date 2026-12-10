import { NextResponse } from "next/server";
import { AuthError } from "@/lib/server/auth";
import { cashFixturesEnabled, listSettlementBatches, settlementDetail } from "@/lib/server/cash-reconciliation";
import { intelligenceActor, uuid } from "@/lib/server/intelligence-workspace";

export const runtime = "nodejs";
const reply = (data: unknown, status = 200) =>
  NextResponse.json(data, { status, headers: { "Cache-Control": "private, no-store" } });

async function handle(request: Request) {
  try {
    if (!cashFixturesEnabled()) throw new AuthError("Cash reconciliation is unavailable.", 404);
    const url = new URL(request.url);
    const origin = request.headers.get("origin");
    if (request.method === "POST" && origin && origin !== url.origin)
      throw new AuthError("Request not allowed.", 403);
    const actor = await intelligenceActor();
    const entity = uuid(url.searchParams.get("entity"));
    const batch = url.searchParams.get("batch");
    const caseId = url.searchParams.get("case");
    if (request.method === "POST") return reply(await settlementDetail(actor, entity, { batch: uuid(batch) }, true));
    if (caseId !== null) return reply(await settlementDetail(actor, entity, { caseId: uuid(caseId) }));
    if (batch !== null) return reply(await settlementDetail(actor, entity, { batch: uuid(batch) }));
    return reply(await listSettlementBatches(actor, entity));
  } catch (error) {
    return error instanceof AuthError ? reply({ error: error.message }, error.status)
      : reply({ error: "Cash settlement evidence is temporarily unavailable." }, 503);
  }
}
export const GET = handle;
export const POST = handle;

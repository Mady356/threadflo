import { pilotStore } from "@/lib/communication-pilot/db";
import { handlePeriskopeWebhook } from "@/lib/communication-pilot/service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Signed Periskope message webhooks: verified, filtered by chat policy, stored. 404 unless THREADFLO_COMMUNICATION_PILOT=1. */
export async function POST(request: Request) {
  const raw = new Uint8Array(await request.arrayBuffer());
  try {
    const r = await handlePeriskopeWebhook(pilotStore(), raw, request.headers.get("x-periskope-signature"));
    return new Response(r.body, { status: r.status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  } catch (e) {
    console.error("[communication-pilot] periskope webhook storage failed", (e as Error)?.message);
    return new Response("Temporarily unavailable", { status: 503 });
  }
}

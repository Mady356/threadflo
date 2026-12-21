import { pilotStore } from "@/lib/communication-pilot/db";
import { handleMetaChallenge, handleMetaWebhook } from "@/lib/communication-pilot/service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Meta subscription challenge for the pilot app. 404 unless THREADFLO_COMMUNICATION_PILOT=1. */
export async function GET(request: Request) {
  const r = handleMetaChallenge(new URL(request.url).searchParams);
  return new Response(r.body, { status: r.status, headers: { "content-type": "text/plain", "cache-control": "no-store" } });
}

/** Signed Meta webhooks (messages, smb_message_echoes, history, account_update): verified on raw bytes, filtered by chat policy, stored. */
export async function POST(request: Request) {
  const raw = new Uint8Array(await request.arrayBuffer());
  try {
    const r = await handleMetaWebhook(pilotStore(), raw, request.headers.get("x-hub-signature-256"));
    return new Response(r.body, { status: r.status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  } catch (e) {
    // Not stored: let Meta retry. Never log the payload.
    console.error("[communication-pilot] meta webhook storage failed", (e as Error)?.message);
    return new Response("Temporarily unavailable", { status: 503 });
  }
}

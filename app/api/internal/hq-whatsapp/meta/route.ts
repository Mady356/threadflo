import type { NextRequest } from "next/server";
import { hqWhatsAppStore, reply } from "@/lib/communication-pilot/http";
import { handleMetaChallenge, handleMetaWebhook } from "@/lib/communication-pilot/service";

// The hosted HQ database is in the US; keep HQ functions next to it.
export const preferredRegion = "iad1";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Meta's subscription challenge. 404 off the HQ host or unless THREADFLO_HQ_WHATSAPP=1. */
export async function GET(req: NextRequest) {
  if (!hqWhatsAppStore(req)) return reply(404, "Not found", "text/plain");
  const r = handleMetaChallenge(req.nextUrl.searchParams);
  return reply(r.status, r.body, "text/plain");
}

/** Signed Meta webhooks: verified on the raw bytes, filtered by the account's chat policy, stored in HQ. */
export async function POST(req: NextRequest) {
  const store = hqWhatsAppStore(req);
  if (!store) return reply(404, JSON.stringify({ error: "not_found" }));
  const raw = new Uint8Array(await req.arrayBuffer());
  try {
    const r = await handleMetaWebhook(store, raw, req.headers.get("x-hub-signature-256"));
    return reply(r.status, r.body);
  } catch (e) {
    // Not stored: let Meta retry. Never log the payload.
    console.error("[hq-whatsapp] meta webhook storage failed", (e as Error)?.message);
    return reply(503, JSON.stringify({ error: "unavailable" }));
  }
}

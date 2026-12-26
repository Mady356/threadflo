import { after } from "next/server";
import { instagramConfig } from "@/lib/instagram/release";
import { challenge, messagesIn, signed } from "@/lib/instagram/webhook";
import { receive, tidyUp, world } from "@/lib/server/instagram";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;
const answer = (status: number, body: string) => new Response(body, { status, headers: { "content-type": "text/plain", "cache-control": "no-store" } });

/** Meta's one-time check of this address. */
export async function GET(request: Request) {
  const c = instagramConfig(); if (!c.configured) return answer(503, "Not configured");
  const said = challenge(new URL(request.url).searchParams, c.verifyToken); return said ? answer(200, said) : answer(403, "Forbidden");
}
/** Messages from Meta. Checked on the exact bytes, stored, then acknowledged. The words are never logged. */
export async function POST(request: Request) {
  const c = instagramConfig(); if (!c.configured) return answer(503, "Not configured");
  const raw = new Uint8Array(await request.arrayBuffer());
  if (!signed(raw, request.headers.get("x-hub-signature-256"), c.appSecret)) return answer(401, "Invalid signature");
  let body: unknown; try { body = JSON.parse(Buffer.from(raw).toString("utf8")); } catch { return answer(400, "Invalid JSON"); }
  try {
    const w = world(), found = await receive(w, messagesIn(body));
    after(() => tidyUp(w, found).catch((e) => console.error("[instagram] tidy", e instanceof Error ? e.name : "unknown")));
    return answer(200, "ok");
  } catch (e) {
    // Not stored: Meta sends it again.
    console.error("[instagram] webhook storage failed", e instanceof Error ? e.name : "unknown"); return answer(503, "Temporarily unavailable");
  }
}

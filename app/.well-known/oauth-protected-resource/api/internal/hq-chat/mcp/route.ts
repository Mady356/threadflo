import { NextRequest } from "next/server";
import { chatHost, chatMissing, chatReply } from "@/lib/living-map/hq-chat-http";
import { chatResourceMetadata } from "@/lib/living-map/hq-chat-oauth";

// The hosted HQ database is in the US; keep HQ functions next to it (the merchant app stays in sin1).
export const preferredRegion = "iad1";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Where Claude learns who signs people in for the HQ connector (RFC 9728). Public facts only. */
export function GET(req: NextRequest) {
  const config = chatHost(req);
  return config ? chatReply(chatResourceMetadata(config)) : chatMissing();
}

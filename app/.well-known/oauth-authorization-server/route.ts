import { NextRequest } from "next/server";
import { chatHost, chatMissing, chatReply } from "@/lib/living-map/hq-chat-http";
import { chatServerMetadata } from "@/lib/living-map/hq-chat-oauth";

// The hosted HQ database is in the US; keep HQ functions next to it (the merchant app stays in sin1).
export const preferredRegion = "iad1";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** The addresses of HQ's own sign-in for connected chats (RFC 8414). Public facts only. */
export function GET(req: NextRequest) {
  const config = chatHost(req);
  return config ? chatReply(chatServerMetadata(config)) : chatMissing();
}

import { NextRequest } from "next/server";
import { chatHost, chatMissing, chatOAuthFailure, chatReply } from "@/lib/living-map/hq-chat-http";
import { ChatOAuthError, registerChatClient } from "@/lib/living-map/hq-chat-oauth";
import { readEngineeringCommand } from "@/lib/observability/engineering-http";

// The hosted HQ database is in the US; keep HQ functions next to it (the merchant app stays in sin1).
export const preferredRegion = "iad1";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Client registration (RFC 7591) without a database: only Claude's own return addresses, only fixed answers. */
export async function POST(req: NextRequest) {
  if (!chatHost(req)) return chatMissing();
  try {
    const body = await readEngineeringCommand(req, 8192).catch(() => { throw new ChatOAuthError("invalid_client_metadata", "The body must be JSON."); });
    return chatReply(registerChatClient(body), 201);
  } catch (error) { return chatOAuthFailure(error); }
}

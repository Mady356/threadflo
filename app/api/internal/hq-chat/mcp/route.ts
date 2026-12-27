import { NextRequest } from "next/server";
import { hostedDatabase } from "@/lib/living-map/hosted-ledger";
import { answerChatRequest, chatDeps, chatHost, chatMissing } from "@/lib/living-map/hq-chat-http";

// The hosted HQ database is in the US; keep HQ functions next to it (the merchant app stays in sin1).
export const preferredRegion = "iad1";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * The HQ connector for Claude chats: MCP over streamable HTTP, one JSON answer per request, no session and no stream
 * (GET answers 405). Every request is identified again by its token; see docs/architecture/hq-chat-connector.md.
 */
export async function POST(req: NextRequest) {
  const config = chatHost(req);
  return config ? answerChatRequest(req, config, hostedDatabase, chatDeps) : chatMissing();
}

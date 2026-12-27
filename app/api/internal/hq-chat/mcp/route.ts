import { NextRequest } from "next/server";
import { hostedDatabase } from "@/lib/living-map/hosted-ledger";
import { answerChatRequest, chatDeps, chatHost, chatMissing } from "@/lib/living-map/hq-chat-http";
import { stepsSoon } from "@/lib/living-map/hq-worker-http";

// The hosted HQ database is in the US; keep HQ functions next to it (the merchant app stays in sin1).
export const preferredRegion = "iad1";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
// Room for the work after the answer: HQ writes the steps of a to-do the chat added.
export const maxDuration = 60;

/**
 * The HQ connector for Claude chats: MCP over streamable HTTP, one JSON answer per request, no session and no stream
 * (GET answers 405). Every request is identified again by its token; see docs/architecture/hq-chat-connector.md.
 */
export async function POST(req: NextRequest) {
  const config = chatHost(req);
  if (!config) return chatMissing();
  const answer = await answerChatRequest(req, config, hostedDatabase, chatDeps);
  // Only a request with a known token gets this far with a 200.
  if (answer.status === 200) await stepsSoon(hostedDatabase(), req);
  return answer;
}

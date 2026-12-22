import { NextRequest } from "next/server";
import { hostedDatabase } from "@/lib/living-map/hosted-ledger";
import { chatHost, chatReply } from "@/lib/living-map/hq-chat-http";
import { chatConnections, chatStored, revokeChatConnection } from "@/lib/living-map/hq-chat-oauth";
import type { ChatConnectionsView } from "@/lib/living-map/hq-chat-view";
import { requireEngineeringFounder } from "@/lib/observability/engineering-access";
import { readEngineeringCommand, sameOriginEngineeringCommand } from "@/lib/observability/engineering-http";

// The hosted HQ database is in the US; keep HQ functions next to it (the merchant app stays in sin1).
export const preferredRegion = "iad1";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const failed = (error: unknown) => console.error("[hq-chat] connections", (error as { code?: unknown })?.code ?? (error instanceof Error ? error.name : "unknown"));

/** "Connected chats" on Logistics: founders only, on the hosted HQ only. A chat's own token never opens this. */
export async function GET(req: NextRequest) {
  const config = chatHost(req);
  const founder = config && await requireEngineeringFounder();
  if (!config || !founder) return chatReply({ error: "not_found" }, 404);
  const view = (state: ChatConnectionsView["state"], connections: ChatConnectionsView["connections"] = []) =>
    chatReply({ state, url: config.resource, connections } satisfies ChatConnectionsView);
  try {
    const db = hostedDatabase();
    return await chatStored(db) ? view("ready", await chatConnections(db, founder.id)) : view("unstored");
  } catch (error) { failed(error); return view("unavailable"); }
}

/** Revoke one connection. Its next call is refused. */
export async function POST(req: NextRequest) {
  const config = chatHost(req);
  const founder = config && await requireEngineeringFounder();
  if (!config || !founder) return chatReply({ error: "not_found" }, 404);
  if (!sameOriginEngineeringCommand(req, config.origin)) return chatReply({ error: "origin_denied" }, 403);
  const body = await readEngineeringCommand(req, 1024).catch(() => null);
  if (body?.action !== "revoke") return chatReply({ error: "invalid_command" }, 400);
  try {
    const db = hostedDatabase();
    if (!(await chatStored(db))) return chatReply({ error: "chat_unstored" }, 503);
    return await revokeChatConnection(db, founder.id, body.connection) ? chatReply({ ok: true }) : chatReply({ error: "unknown_connection" }, 404);
  } catch (error) { failed(error); return chatReply({ error: "workspace_unavailable" }, 503); }
}

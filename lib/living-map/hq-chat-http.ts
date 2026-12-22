import { NextRequest, NextResponse } from "next/server";
import type { Pool } from "pg";
import { hostedHqChat, type HqChatConfig } from "@/lib/observability/hosted-hq-chat-config";
import { engineeringResponseHeaders as headers, readBoundedText, readEngineeringCommand } from "@/lib/observability/engineering-http";
import { componentRegistry } from "./component-workspace-server";
import { hostedDatabase, withHostedLedger } from "./hosted-ledger";
import { approveChatRequest, chatCaller, chatChallenge, ChatOAuthError, chatStored, chatTokens, chatUnstoredText, denyChatRequest, readChatRequest,
  type ChatCaller } from "./hq-chat-oauth";
import { answerChat, chatProtocols, type ChatDeps } from "./hq-chat-tools";
import { founderLabels, indiaToday } from "./hq-logistics";
import { slackConfig } from "./hq-slack";
import { notesView, slackFounders } from "./hq-slack-notes";
import { founderLabelFor } from "./hq-todos-view";
import { readableHandoffs } from "./hq-worker-http";
import { publishedAssessments } from "./scoped-session-service";

export const chatReply = (value: unknown, status = 200, extra: Record<string, string> = {}) => NextResponse.json(value, { status, headers: { ...headers, ...extra } });
const down = "HQ can’t reach its database right now. Try again in a moment.";
export const chatMissing = () => new NextResponse(null, { status: 404, headers });

/** The connector exists only on the hosted HQ's own address. Anywhere else every route answers 404. */
export function chatHost(req: Pick<NextRequest, "headers">): HqChatConfig | null {
  const config = hostedHqChat();
  return config && req.headers.get("host") === config.host ? config : null;
}

/** An OAuth refusal as the specification words it. Anything else is logged by its class only: never a code, a token or a body. */
export function chatOAuthFailure(error: unknown) {
  if (error instanceof ChatOAuthError) return chatReply({ error: error.code, error_description: error.description }, error.status);
  console.error("[hq-chat] sign-in", (error as { code?: unknown })?.code ?? (error instanceof Error ? error.name : "unknown"));
  return chatReply({ error: "temporarily_unavailable", error_description: down }, 503);
}

const isForm = (req: NextRequest) => Boolean(req.headers.get("content-type")?.toLowerCase().startsWith("application/x-www-form-urlencoded"));

/** The token endpoint, given the database. */
export async function answerTokenRequest(req: NextRequest, config: HqChatConfig, database: () => Pool) {
  try {
    if (!isForm(req)) throw new ChatOAuthError("invalid_request", "Send the request as application/x-www-form-urlencoded.");
    const body = await readBoundedText(req, 8192).catch(() => { throw new ChatOAuthError("invalid_request", "The request body is missing or too long."); });
    const db = database();
    if (!(await chatStored(db))) return chatReply({ error: "temporarily_unavailable", error_description: chatUnstoredText }, 503);
    return chatReply(await chatTokens(db, new URLSearchParams(body), config), 200, { Pragma: "no-cache" });
  } catch (error) { return chatOAuthFailure(error); }
}

/**
 * Allow or Cancel on the consent page. From HQ's own page only: the Origin must be HQ's, so no other site can press
 * Allow for a signed-in founder. The request is read again from the form, as strictly as when the page was shown.
 */
export async function answerConsent(req: NextRequest, config: HqChatConfig, founder: { id: string; email: string | null }, database: () => Pool) {
  if (req.headers.get("origin") !== config.origin || !isForm(req)) return chatReply({ error: "origin_denied" }, 403);
  const form = new URLSearchParams(await readBoundedText(req, 8192).catch(() => ""));
  const read = readChatRequest(form, config);
  const decision = form.getAll("decision").join();
  if (!read.ok || (decision !== "allow" && decision !== "deny")) return chatReply({ error: "invalid_request" }, 400);
  const back = (url: string) => NextResponse.redirect(url, { status: 303, headers: { ...headers, "Referrer-Policy": "no-referrer" } });
  if (decision === "deny") return back(denyChatRequest(read.request, config));
  try {
    const db = database();
    if (!(await chatStored(db))) return chatReply({ error: "temporarily_unavailable", error_description: chatUnstoredText }, 503);
    return back(await approveChatRequest(db, { id: founder.id, label: founderLabelFor(founderLabels(), founder) }, read.request, config));
  } catch (error) { return chatOAuthFailure(error); }
}

/** One MCP request. Who is asking is checked before anything in the request is read. */
export async function answerChatRequest(req: NextRequest, config: HqChatConfig, database: () => Pool, deps: (caller: ChatCaller, config: HqChatConfig) => ChatDeps) {
  // Claude calls from its own servers, without an Origin. A web page always sends one: only Claude's own is let through.
  const origin = req.headers.get("origin");
  if (origin !== null && origin !== "https://claude.ai") return new NextResponse(null, { status: 403, headers });
  const failed = (message: string) => chatReply({ jsonrpc: "2.0", id: null, error: { code: -32000, message } }, 503);
  let caller: ChatCaller | null;
  try {
    const db = database();
    if (!(await chatStored(db))) return failed(chatUnstoredText);
    caller = await chatCaller(db, req.headers.get("authorization"), config);
  } catch (error) {
    console.error("[hq-chat] sign-in", (error as { code?: unknown })?.code ?? (error instanceof Error ? error.name : "unknown"));
    return failed(down);
  }
  if (!caller) return chatReply({ error: "invalid_token", error_description: "Connect your founder account to HQ." }, 401,
    { "WWW-Authenticate": chatChallenge(config, req.headers.has("authorization")) });
  const protocol = req.headers.get("mcp-protocol-version");
  if (protocol && !chatProtocols.includes(protocol)) return new NextResponse(null, { status: 400, headers });
  if (!req.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return new NextResponse(null, { status: 415, headers });
  const message = await readEngineeringCommand(req, 16 * 1024).catch(() => null);
  const known = caller;
  const answer = await answerChat(message, () => deps(known, config));
  return answer.body ? chatReply(answer.body, answer.status) : new NextResponse(null, { status: answer.status, headers });
}

export function chatDeps(caller: ChatCaller, config: HqChatConfig): ChatDeps {
  const registry = componentRegistry(), db = hostedDatabase(), people = founderLabels();
  return { db, caller, origin: config.origin, registry, people, today: indiaToday(), readable: readableHandoffs,
    rating: (founder, component) => withHostedLedger(false, store => {
      const approved = publishedAssessments(store, { id: founder, founder: true }, registry)[component]?.assessment;
      return approved ? { score: approved.score, next: approved.milestone } : null;
    }),
    notes: scope => notesView(db, scope, { ready: Boolean(slackConfig()), founders: slackFounders(), people }) };
}

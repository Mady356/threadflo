import { queuePart } from "./hq-parts";
import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import type { Pool } from "pg";
import { hostedHqChat, hqChatClients, type HqChatConfig } from "@/lib/observability/hosted-hq-chat-config";
import { engineeringResponseHeaders as headers, readBoundedText, readEngineeringCommand } from "@/lib/observability/engineering-http";
import { componentRegistry } from "./component-workspace-server";
import { hostedDatabase, withHostedLedger } from "./hosted-ledger";
import { approveChatRequest, chatCaller, chatChallenge, ChatOAuthError, chatClientStored, chatClientUnstoredText, chatStored, chatTokens, chatUnstoredText, denyChatRequest, readChatRequest,
  type ChatCaller } from "./hq-chat-oauth";
import { answerChat, chatProtocols, type ChatActions, type ChatDeps } from "./hq-chat-tools";
import { filesConfig, filesMissing, filesStorage } from "./hq-files-storage";
import { founderLabels, indiaToday } from "./hq-logistics";
import { slackConfig } from "./hq-slack";
import { NoteError, notesView, queueNoteJob, slackFounders } from "./hq-slack-notes";
import { configuredFounderLabel, founderLabelFor } from "./hq-todos-view";
import { noticeFrom } from "./hq-notify";
import { founderControl, WorkerError } from "./hq-worker";
import { announce, kickCloud, readableHandoffs, redrawPlan } from "./hq-worker-http";
import { publishedAssessments } from "./scoped-session-service";
import { origin as repository } from "@/scripts/engineering-control-plane/phase4/workspace-policy.mjs";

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
    return chatReply(await chatTokens(db, new URLSearchParams(body), config, req.headers.get("authorization")), 200, { Pragma: "no-cache" });
  } catch (error) { return chatOAuthFailure(error); }
}

/**
 * Allow or Cancel on the consent page. From HQ's own page only: the Origin must be HQ's, so no other site can press
 * Allow for a signed-in founder. The request is read again from the form, as strictly as when the page was shown.
 */
export async function answerConsent(req: NextRequest, config: HqChatConfig, founder: { id: string; email: string | null }, database: () => Pool) {
  if (req.headers.get("origin") !== config.origin || !isForm(req)) return chatReply({ error: "origin_denied" }, 403);
  const form = new URLSearchParams(await readBoundedText(req, 32 * 1024).catch(() => ""));
  const read = readChatRequest(form, config);
  const decision = form.getAll("decision").join();
  if (!read.ok || !["allow", "allow_run", "deny"].includes(decision)) return chatReply({ error: "invalid_request" }, 400);
  const back = (url: string) => NextResponse.redirect(url, { status: 303, headers: { ...headers, "Referrer-Policy": "no-referrer" } });
  if (decision === "deny") return back(denyChatRequest(read.request, config));
  try {
    const db = database();
    if (!(await chatStored(db))) return chatReply({ error: "temporarily_unavailable", error_description: chatUnstoredText }, 503);
    if (!(await chatClientStored(db, read.request.client))) return chatReply({ error: "temporarily_unavailable", error_description: chatClientUnstoredText(read.request.client) }, 503);
    return back(await approveChatRequest(db, { id: founder.id, label: founderLabelFor(founderLabels(), founder) }, read.request, config, decision === "allow_run"));
  } catch (error) { return chatOAuthFailure(error); }
}

/** One MCP request. Who is asking is checked before anything in the request is read. */
export async function answerChatRequest(req: NextRequest, config: HqChatConfig, database: () => Pool, deps: (caller: ChatCaller, config: HqChatConfig) => ChatDeps) {
  // Claude calls from its own servers, without an Origin. A web page always sends one: only the known apps' own are let through.
  const origin = req.headers.get("origin");
  if (origin !== null && !Object.values(hqChatClients).some(client => origin === "https://" + client.site)) return new NextResponse(null, { status: 403, headers });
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
  const message = await readEngineeringCommand(req, 32 * 1024).catch(() => null);
  const known = caller;
  const answer = await answerChat(message, () => deps(known, config), known.runs);
  return answer.body ? chatReply(answer.body, answer.status) : new NextResponse(null, { status: answer.status, headers });
}

/**
 * The only way from a chat to a founder's actions: the same functions HQ's own buttons call, for a connection its founder
 * allowed to. What happened is recorded first. Null means it was refused, with the reason HQ would show.
 */
export function chatActions(db: Pool, caller: ChatCaller, pin: { repository: string; baseline: string | null; components: ReadonlySet<string> },
  tell: typeof announce = announce, kick: typeof kickCloud = kickCloud): ChatActions {
  const recorded = async <T extends object>(action: string, goal: string | null, sha: string | null, run: () => Promise<T>) => {
    if (!caller.runs) return { ok: false as const, code: "not_allowed" };
    const id = randomUUID();
    await db.query("INSERT INTO threadflo_hq.chat_actions(id, connection, founder, goal, action, plan_sha256) VALUES ($1, $2, $3, $4, $5, $6)",
      [id, caller.connection, caller.founder, goal, action, sha]);
    try {
      const value = await run();
      await db.query("UPDATE threadflo_hq.chat_actions SET goal=coalesce(goal, $2), done_at=clock_timestamp() WHERE id=$1", [id, "goal" in value ? value.goal : null]);
      return { ok: true as const, value };
    } catch (error) {
      if (error instanceof WorkerError || error instanceof NoteError) return { ok: false as const, code: error.code };
      throw error;
    }
  };
  return {
    queue: draft => recorded("queue", null, null, () => queueNoteJob(db, caller.founder, draft, pin)).then(answer => { kick(db); return answer; }),
    part: plan => recorded("queue", null, null, () => queuePart(db, caller.founder, plan, pin)),
    control: (action, goal, planSha256) => recorded(action, goal, planSha256 ?? null, async () => {
      const input = { action, goal, ...(planSha256 && { planSha256 }) };
      const answer = await founderControl(db, caller.founder, input);
      // Unlike a press in HQ, the approving founder is told as well: an approval they did not mean must not go unnoticed.
      tell(db, noticeFrom("founder", input, answer, caller.connection));
      redrawPlan(db, goal);
      kick(db);
      return answer as { state: string; control: string | null };
    }),
  };
}

export function chatDeps(caller: ChatCaller, config: HqChatConfig): ChatDeps {
  const registry = componentRegistry(), db = hostedDatabase(), people = founderLabels();
  // The storage key stays in hq-files-storage.ts: a tool gets functions that sign and check, never the key.
  const storage = filesConfig();
  return { db, caller, origin: config.origin, registry,
    ...(caller.runs && { act: chatActions(db, caller, { repository, baseline: registry.revision, components: new Set(registry.components.map(item => item.id)) }) }),
    people, today: indiaToday(), readable: readableHandoffs,
    files: { storage: storage && filesStorage(storage), missing: filesMissing(), who: founder => configuredFounderLabel(people, founder, process.env.THREADFLO_HQ_FOUNDER_LABELS) },
    rating: (founder, component) => withHostedLedger(false, store => {
      const approved = publishedAssessments(store, { id: founder, founder: true }, registry)[component]?.assessment;
      return approved ? { score: approved.score, next: approved.milestone } : null;
    }),
    notes: scope => notesView(db, scope, { ready: Boolean(slackConfig()), founders: slackFounders(), people }) };
}

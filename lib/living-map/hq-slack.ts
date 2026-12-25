import { createHmac, timingSafeEqual } from "node:crypto";
import type { Pool } from "pg";
import { containsPrivateMaterial } from "@/scripts/engineering-control-plane/phase2/profiles.mjs";
import { readPicture, slackFile } from "./hq-picture";
import type { SlackMessageView, SlackView } from "./hq-slack-view";

/**
 * Slack for the founders (docs/architecture/hq-slack.md).
 *
 * 1. HQ posts the queue's notices (plan to approve, confirm on a Mac, result ready, job stopped, out of tokens) to one
 *    channel: a fixed title, the job's title and a link to the job. Sent from `deliverNotice`, once per notice.
 * 2. HQ keeps what people write in that channel, shown in HQ next to the map item or job it mentions. Display only:
 *    nothing in this file approves, queues, cancels or runs anything. A founder's own `@HQ …` starts a task instead, and
 *    only those words reach a plan (hq-slack-plans.ts).
 *
 * Every Events API request is signed by Slack. Only the configured workspace and channel are read; bots, direct
 * messages and everything else are ignored. Only the id of a founder's picture goes on to a task (hq-picture.ts), and
 * only the ids of the files a founder tells HQ to store go on to its file storage (hq-files-slack.ts). Secrets come from
 * the environment and are never logged.
 */

export type SlackConfig = { token: string; signingSecret: string; channel: string; team: string; origin: string };
export type SlackMethod = "chat.postMessage" | "users.info";
/** One Slack Web API call. Resolves to Slack's answer when it says ok, else null. Never throws. */
export type SlackSend = (method: SlackMethod, body: Record<string, unknown>) => Promise<Record<string, unknown> | null>;

export const slackVariables = ["THREADFLO_HQ_SLACK_BOT_TOKEN", "THREADFLO_HQ_SLACK_SIGNING_SECRET", "THREADFLO_HQ_SLACK_CHANNEL_ID",
  "THREADFLO_HQ_SLACK_TEAM_ID"] as const;
const shapes: Record<(typeof slackVariables)[number], RegExp> = {
  THREADFLO_HQ_SLACK_BOT_TOKEN: /^xoxb-[A-Za-z0-9-]{10,250}$/,
  THREADFLO_HQ_SLACK_SIGNING_SECRET: /^[0-9a-f]{32}$/,
  // A public channel. HQ subscribes to message.channels only, so a private channel would never be heard.
  THREADFLO_HQ_SLACK_CHANNEL_ID: /^C[A-Z0-9]{6,20}$/,
  THREADFLO_HQ_SLACK_TEAM_ID: /^T[A-Z0-9]{6,20}$/,
};

/** The names of the settings that are missing or malformed. Never their values. */
export function slackMissing(env: Record<string, string | undefined> = process.env) {
  return slackVariables.filter(name => !shapes[name].test(env[name]?.trim() ?? ""));
}

/** All four settings, or null. Slack is used only when every one of them is present and well formed. */
export function slackConfig(env: Record<string, string | undefined> = process.env, origin = env.THREADFLO_ENGINEERING_ORIGIN ?? ""): SlackConfig | null {
  if (slackMissing(env).length || !/^https:\/\/[a-z0-9]+(?:[.-][a-z0-9]+)+$/.test(origin)) return null;
  return { token: env.THREADFLO_HQ_SLACK_BOT_TOKEN!.trim(), signingSecret: env.THREADFLO_HQ_SLACK_SIGNING_SECRET!.trim(),
    channel: env.THREADFLO_HQ_SLACK_CHANNEL_ID!.trim(), team: env.THREADFLO_HQ_SLACK_TEAM_ID!.trim(), origin };
}

/**
 * Slack's request signature (v0): HMAC-SHA256 of `v0:{timestamp}:{raw body}` with the signing secret, compared in
 * constant time. A request more than five minutes from now is refused, so a recorded request cannot be replayed later;
 * a replay inside the window carries the same event id and is dropped as a duplicate.
 */
export function verifySlackSignature(secret: string, timestamp: string | null, signature: string | null, raw: string, now = Date.now()):
  "ok" | "missing" | "stale" | "bad" {
  if (!timestamp || !signature) return "missing";
  if (!/^\d{1,12}$/.test(timestamp) || !/^v0=[0-9a-f]{64}$/.test(signature)) return "bad";
  if (Math.abs(Math.floor(now / 1000) - Number(timestamp)) > 300) return "stale";
  const expected = createHmac("sha256", secret).update("v0:" + timestamp + ":" + raw, "utf8").digest();
  const given = Buffer.from(signature.slice(3), "hex");
  return given.length === expected.length && timingSafeEqual(given, expected) ? "ok" : "bad";
}

export type SlackInbound =
  | { kind: "challenge"; challenge: string }
  | { kind: "message"; eventId: string; channel: string; ts: string; threadTs: string | null; user: string; text: string; files: boolean;
      /** A picture that came with it: Slack's file id only. Its name and address are never read. */ picture?: ReturnType<typeof readPicture>;
      /** Slack's ids of the files that came with it, for "store this" (hq-files-slack.ts). Their names and addresses are never read here. */ fileIds?: string[];
      /** HQ's own user id in this workspace, as Slack names it in the signed event. What "@HQ" looks like in the text. */ bot: string | null }
  | { kind: "edit"; eventId: string; channel: string; ts: string; user: string; text: string }
  | { kind: "ignore"; reason: string };

type Json = Record<string, unknown>;
const object = (value: unknown): Json | null => value && typeof value === "object" && !Array.isArray(value) ? value as Json : null;
const slackTs = /^\d{9,11}\.\d{6}$/;
const slackUser = /^[UW][A-Z0-9]{2,20}$/;
function botOf(input: Json) {
  const own = Array.isArray(input.authorizations) ? input.authorizations.map(object).find(entry => entry?.is_bot === true && typeof entry.user_id === "string" && slackUser.test(entry.user_id)) : null;
  return own ? own.user_id as string : null;
}
/** Slack's ids of the files in a signed message event: kept by Slack itself, each once, at most twenty. */
function readFileIds(files: unknown) {
  if (!Array.isArray(files)) return [];
  const ids = files.slice(0, 20).map(object).filter(file => file && typeof file.id === "string" && slackFile.test(file.id) && file.is_external !== true).map(file => file!.id as string);
  return [...new Set(ids)];
}
const fromBot = (event: Json) => "bot_id" in event || "bot_profile" in event || "app_id" in event || event.subtype === "bot_message";
export const textLimit = 4000;

/**
 * What a signed request asks for. Only a person's plain message (or one with files, whose files are never fetched)
 * in the configured public channel of the configured workspace is kept, plus a simple edit of one. Everything else,
 * including bots, HQ's own posts, joins, deletions and direct messages, is ignored.
 */
export function readSlackEvent(body: unknown, config: Pick<SlackConfig, "team" | "channel">): SlackInbound {
  const input = object(body);
  if (!input) return { kind: "ignore", reason: "not_json" };
  if (input.type === "url_verification") {
    return typeof input.challenge === "string" && /^[A-Za-z0-9_-]{1,200}$/.test(input.challenge)
      ? { kind: "challenge", challenge: input.challenge } : { kind: "ignore", reason: "bad_challenge" };
  }
  if (input.type !== "event_callback") return { kind: "ignore", reason: "type" };
  if (input.team_id !== config.team) return { kind: "ignore", reason: "team" };
  const eventId = input.event_id, event = object(input.event);
  if (typeof eventId !== "string" || !/^Ev[A-Za-z0-9]{6,40}$/.test(eventId) || !event) return { kind: "ignore", reason: "shape" };
  if (event.type !== "message") return { kind: "ignore", reason: "event" };
  if (event.channel !== config.channel || event.channel_type !== "channel") return { kind: "ignore", reason: "channel" };
  if (fromBot(event)) return { kind: "ignore", reason: "bot" };
  if (event.subtype === "message_changed") {
    const message = object(event.message);
    if (!message || fromBot(message) || (message.subtype !== undefined) || typeof message.user !== "string" || !slackUser.test(message.user) ||
        typeof message.ts !== "string" || !slackTs.test(message.ts) || typeof message.text !== "string") return { kind: "ignore", reason: "edit" };
    // Slack also sends message_changed when a reply is added under a message or a link preview appears. Only a
    // person's edit carries `edited`.
    if (!object(message.edited)) return { kind: "ignore", reason: "not_an_edit" };
    return { kind: "edit", eventId, channel: config.channel, ts: message.ts, user: message.user, text: message.text };
  }
  if (event.subtype !== undefined && event.subtype !== "file_share") return { kind: "ignore", reason: "subtype" };
  if (typeof event.user !== "string" || !slackUser.test(event.user) || typeof event.ts !== "string" || !slackTs.test(event.ts) ||
      typeof event.text !== "string") return { kind: "ignore", reason: "shape" };
  const threadTs = typeof event.thread_ts === "string" && slackTs.test(event.thread_ts) && event.thread_ts !== event.ts ? event.thread_ts : null;
  const picture = readPicture(event.files), fileIds = readFileIds(event.files);
  return { kind: "message", eventId, channel: config.channel, ts: event.ts, threadTs, user: event.user, text: event.text,
    files: event.subtype === "file_share" || Array.isArray(event.files), ...(picture && { picture }), ...(fileIds.length && { fileIds }), bot: botOf(input) };
}

const controls = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g;
/** The text HQ keeps: bounded, without control characters, and withheld entirely when it looks like a path or a key. */
export function screenSlackText(text: string) {
  const clean = text.replace(controls, " ");
  if (containsPrivateMaterial(clean)) return { text: null, withheld: true };
  return { text: clean.length > textLimit ? clean.slice(0, textLimit - 1).trimEnd() + "…" : clean, withheld: false };
}

/** A person's display name from users.info, screened like a title. */
export function screenSlackName(value: unknown) {
  if (typeof value !== "string") return null;
  const name = value.replace(controls, " ").trim().slice(0, 80);
  return name && !containsPrivateMaterial(name) ? name : null;
}

/** The message's own address in Slack. Opens it for anyone in the workspace who can see the channel. */
export const slackPermalink = (channel: string, ts: string) => "https://slack.com/archives/" + channel + "/p" + ts.replace(".", "");

// ------------------------------------------------------------------ What a message mentions

export type MatchItem = { id: string; names: string[] };
export type Mention = { goal: string | null; component: string | null; reasons: string[] };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const filler = new Set(["a", "an", "the", "for", "of", "to", "and", "or", "by", "in", "on", "&", "/"]);
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// A name is matched only when it has two words that mean something. "Sales", "Ask" or "For stock" are everyday words.
const distinctive = (name: string) => name.split(/\s+/).filter(word => /[\p{L}\p{N}]/u.test(word) && !filler.has(word.toLowerCase())).length >= 2;

/** Jobs linked from the text: an HQ job address on this HQ's own host. */
export function linkedGoals(text: string, origin: string) {
  const host = new URL(origin).host;
  const goals = new Set<string>();
  for (const [address] of text.replace(/&amp;/g, "&").matchAll(/https:\/\/[^\s|<>]+/g)) {
    try {
      const url = new URL(address);
      const goal = url.searchParams.get("job")?.toLowerCase() ?? "";
      if (url.host === host && uuid.test(goal)) goals.add(goal);
    } catch { /* Not an address. */ }
  }
  return [...goals];
}

/**
 * What a message is about, decided conservatively and explained. A thread reply to HQ's post about a job, or a link
 * to exactly one job, files it under that job. A map item is matched by its id ("module:purchase") or by its full name
 * when that name has at least two meaningful words. If the text names two different items, neither is chosen and the
 * message waits in Unfiled for a founder.
 */
export function mentionsIn(text: string, items: MatchItem[], origin: string, threadGoal: string | null = null): Mention {
  const reasons: string[] = [];
  let goal: string | null = null;
  if (threadGoal) { goal = threadGoal; reasons.push("is a reply to HQ’s post about this job"); }
  else {
    const goals = linkedGoals(text, origin);
    if (goals.length === 1) { goal = goals[0]; reasons.push("links to this job"); }
  }
  const known = new Map(items.map(item => [item.id, item]));
  const plain = text.replace(/<([^<>|]*)\|([^<>]*)>/g, " $2 ").replace(/<[^<>]*>/g, " ").replace(/https?:\/\/\S+/g, " ").replace(/&amp;/g, "&");
  const ids = new Set([...plain.matchAll(/(?<![\w:./-])([a-z]+:[a-z0-9][a-z0-9.-]*[a-z0-9])(?![\w:/-])/g)].map(match => match[1]).filter(id => known.has(id)));
  let component: string | null = null;
  if (ids.size === 1) { component = [...ids][0]; reasons.push("names " + component); }
  else if (ids.size === 0) {
    const spans: { id: string; name: string; start: number; end: number }[] = [];
    for (const item of items) {
      for (const name of new Set(item.names.filter(distinctive))) {
        const pattern = new RegExp("(?<![\\p{L}\\p{N}])" + escape(name).replace(/\s+/g, "\\s+") + "(?![\\p{L}\\p{N}])", "giu");
        for (const match of plain.matchAll(pattern)) spans.push({ id: item.id, name, start: match.index!, end: match.index! + match[0].length });
      }
    }
    // "Purchase Orders" inside "Post purchase orders today" is one mention, of the longer name.
    const kept = spans.filter(span => !spans.some(other => other !== span && other.start <= span.start && other.end >= span.end &&
      other.end - other.start > span.end - span.start));
    const named = new Set(kept.map(span => span.id));
    if (named.size === 1) { const [span] = kept; component = span.id; reasons.push("names “" + span.name + "”"); }
  }
  return { goal, component, reasons };
}

// ------------------------------------------------------------------ Storage (migration 005)

// 42P01: the table is not there (005 has not been applied). 42501: it is there but this login may not use it.
const unstored = (error: unknown) => ["42P01", "42501", "3F000"].includes(String((error as { code?: unknown })?.code));
// Migration 005 is applied by hand, some time after this code. Until it is seen once, each use first asks whether the
// table exists, so a page load never puts an error in the database log.
let stored = false;
export async function slackStored(db: Pool) {
  if (stored) return true;
  stored = Boolean((await db.query("SELECT to_regclass('threadflo_hq.slack_messages') AS found")).rows[0]?.found);
  return stored;
}

export type Ingest = { outcome: "stored" | "edited" | "duplicate" | "unknown" | "unstored"; lookup: string | null };

/**
 * Keeps one message, once. The event id is the claim: Slack retries an event it thinks was missed, and the retry
 * finds its id already recorded. Runs in one short transaction, well inside Slack's three seconds.
 */
export async function ingestSlackEvent(db: Pool, event: Extract<SlackInbound, { kind: "message" | "edit" }>,
  { items, origin }: { items: MatchItem[]; origin: string }): Promise<Ingest> {
  if (!(await slackStored(db))) return { outcome: "unstored", lookup: null };
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL statement_timeout = '2s'");
    await client.query("SET LOCAL lock_timeout = '1s'");
    const claim = await client.query("INSERT INTO threadflo_hq.slack_events(event_id) VALUES ($1) ON CONFLICT DO NOTHING", [event.eventId]);
    if (!claim.rowCount) { await client.query("ROLLBACK"); return { outcome: "duplicate", lookup: null }; }
    const screened = screenSlackText(event.text);
    if (event.kind === "edit") {
      // A simple update: the new words replace the old ones. Where the message is filed does not change.
      const { rowCount } = await client.query(`UPDATE threadflo_hq.slack_messages SET text=$4, withheld=$5, edited_at=clock_timestamp()
        WHERE channel=$1 AND ts=$2 AND user_id=$3`, [event.channel, event.ts, event.user, screened.text, screened.withheld]);
      await client.query("COMMIT");
      return { outcome: rowCount ? "edited" : "unknown", lookup: null };
    }
    const thread = event.threadTs ? (await client.query<{ goal: string }>(
      "SELECT goal FROM threadflo_hq.slack_posts WHERE channel=$1 AND ts=$2", [event.channel, event.threadTs])).rows[0]?.goal ?? null : null;
    const mention = mentionsIn(event.text, items, origin, thread);
    const goal = mention.goal && (thread || (await client.query("SELECT 1 FROM threadflo_hq.worker_jobs WHERE goal=$1", [mention.goal])).rowCount)
      ? mention.goal : null;
    const reasons = mention.reasons.filter(reason => goal || !reason.includes("job"));
    const filed = goal || mention.component;
    const { rows: [known] } = await client.query<{ user_name: string }>(`SELECT user_name FROM threadflo_hq.slack_messages
      WHERE user_id=$1 AND user_name IS NOT NULL ORDER BY received_at DESC LIMIT 1`, [event.user]);
    const inserted = await client.query(`INSERT INTO threadflo_hq.slack_messages(channel, ts, thread_ts, user_id, user_name, text, withheld, files,
        permalink, posted_at, component, goal, filed_by, filed_reason, filed_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, to_timestamp($10::double precision), $11, $12, $13, $14, CASE WHEN $13::text IS NULL THEN NULL ELSE clock_timestamp() END)
      ON CONFLICT (channel, ts) DO NOTHING`,
      [event.channel, event.ts, event.threadTs, event.user, known?.user_name ?? null, screened.text, screened.withheld, event.files,
        slackPermalink(event.channel, event.ts), Number(event.ts), mention.component, goal, filed ? "auto" : null,
        filed ? reasons.join(" and ").slice(0, 200) : null]);
    await client.query("COMMIT");
    if (!inserted.rowCount) return { outcome: "duplicate", lookup: null };
    return { outcome: "stored", lookup: known ? null : event.user };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    if (unstored(error)) return { outcome: "unstored", lookup: null };
    throw error;
  } finally { client.release(); }
}

/** After the answer to Slack: the person's display name, asked once per person and kept on their messages. */
export async function rememberSlackName(db: Pool, user: string, send: SlackSend) {
  const answer = await send("users.info", { user });
  const profile = object(object(answer?.user)?.profile);
  const name = screenSlackName(profile?.display_name) ?? screenSlackName(profile?.real_name) ?? screenSlackName(object(answer?.user)?.name);
  if (!name) return false;
  await db.query("UPDATE threadflo_hq.slack_messages SET user_name=$2 WHERE user_id=$1 AND user_name IS NULL", [user, name]);
  return true;
}

/** HQ's own post about a job, so that a reply in its thread is filed under that job. */
export async function recordSlackPost(db: Pool, channel: string, ts: string, notice: { goal: string; kind: string; key: string }) {
  if (!slackTs.test(ts)) return;
  await db.query(`INSERT INTO threadflo_hq.slack_posts(channel, ts, goal, kind, key) VALUES ($1, $2, $3, $4, $5)
    ON CONFLICT DO NOTHING`, [channel, ts, notice.goal, notice.kind, notice.key]);
}

type Row = { ts: string; thread_ts: string | null; user_id: string; user_name: string | null; text: string | null; withheld: boolean;
  files: boolean; edited_at: Date | null; posted_at: Date; permalink: string; component: string | null; goal: string | null;
  filed_by: "auto" | "founder" | null; filed_reason: string | null };
const view = (row: Row): SlackMessageView => ({ ts: row.ts, threadTs: row.thread_ts, user: row.user_id, author: row.user_name,
  text: row.withheld ? null : row.text, withheld: row.withheld, files: row.files, edited: Boolean(row.edited_at),
  at: row.posted_at.toISOString(), permalink: row.permalink, component: row.component, goal: row.goal, filedBy: row.filed_by, reason: row.filed_reason });
const columns = "ts, thread_ts, user_id, user_name, text, withheld, files, edited_at, posted_at, permalink, component, goal, filed_by, filed_reason";

/**
 * The messages a founder's page shows: those about one job, those about one map item, or (on Today) the latest few
 * and everything still unfiled. Never throws: the page it is part of must still load.
 */
export async function slackView(db: Pool, scope: { goal?: string | null; component?: string | null },
  { config = slackConfig(), env = process.env }: { config?: SlackConfig | null; env?: Record<string, string | undefined> } = {}): Promise<SlackView> {
  if (!config) return { state: "unset", missing: [...slackMissing(env)], channelUrl: null, messages: [] };
  const channelUrl = "https://slack.com/app_redirect?team=" + config.team + "&channel=" + config.channel;
  try {
    if (!(await slackStored(db))) return { state: "unstored", missing: [], channelUrl, messages: [] };
    const where = "channel=$1 AND dismissed_at IS NULL";
    const { rows } = scope.goal ? await db.query<Row>(`SELECT ${columns} FROM threadflo_hq.slack_messages WHERE ${where} AND goal=$2
        ORDER BY posted_at DESC LIMIT 50`, [config.channel, scope.goal])
      : scope.component ? await db.query<Row>(`SELECT ${columns} FROM threadflo_hq.slack_messages WHERE ${where} AND component=$2
        ORDER BY posted_at DESC LIMIT 50`, [config.channel, scope.component])
        : await db.query<Row>(`(SELECT ${columns} FROM threadflo_hq.slack_messages WHERE ${where} AND (goal IS NOT NULL OR component IS NOT NULL)
            ORDER BY posted_at DESC LIMIT 5)
          UNION ALL (SELECT ${columns} FROM threadflo_hq.slack_messages WHERE ${where} AND goal IS NULL AND component IS NULL
            ORDER BY posted_at DESC LIMIT 25) ORDER BY posted_at DESC`, [config.channel]);
    return { state: "ready", missing: [], channelUrl, messages: rows.map(view) };
  } catch (error) {
    if (!unstored(error)) console.error("[hq-slack] view", (error as { code?: unknown })?.code ?? "unknown");
    return { state: "unstored", missing: [], channelUrl, messages: [] };
  }
}

export class SlackError extends Error {
  constructor(public code: "slack_unset" | "slack_unstored" | "invalid_command" | "unknown_message") { super(code); }
}

/**
 * A founder attaches a message by hand: to a map item, to a job, back to Unfiled, or away ("not about anything").
 * The caller has already checked that the item exists and that this founder may read the job.
 */
export async function fileSlackMessage(db: Pool, founder: string, input: { ts: unknown; component?: string | null; goal?: string | null; target: "attach" | "unfile" | "dismiss" },
  config: SlackConfig | null = slackConfig()) {
  if (!config) throw new SlackError("slack_unset");
  if (typeof input.ts !== "string" || !slackTs.test(input.ts)) throw new SlackError("invalid_command");
  if (input.target === "attach" && !input.component && !input.goal) throw new SlackError("invalid_command");
  if (!(await slackStored(db).catch(() => false))) throw new SlackError("slack_unstored");
  const attach = input.target === "attach";
  try {
    const { rowCount } = await db.query(`UPDATE threadflo_hq.slack_messages SET component=$3, goal=$4, filed_by=$5, filed_reason=NULL,
        filed_founder=$6, filed_at=clock_timestamp(), dismissed_at=CASE WHEN $7::boolean THEN clock_timestamp() ELSE NULL END
      WHERE channel=$1 AND ts=$2`, [config.channel, input.ts, attach ? input.component ?? null : null, attach ? input.goal ?? null : null,
      attach ? "founder" : null, founder, input.target === "dismiss"]);
    if (!rowCount) throw new SlackError("unknown_message");
  } catch (error) {
    if (unstored(error)) throw new SlackError("slack_unstored");
    throw error;
  }
  return { ok: true };
}

// ------------------------------------------------------------------ Slack's Web API

const allowed: SlackMethod[] = ["chat.postMessage", "users.info"];

/**
 * The only two calls HQ makes to Slack, each with the bot token, each given up after `timeoutMs`. HQ never follows a
 * redirect and never calls any other method or address.
 */
export function slackApi(config: Pick<SlackConfig, "token">, { send = fetch, timeoutMs = 4000, base = "https://slack.com/api/" }:
  { send?: typeof fetch; timeoutMs?: number; base?: string } = {}): SlackSend {
  return async (method, body) => {
    if (!allowed.includes(method)) return null;
    try {
      const json = method === "chat.postMessage";
      const response = await send(base + method, {
        method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(timeoutMs),
        headers: { authorization: "Bearer " + config.token,
          "content-type": json ? "application/json; charset=utf-8" : "application/x-www-form-urlencoded" },
        body: json ? JSON.stringify(body) : new URLSearchParams(Object.entries(body).map(([key, value]) => [key, String(value)])).toString(),
      });
      if (!response.ok) return null;
      const answer = object(await response.json().catch(() => null));
      return answer?.ok === true ? answer : null;
    } catch { return null; }
  };
}

// ------------------------------------------------------------------ The Events API request

export type SlackAnswer = { status: number; body: Record<string, unknown> };
export const slackBodyLimit = 65536;

/**
 * One Events API request, from its raw bytes to the answer Slack gets. The signature is checked before the body is
 * read as JSON. Anything Slack should not retry (an ignored event, a duplicate, a database without migration 005) is
 * answered 200, so Slack never turns the subscription off; a database that is down is answered 503 and Slack retries.
 * `later` runs the display-name lookup after the answer.
 */
export async function answerSlackEvent(db: Pool, config: SlackConfig, raw: string, headers: { timestamp: string | null; signature: string | null },
  { items, now = Date.now(), send = slackApi(config), later, heard }: { items: () => MatchItem[]; now?: number; send?: SlackSend; later: (task: () => Promise<unknown>) => void;
    /** Tasks (hq-slack-plans.ts): called once for each new message of a person, after Slack has its answer. */
    heard?: (event: Extract<SlackInbound, { kind: "message" }>) => Promise<unknown> }): Promise<SlackAnswer> {
  if (raw.length > slackBodyLimit) return { status: 413, body: { error: "too_large" } };
  const signed = verifySlackSignature(config.signingSecret, headers.timestamp, headers.signature, raw, now);
  if (signed !== "ok") return { status: 401, body: { error: "signature_" + signed } };
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return { status: 400, body: { error: "invalid_json" } }; }
  const event = readSlackEvent(body, config);
  if (event.kind === "challenge") return { status: 200, body: { challenge: event.challenge } };
  if (event.kind === "ignore") return { status: 200, body: { ok: true, ignored: event.reason } };
  const result = await ingestSlackEvent(db, event, { items: items(), origin: config.origin });
  if (result.lookup) {
    const user = result.lookup;
    later(() => rememberSlackName(db, user, send).catch(error =>
      console.error("[hq-slack] name", (error as { code?: unknown })?.code ?? (error instanceof Error ? error.name : "unknown"))));
  }
  if (heard && event.kind === "message" && result.outcome === "stored") {
    later(() => heard(event).catch(error =>
      console.error("[hq-slack] task", (error as { code?: unknown })?.code ?? (error instanceof Error ? error.name : "unknown"))));
  }
  return { status: 200, body: { ok: true, outcome: result.outcome } };
}

import { createHash } from "node:crypto";
import type { Pool } from "pg";
import { agentId } from "@/scripts/engineering-control-plane/contract.mjs";
import { containsPrivateMaterial } from "@/scripts/engineering-control-plane/phase2/profiles.mjs";
import { isCloudPlan } from "./hq-cloud-view";
import { heldText } from "./hq-improve-view";
import { jobSize } from "./hq-job-size";
import { isExhausted, jobPath, reasonText } from "./hq-work";
import { pushConfig, readPushTarget, sendPush, type PushConfig, type PushOutcome, type PushTarget } from "./hq-push";
import { workerJobTitle } from "./hq-worker";
import { recordSlackPost, slackApi, slackStored, type SlackConfig, type SlackSend } from "./hq-slack";

/**
 * Notifications for the Mac worker queue (docs/architecture/hq-shared-worker.md, "Notifications").
 *
 * Four moments are worth interrupting a founder for: a plan waits for approval, an approved plan waits on a Mac,
 * a job finished, and a job stopped because an agent ran out of tokens. Each is sent once, to the founders who can
 * read the job, never to the founder who caused it, and only to browsers a founder switched on themselves.
 * A job HQ started by itself (hq-improve.md) is told about less: when HQ merged it, when it needs a founder after all, and
 * when HQ stopped doing this by itself.
 *
 * Nothing here is part of the queue. It runs after the queue request has been answered, and every failure ends here.
 */

export type NoticeKind = "plan_ready" | "confirm" | "result" | "failed" | "improved" | "held";
export type WorkerNotice = { kind: NoticeKind; goal: string; key: string; actor?: string; reason?: string;
  /** A result whose draft pull request was opened, or was due and was not. */
  delivery?: "opened" | "kept" };
export type NoticeJob = { goal: string; kind: "assess" | "steward" | "note" | "part" | "handoff"; title: string | null; mac: string | null; macOwner: string | null; anyDevice: boolean;
  /** Looks small (hq-job-size.ts): the Mac may start it by itself. A hint: the Mac decides. */ small?: boolean };
export type NoticeMessage = { title: string; body: string; url: string; tag: string };
export type PushStatus = { state: "ready" | "unset" | "unstored"; publicKey: string | null; devices: string[] };

type Json = Record<string, unknown>;
const sha = /^[0-9a-f]{64}$/;
const devicesPerFounder = 8;
// 42P01: the table is not there (004 has not been applied). 42501: it is there but this login may not use it.
const unstored = (error: unknown) => ["42P01", "42501", "3F000"].includes(String((error as { code?: unknown })?.code));
export const endpointHash = (endpoint: string) => createHash("sha256").update(endpoint).digest("hex");

/** What a finished queue request is worth telling someone, or null. Read from the request and its answer only. */
export function noticeFrom(route: "report" | "result" | "founder", input: Json, output: unknown, founder?: string): WorkerNotice | null {
  const out = output && typeof output === "object" ? output as Json : {};
  const { goal } = input;
  if (typeof goal !== "string" || !agentId.test(goal)) return null;
  if (route === "founder") {
    return input.action === "approve_plan" && typeof input.planSha256 === "string" && sha.test(input.planSha256) && founder
      ? { kind: "confirm", goal, key: input.planSha256, actor: founder } : null;
  }
  const fence = Number.isSafeInteger(input.fence) && (input.fence as number) > 0 ? String(input.fence) : null;
  if (route === "result") {
    // A step of an open pull request (hq-ship.ts) is told in the job's Slack thread and on its page. It is no new result.
    // HQ's own jobs have no thread: founders hear when one was merged, and when one waits for them after all.
    if (input.ship && typeof input.ship === "object") {
      return !fence || !out.own ? null : out.ship === "merged" && out.auto === true && out.live === undefined ? { kind: "improved", goal, key: fence }
        : out.own === "leave" ? { kind: "result", goal, key: fence, delivery: "opened" } : null;
    }
    if (out.own) return null;
    // A plan that ends in a draft pull request is announced once, when that is settled.
    if (!fence || out.state !== "awaiting_delivery" || out.delivery === "planned") return null;
    return { kind: "result", goal, key: fence, ...((out.delivery === "opened" || out.delivery === "kept") && { delivery: out.delivery }) };
  }
  // Approved by HQ itself, or a job of HQ's own that stopped: on Work, and nobody is interrupted for it.
  if (out.approved === true || out.own) return null;
  if (input.state === "awaiting_plan_approval" && out.parked === true && typeof out.planSha256 === "string" && sha.test(out.planSha256)) {
    return { kind: "plan_ready", goal, key: out.planSha256 };
  }
  return fence && input.state === "failed" && out.state === "failed" && typeof input.reason === "string" && /^[a-z][a-z0-9_]{0,63}$/.test(input.reason)
    ? { kind: "failed", goal, key: fence, reason: input.reason } : null;
}

const clip = (text: string, limit: number) => text.length > limit ? text.slice(0, limit - 1).trimEnd() + "…" : text;
// A name a person typed. Anything that looks like a path or a key is left out, as everywhere else in the queue.
const safe = (text: string | null) => text && !containsPrivateMaterial(text) ? text.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, " ").trim() : "";

const unnamed = (job: Pick<NoticeJob, "kind">) => job.kind === "assess" ? "A judge job" : job.kind === "steward" ? "A read-only check" : "An HQ job";
/** The job's title as a notice shows it, or a plain stand-in when it has none or it looks like a path or a key. */
export const noticeName = (job: Pick<NoticeJob, "kind" | "title">) => clip(safe(job.title), 120) || unnamed(job);

/** The few plain words a founder reads on a lock screen: what happened and the job's title. Never a prompt, a path or a key. */
export function noticeMessage(notice: WorkerNotice, job: NoticeJob): NoticeMessage {
  const judge = job.kind === "assess", check = job.kind === "steward";
  const name = noticeName(job);
  const mac = clip(safe(job.mac), 60);
  const [title, body] = notice.kind === "plan_ready" ? [judge ? "Judge plan to approve" : check ? "Check plan to approve" : "Plan to approve", name + (mac ? " · from " + mac : "")]
    : notice.kind === "confirm" && job.small ? ["Approved · small job", name + " · it starts by itself if " + (job.anyDevice || !mac ? "a Mac" : mac) + " allows small jobs. Otherwise confirm it there."]
      : notice.kind === "confirm" ? ["Confirm on " + (job.anyDevice || !mac ? "a Mac" : mac), name + " · approved in HQ. It starts when someone confirms it on the Mac."]
      : notice.kind === "result" ? [judge ? "Verdict ready" : check ? "Report ready" : notice.delivery === "opened" ? "Draft pull request ready" : "Result ready",
        name + (notice.delivery === "kept" ? " · the pull request was not opened" : "")]
        : notice.kind === "improved" ? ["HQ improved something by itself", name + " · merged. HQ is being rebuilt with it. Shops get nothing before a release."]
        : notice.kind === "held" ? ["HQ stopped improving itself", heldText(notice.reason ?? "").what]
        : isExhausted(notice.reason) ? ["Out of tokens · job stopped", name + (mac ? " · on " + mac : "")]
          : ["Job stopped", name + " · " + reasonText(notice.reason)];
  return { title, body: clip(body, 200), url: jobPath(notice.goal), tag: "hq-job-" + notice.goal };
}

/**
 * Who is told. Everyone who can read the job, except the founder who just did the thing. A plan approved for one Mac
 * concerns the founder who enrolled that Mac. A job a person declined or stopped at a Mac is not news to that Mac's founder.
 */
export function noticeRecipients(notice: WorkerNotice, job: NoticeJob, readers: string[]) {
  const own = notice.kind === "failed" && ["mac_declined", "stopped_on_mac"].includes(notice.reason ?? "") ? job.macOwner : null;
  return [...new Set(readers)].filter(founder => founder !== notice.actor && founder !== own &&
    (notice.kind !== "confirm" || job.anyDevice || !job.macOwner || founder === job.macOwner));
}

// Migration 004 is applied by hand, some time after this code. Until it is seen once, each read first asks whether the
// table exists, so a page load never puts an error in the database log.
let stored = false;

/** This founder's browsers, and whether HQ can notify at all. Never throws: the page it is part of must still load. */
export async function pushStatus(db: Pool, founder: string, config: PushConfig | null = pushConfig()): Promise<PushStatus> {
  try {
    if (!stored) {
      stored = Boolean((await db.query("SELECT to_regclass('threadflo_hq.push_subscriptions') AS found")).rows[0]?.found);
      if (!stored) return { state: config ? "unstored" : "unset", publicKey: null, devices: [] };
    }
    const { rows } = await db.query<{ endpoint_hash: string }>(
      "SELECT endpoint_hash FROM threadflo_hq.push_subscriptions WHERE founder=$1 ORDER BY created_at", [founder]);
    return { state: config ? "ready" : "unset", publicKey: config?.publicKey ?? null, devices: rows.map(row => row.endpoint_hash) };
  } catch (error) {
    if (!unstored(error)) console.error("[hq-notify] status", (error as { code?: unknown })?.code ?? "unknown");
    return { state: config ? "unstored" : "unset", publicKey: null, devices: [] };
  }
}

export class NotifyError extends Error {
  constructor(public code: "push_unset" | "push_unstored" | "invalid_subscription" | "unknown_subscription") { super(code); }
}

/** A browser asked to be notified. The same browser signing in as someone else moves to them. Oldest devices drop off past eight. */
export async function savePushSubscription(db: Pool, founder: string, input: unknown, config: PushConfig | null = pushConfig()) {
  if (!config) throw new NotifyError("push_unset");
  const target = readPushTarget(input);
  if (!target) throw new NotifyError("invalid_subscription");
  try {
    await db.query(`INSERT INTO threadflo_hq.push_subscriptions(endpoint_hash, founder, endpoint, p256dh, auth) VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT (endpoint_hash) DO UPDATE SET founder=excluded.founder, p256dh=excluded.p256dh, auth=excluded.auth, created_at=clock_timestamp()`,
      [endpointHash(target.endpoint), founder, target.endpoint, target.p256dh, target.auth]);
    await db.query(`DELETE FROM threadflo_hq.push_subscriptions WHERE founder=$1 AND endpoint_hash NOT IN (
      SELECT endpoint_hash FROM threadflo_hq.push_subscriptions WHERE founder=$1 ORDER BY created_at DESC LIMIT ${devicesPerFounder})`, [founder]);
  } catch (error) {
    if (unstored(error)) throw new NotifyError("push_unstored");
    throw error;
  }
  return pushStatus(db, founder, config);
}

export async function removePushSubscription(db: Pool, founder: string, endpoint: unknown) {
  if (typeof endpoint !== "string" || endpoint.length > 1000) throw new NotifyError("invalid_subscription");
  try {
    await db.query("DELETE FROM threadflo_hq.push_subscriptions WHERE endpoint_hash=$1 AND founder=$2", [endpointHash(endpoint), founder]);
  } catch (error) {
    if (unstored(error)) throw new NotifyError("push_unstored");
    throw error;
  }
  return pushStatus(db, founder);
}

type Sender = (config: PushConfig, target: PushTarget, payload: string) => Promise<PushOutcome>;

/** "Send a test": one message to one of this founder's own browsers, so they can see it arrive. */
export async function testPush(db: Pool, founder: string, endpoint: unknown, { config = pushConfig(), send = sendPush as Sender } = {}) {
  if (!config) throw new NotifyError("push_unset");
  if (typeof endpoint !== "string" || endpoint.length > 1000) throw new NotifyError("invalid_subscription");
  let target: PushTarget | undefined;
  try {
    ({ rows: [target] } = await db.query<PushTarget>(`SELECT endpoint, p256dh, auth FROM threadflo_hq.push_subscriptions
      WHERE endpoint_hash=$1 AND founder=$2`, [endpointHash(endpoint), founder]));
  } catch (error) {
    if (unstored(error)) throw new NotifyError("push_unstored");
    throw error;
  }
  if (!target) throw new NotifyError("unknown_subscription");
  const outcome = await send(config, target, JSON.stringify({ title: "Threadflo HQ", body: "Notifications are on for this device.",
    url: "/internal/control-room/map?area=overview", tag: "hq-test" }));
  if (outcome === "gone") await db.query("DELETE FROM threadflo_hq.push_subscriptions WHERE endpoint_hash=$1", [endpointHash(endpoint)]).catch(() => undefined);
  return { sent: outcome === "sent", gone: outcome === "gone" };
}

// "skipped": the notice was not sent anywhere (already sent, or no such job).
export type SlackOutcome = "posted" | "failed" | "unset" | "unstored" | "skipped";
export type Delivery = { outcome: "sent" | "unset" | "unstored" | "duplicate" | "unknown_job" | "nobody"; sent: number; failed: number; removed: number;
  /** Present when the caller passed a Slack channel. */
  slack?: SlackOutcome };
const nothing = (outcome: Delivery["outcome"]): Delivery => ({ outcome, sent: 0, failed: 0, removed: 0 });

/**
 * The founders' Slack channel, for `deliverNotice`. `founders` are everyone who may read HQ: a handoff's title is
 * posted only when every one of them can read that job, because everyone in the channel sees the post.
 */
export type SlackChannel = { config: SlackConfig | null; send?: SlackSend; founders: string[];
  /** A job a founder gave HQ in Slack: its notices go to that thread instead (hq-slack-plans.ts). Null: it has none. */
  thread?: (notice: WorkerNotice) => Promise<SlackOutcome | null> };
type Readers = (founders: string[], job: NoticeJob) => Promise<string[]> | string[];

const escapeSlack = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * A notice as one Slack message: the same fixed title as the browser notification, the job's title (screened the
 * same way) and a link that opens the job in HQ. No Mac name, prompt, plan, path or key. A plain link, not a button,
 * so nothing in Slack sends anything back to HQ.
 */
export function slackNotice(notice: WorkerNotice, job: NoticeJob, origin: string, { titled = true } = {}) {
  // A channel post names no Mac: "Confirm on a Mac".
  const { title } = noticeMessage(notice, { ...job, mac: null, anyDevice: true });
  const name = titled ? noticeName(job) : unnamed(job);
  const url = origin + jobPath(notice.goal);
  return { text: escapeSlack(title + ": " + name), unfurl_links: false, unfurl_media: false,
    blocks: [{ type: "section", text: { type: "mrkdwn", text: "*" + escapeSlack(title) + "*\n" + escapeSlack(name) + "\n<" + escapeSlack(url) + "|Open in HQ>" } }] };
}

async function postToSlack(db: Pool, notice: WorkerNotice, job: NoticeJob, slack: SlackChannel, readers: Readers): Promise<SlackOutcome> {
  const config = slack.config!;
  try {
    if (!(await slackStored(db))) return "unstored";
    const threaded = await slack.thread?.(notice);
    if (threaded) return threaded;
    // Judge jobs, checks and jobs queued from a Slack note are read by every founder. A handoff follows session membership.
    const readable = job.kind === "handoff" ? await readers(slack.founders, job) : slack.founders;
    const titled = slack.founders.length > 0 && slack.founders.every(founder => readable.includes(founder));
    const send = slack.send ?? slackApi(config);
    const answer = await send("chat.postMessage", { channel: config.channel, ...slackNotice(notice, job, config.origin, { titled }) });
    if (!answer || typeof answer.ts !== "string") return "failed";
    await recordSlackPost(db, config.channel, answer.ts, notice).catch(() => undefined);
    return "posted";
  } catch { return "failed"; }
}

/**
 * Sends one notice. `readers` says which of the subscribed founders may read this job (session membership, as in HQ).
 * The row in worker_notices is the claim: whoever inserts it sends, and everyone else stops. A notice is therefore
 * sent at most once, to the browsers and to Slack alike. If this server dies between the claim and the send it is not
 * sent at all, and the count in HQ is what the founder sees instead.
 */
export async function deliverNotice(db: Pool, notice: WorkerNotice, { config = pushConfig(), send = sendPush as Sender,
  readers, slack }: { config?: PushConfig | null; send?: Sender; readers: Readers; slack?: SlackChannel }): Promise<Delivery> {
  const channel = slack?.config ? slack : null;
  const finish = (push: Delivery, posted: SlackOutcome): Delivery => slack ? { ...push, slack: posted } : push;
  if (!config && !channel) return finish(nothing("unset"), "unset");
  try {
    const { rows: [row] } = await db.query<{ objective: string | null; kind: string | null; mac: string | null; owner: string | null; any_device: boolean; plan: unknown }>(
      `SELECT j.packet->'spec'->>'objective' AS objective, j.packet->>'kind' AS kind, d.name AS mac, d.enrolled_by AS owner, j.any_device, j.plan
        FROM threadflo_hq.worker_jobs j LEFT JOIN threadflo_hq.worker_devices d ON d.id=coalesce(j.worker, j.proposed_by) WHERE j.goal=$1`, [notice.goal]);
    if (!row) return finish(nothing("unknown_job"), channel ? "skipped" : "unset");
    const job: NoticeJob = { goal: notice.goal, kind: row.kind === "assess" || row.kind === "steward" || row.kind === "note" || row.kind === "part" ? row.kind : "handoff", title: workerJobTitle(row.objective),
      mac: row.mac, macOwner: row.owner, anyDevice: row.any_device, ...(jobSize(row.plan).size === "small" && { small: true }) };
    const claim = await db.query("INSERT INTO threadflo_hq.worker_notices(goal, kind, key) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
      [notice.goal, notice.kind, notice.key]);
    if (!claim.rowCount) return finish(nothing("duplicate"), channel ? "skipped" : "unset");
    // Nobody has to confirm a cloud job anywhere. Only its own Slack thread says that it was approved.
    if (notice.kind === "confirm" && isCloudPlan(row.plan)) return finish(nothing("nobody"), await channel?.thread?.(notice) ?? "skipped");
    const [push, posted] = await Promise.all([config ? pushNotice(db, notice, job, config, send, readers) : nothing("unset"),
      channel ? postToSlack(db, notice, job, channel, readers) : "unset" as const]);
    return finish(push, posted);
  } catch (error) {
    if (unstored(error)) return finish(nothing("unstored"), channel ? "unstored" : "unset");
    throw error;
  }
}

async function pushNotice(db: Pool, notice: WorkerNotice, job: NoticeJob, config: PushConfig, send: Sender, readers: Readers): Promise<Delivery> {
  const { rows: subscriptions } = await db.query<PushTarget & { founder: string; endpoint_hash: string }>(
    "SELECT endpoint_hash, founder, endpoint, p256dh, auth FROM threadflo_hq.push_subscriptions");
  if (!subscriptions.length) return nothing("nobody");
  const told = new Set(noticeRecipients(notice, job, await readers([...new Set(subscriptions.map(row => row.founder))], job)));
  const targets = subscriptions.filter(row => told.has(row.founder));
  if (!targets.length) return nothing("nobody");
  const payload = JSON.stringify(noticeMessage(notice, job));
  const outcomes = await Promise.all(targets.map(target => send(config, target, payload).catch((): PushOutcome => "failed")));
  const gone = targets.filter((_target, index) => outcomes[index] === "gone").map(target => target.endpoint_hash);
  if (gone.length) await db.query("DELETE FROM threadflo_hq.push_subscriptions WHERE endpoint_hash = ANY($1)", [gone]).catch(() => undefined);
  return { outcome: "sent", sent: outcomes.filter(outcome => outcome === "sent").length,
    failed: outcomes.filter(outcome => outcome === "failed").length, removed: gone.length };
}

import { createHash } from "node:crypto";
import type { Pool } from "pg";
import { agentId } from "@/scripts/engineering-control-plane/contract.mjs";
import { containsPrivateMaterial } from "@/scripts/engineering-control-plane/phase2/profiles.mjs";
import { isExhausted, jobPath, reasonText } from "./hq-work";
import { pushConfig, readPushTarget, sendPush, type PushConfig, type PushOutcome, type PushTarget } from "./hq-push";
import { workerJobTitle } from "./hq-worker";

/**
 * Notifications for the Mac worker queue (docs/architecture/hq-shared-worker.md, "Notifications").
 *
 * Four moments are worth interrupting a founder for: a plan waits for approval, an approved plan waits on a Mac,
 * a job finished, and a job stopped because an agent ran out of tokens. Each is sent once, to the founders who can
 * read the job, never to the founder who caused it, and only to browsers a founder switched on themselves.
 *
 * Nothing here is part of the queue. It runs after the queue request has been answered, and every failure ends here.
 */

export type NoticeKind = "plan_ready" | "confirm" | "result" | "failed";
export type WorkerNotice = { kind: NoticeKind; goal: string; key: string; actor?: string; reason?: string };
export type NoticeJob = { goal: string; kind: "assess" | "steward" | "handoff"; title: string | null; mac: string | null; macOwner: string | null; anyDevice: boolean };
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
  if (route === "result") return fence && out.state === "awaiting_delivery" ? { kind: "result", goal, key: fence } : null;
  if (input.state === "awaiting_plan_approval" && out.parked === true && typeof out.planSha256 === "string" && sha.test(out.planSha256)) {
    return { kind: "plan_ready", goal, key: out.planSha256 };
  }
  return fence && input.state === "failed" && out.state === "failed" && typeof input.reason === "string" && /^[a-z][a-z0-9_]{0,63}$/.test(input.reason)
    ? { kind: "failed", goal, key: fence, reason: input.reason } : null;
}

const clip = (text: string, limit: number) => text.length > limit ? text.slice(0, limit - 1).trimEnd() + "…" : text;
// A name a person typed. Anything that looks like a path or a key is left out, as everywhere else in the queue.
const safe = (text: string | null) => text && !containsPrivateMaterial(text) ? text.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, " ").trim() : "";

/** The few plain words a founder reads on a lock screen: what happened and the job's title. Never a prompt, a path or a key. */
export function noticeMessage(notice: WorkerNotice, job: NoticeJob): NoticeMessage {
  const judge = job.kind === "assess", check = job.kind === "steward";
  const name = clip(safe(job.title), 120) || (judge ? "A judge job" : check ? "A read-only check" : "An HQ job");
  const mac = clip(safe(job.mac), 60);
  const [title, body] = notice.kind === "plan_ready" ? [judge ? "Judge plan to approve" : check ? "Check plan to approve" : "Plan to approve", name + (mac ? " · from " + mac : "")]
    : notice.kind === "confirm" ? ["Confirm on " + (job.anyDevice || !mac ? "a Mac" : mac), name + " · approved in HQ. It starts when someone confirms it on the Mac."]
      : notice.kind === "result" ? [judge ? "Verdict ready" : check ? "Report ready" : "Result ready", name]
        : isExhausted(notice.reason) ? ["Out of tokens · job stopped", name + (mac ? " · on " + mac : "")]
          : ["Job stopped", name + " · " + reasonText(notice.reason)];
  return { title, body: clip(body, 200), url: jobPath(notice.goal), tag: "hq-job-" + notice.goal };
}

/**
 * Who is told. Everyone who can read the job, except the founder who just did the thing. A plan approved for one Mac
 * concerns the founder who enrolled that Mac. A job a person declined or stopped at a Mac is not news to that Mac's founder.
 */
export function noticeRecipients(notice: WorkerNotice, job: NoticeJob, readers: string[]) {
  const own = ["mac_declined", "stopped_on_mac"].includes(notice.reason ?? "") ? job.macOwner : null;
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

export type Delivery = { outcome: "sent" | "unset" | "unstored" | "duplicate" | "unknown_job" | "nobody"; sent: number; failed: number; removed: number };
const nothing = (outcome: Delivery["outcome"]): Delivery => ({ outcome, sent: 0, failed: 0, removed: 0 });

/**
 * Sends one notice. `readers` says which of the subscribed founders may read this job (session membership, as in HQ).
 * The row in worker_notices is the claim: whoever inserts it sends, and everyone else stops. A notice is therefore
 * sent at most once. If this server dies between the claim and the send it is not sent at all, and the count in HQ
 * is what the founder sees instead.
 */
export async function deliverNotice(db: Pool, notice: WorkerNotice, { config = pushConfig(), send = sendPush as Sender,
  readers }: { config?: PushConfig | null; send?: Sender; readers: (founders: string[], job: NoticeJob) => Promise<string[]> | string[] }): Promise<Delivery> {
  if (!config) return nothing("unset");
  try {
    const { rows: [row] } = await db.query<{ objective: string | null; kind: string | null; mac: string | null; owner: string | null; any_device: boolean }>(
      `SELECT j.packet->'spec'->>'objective' AS objective, j.packet->>'kind' AS kind, d.name AS mac, d.enrolled_by AS owner, j.any_device
        FROM threadflo_hq.worker_jobs j LEFT JOIN threadflo_hq.worker_devices d ON d.id=coalesce(j.worker, j.proposed_by) WHERE j.goal=$1`, [notice.goal]);
    if (!row) return nothing("unknown_job");
    const job: NoticeJob = { goal: notice.goal, kind: row.kind === "assess" ? "assess" : row.kind === "steward" ? "steward" : "handoff", title: workerJobTitle(row.objective),
      mac: row.mac, macOwner: row.owner, anyDevice: row.any_device };
    const claim = await db.query("INSERT INTO threadflo_hq.worker_notices(goal, kind, key) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
      [notice.goal, notice.kind, notice.key]);
    if (!claim.rowCount) return nothing("duplicate");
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
  } catch (error) {
    if (unstored(error)) return nothing("unstored");
    throw error;
  }
}

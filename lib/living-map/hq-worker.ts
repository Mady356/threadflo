import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { agentId } from "@/scripts/engineering-control-plane/contract.mjs";
import { containsPrivateMaterial } from "@/scripts/engineering-control-plane/phase2/profiles.mjs";
import { contractDigest } from "@/scripts/engineering-control-plane/phase4/contracts.mjs";
import { deliveryAttempts, jobDelivery, plansPullRequest, readDeliveryReport } from "./hq-delivery";
import { planPicture, readContext, readNotes } from "./hq-job-context-view";
import { cloudDevice } from "./hq-cloud-view";
import { approvesItself, mergesItself } from "./hq-improve-gate";
import { hqItself, improveMark, ownLimits, passingTroubles } from "./hq-improve-view";
import { jobSize } from "./hq-job-size";
import { planLoop, readLoop, type Loop } from "./hq-loop";
import { canChange, canCheck, jobShip, mergeMinutes, readShipReport, shipAttempts, storedShip, watchLooks } from "./hq-ship";
import { readVerdict, type AgentVerdict, type VerdictSummary } from "./manifesto-verdict";

/**
 * Shared engineering worker, phase 1 (docs/architecture/hq-shared-worker.md).
 * The queue stores, leases and fences jobs. Nothing here starts an agent or runs a command.
 *
 *  - Enrolment codes: 6 characters, 10 minutes, single use, stored as an HMAC.
 *  - Device secret: 256-bit, returned once; only its hash is stored.
 *  - Access tokens: 15-minute HMAC tokens bound to the device's token version.
 *    Every request re-reads the device row, so revoking takes effect at once.
 *  - Every report quotes the claim fence. A lapsed lease stalls the job. It never requeues it.
 *  - A reported plan parks the job: no holder and no lease while it waits for a founder, however long that takes.
 *  - Running needs both approvals of the same plan digest: a founder's in HQ, and a `mac_approved` event from the Mac
 *    that holds the current fence. A person at the Mac gives it, or for a small job the Mac itself where a person
 *    switched that on there. The event then says `automatic`, and HQ shows it as such.
 *  - One exception to the first of the two: a small job HQ started by itself, while a founder allows that
 *    (hq-improve-gate.ts). HQ then approves it, and says it was HQ. The Mac's own go-ahead stays as it is.
 */

export const leaseSeconds = 90;
export const reclaimMinutes = 10;
export const tokenSeconds = 15 * 60;
const enrolmentMinutes = 10;
const enrolmentAttempts = 5;
// No 0/O, 1/I/L: codes are read aloud and typed by hand.
const alphabet = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const active = ["claimed", "discovery", "awaiting_plan_approval", "running", "candidate_ready"];
const sha = /^[0-9a-f]{64}$/;
const jobs = "threadflo_hq.worker_jobs";

export class WorkerError extends Error {
  constructor(public code: string, public status = 409) { super(code); }
}

export type WorkerDevice = { id: string; name: string; tokenVersion: number };
type Json = Record<string, unknown>;

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const isObject = (value: unknown): value is Json => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const lease = `clock_timestamp() + interval '${leaseSeconds} seconds'`;

function signingSecret() {
  const raw = process.env.THREADFLO_HQ_WORKER_TOKEN_SECRET?.trim();
  if (!raw || raw.length < 32) throw new WorkerError("workspace_unavailable", 503);
  return createHash("sha256").update(raw).digest();
}

const sign = (purpose: string, value: string) => createHmac("sha256", signingSecret()).update(`hq-worker.${purpose}.${value}`).digest();

export function issueWorkerToken(device: { id: string; tokenVersion: number }, now = Date.now()) {
  const exp = Math.floor(now / 1000) + tokenSeconds;
  const body = Buffer.from(JSON.stringify({ v: 1, sub: device.id, tv: device.tokenVersion, exp })).toString("base64url");
  return { accessToken: `tfw.${body}.${sign("token", body).toString("base64url")}`, accessTokenExpiresAt: new Date(exp * 1000).toISOString() };
}

export function verifyWorkerToken(token: string, now = Date.now()) {
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "tfw") return null;
  const given = Buffer.from(parts[2], "base64url");
  const expected = sign("token", parts[1]);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    return claims.v === 1 && agentId.test(claims.sub) && Number.isInteger(claims.tv) && claims.exp * 1000 >= now
      ? { id: claims.sub as string, tokenVersion: claims.tv as number } : null;
  } catch { return null; }
}

export async function transaction<T>(db: Pool, run: (client: PoolClient) => Promise<T>) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout = '4s'");
    const result = await run(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally { client.release(); }
}

const parked = "state='awaiting_plan_approval' AND worker IS NULL";
// A Mac holds a finished job only for its pull request: to open, check, merge or close it. No agent runs and the result is already recorded.
const delivering = "state='candidate_ready' AND candidate IS NOT NULL";
const planned = "plan_sha256 IS NOT NULL AND proposed_by IS NOT NULL";

/**
 * A lapsed lease does not prove the Mac stopped, so the job stalls instead of returning to the queue.
 * The exception is a Mac that was only showing an approved plan: nothing has run, so the job parks again
 * (a pending pause or cancel takes effect, since no Mac is left to acknowledge it). A Mac that was opening the pull
 * request of a finished job loses nothing either: the job goes back to its recorded result, and the same Mac tries again.
 */
const sweep = (db: Pool | PoolClient) => db.query(`UPDATE ${jobs} SET
    state=CASE WHEN ${delivering} THEN 'awaiting_delivery' WHEN state<>'awaiting_plan_approval' THEN 'stalled' WHEN control='pause' THEN 'paused'
      WHEN control='cancel' THEN 'cancelled' ELSE state END,
    stalled_at=CASE WHEN state<>'awaiting_plan_approval' AND NOT (${delivering}) THEN lease_expires_at END,
    worker=CASE WHEN state<>'awaiting_plan_approval' THEN worker END,
    control=CASE WHEN state<>'awaiting_plan_approval' THEN control END,
    lease_expires_at=NULL, updated_at=clock_timestamp() WHERE lease_expires_at <= clock_timestamp()`);

export async function createEnrolment(db: Pool, founder: string) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const code = Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join("");
    // Only one code is ever live.
    const { rows: [row] } = await db.query<{ expires_at: Date }>(`WITH retired AS (
        UPDATE threadflo_hq.worker_enrolments SET expires_at=clock_timestamp()
        WHERE redeemed_at IS NULL AND expires_at > clock_timestamp())
      INSERT INTO threadflo_hq.worker_enrolments(code_hash, created_by, expires_at)
      VALUES ($1, $2, clock_timestamp() + interval '${enrolmentMinutes} minutes')
      ON CONFLICT DO NOTHING RETURNING expires_at`, [sign("enrol", code).toString("hex"), founder]);
    if (row) return { code, expiresAt: row.expires_at.toISOString() };
  }
  throw new WorkerError("workspace_unavailable", 503);
}

export async function enrolDevice(db: Pool, input: Json) {
  const code = String(input.code ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const name = typeof input.name === "string" ? input.name.trim().slice(0, 60) : "";
  if (!name || code.length !== 6 || [...code].some(letter => !alphabet.includes(letter))) throw new WorkerError("invalid_command", 400);
  const secret = `tfw_${randomBytes(32).toString("base64url")}`;
  // Any wrong guess counts against the live code, so six characters cannot be searched.
  const { rows: [device] } = await db.query<{ id: string; token_version: number }>(`WITH hit AS (
      UPDATE threadflo_hq.worker_enrolments SET redeemed_at=clock_timestamp()
      WHERE code_hash=$1 AND redeemed_at IS NULL AND expires_at > clock_timestamp() AND failed_attempts < ${enrolmentAttempts}
      RETURNING created_by),
    miss AS (
      UPDATE threadflo_hq.worker_enrolments SET failed_attempts=failed_attempts+1
      WHERE redeemed_at IS NULL AND expires_at > clock_timestamp() AND NOT EXISTS (SELECT 1 FROM hit))
    INSERT INTO threadflo_hq.worker_devices(name, secret_hash, enrolled_by, last_seen_at)
    SELECT $2, $3, created_by, clock_timestamp() FROM hit RETURNING id, token_version`,
    [sign("enrol", code).toString("hex"), name, sha256(`device:${secret}`)]);
  if (!device) throw new WorkerError("enrolment_rejected", 400);
  return { deviceId: device.id, deviceSecret: secret, ...issueWorkerToken({ id: device.id, tokenVersion: device.token_version }) };
}

export async function exchangeDeviceSecret(db: Pool, input: Json) {
  const { deviceId, deviceSecret } = input;
  if (typeof deviceId !== "string" || !agentId.test(deviceId) || typeof deviceSecret !== "string" ||
      !/^tfw_[A-Za-z0-9_-]{43}$/.test(deviceSecret)) throw new WorkerError("unauthorized", 401);
  const { rows: [device] } = await db.query<{ token_version: number }>(`SELECT token_version FROM threadflo_hq.worker_devices
    WHERE id=$1 AND secret_hash=$2 AND revoked_at IS NULL`, [deviceId, sha256(`device:${deviceSecret}`)]);
  if (!device) throw new WorkerError("unauthorized", 401);
  return issueWorkerToken({ id: deviceId, tokenVersion: device.token_version });
}

export async function authenticateWorker(db: Pool, authorization: string | null): Promise<WorkerDevice> {
  const claims = authorization?.startsWith("Bearer ") ? verifyWorkerToken(authorization.slice(7)) : null;
  if (!claims) throw new WorkerError("unauthorized", 401);
  const { rows: [device] } = await db.query<{ name: string }>(`UPDATE threadflo_hq.worker_devices SET last_seen_at=clock_timestamp()
    WHERE id=$1 AND token_version=$2 AND revoked_at IS NULL RETURNING name`, [claims.id, claims.tokenVersion]);
  if (!device) throw new WorkerError("unauthorized", 401);
  return { ...claims, name: device.name };
}

export async function revokeDevice(db: Pool, id: unknown) {
  if (typeof id !== "string" || !agentId.test(id)) throw new WorkerError("invalid_command", 400);
  const { rowCount } = await db.query(`UPDATE threadflo_hq.worker_devices SET revoked_at=clock_timestamp(), token_version=token_version+1
    WHERE id=$1 AND revoked_at IS NULL`, [id]);
  if (!rowCount) throw new WorkerError("unknown_device", 404);
}

/** The loop a founder chose with "Queue this job", inside the caps, or null for a job that runs once. */
export function queuedLoop(value: unknown): Loop | null {
  if (value === undefined || value === null) return null;
  const loop = readLoop(value);
  if (!loop) throw new WorkerError("invalid_loop", 400);
  return loop;
}

/** One row per handoff. The caller has already checked that this founder may read the handoff. */
export async function queueJob(db: Pick<Pool, "query">, founder: string, goal: string, packet: { spec: { repository: string } } & Json) {
  if (!agentId.test(goal) || typeof packet.spec?.repository !== "string") throw new WorkerError("invalid_command", 400);
  const { rowCount } = await db.query(`INSERT INTO ${jobs}(goal, packet, repository, queued_by) VALUES ($1, $2, $3, $4)
    ON CONFLICT DO NOTHING`, [goal, JSON.stringify(packet), packet.spec.repository, founder]);
  if (!rowCount) throw new WorkerError("already_queued");
}

/**
 * A founder changed a task before it ran (hq-slack-plans.ts). A job's packet never changes, and the plan's digest is over
 * it, so the changed task is a NEW job and the old one ends here, in the same transaction: its plan, its approval and its
 * buttons are worth nothing from this moment. A Mac that holds the old job is told to cancel and can no longer start it:
 * `running` is refused while a control is pending. A job that is already running is never replaced. A finished one keeps
 * its result: only its Merge stops working from here on, and its draft pull request is closed once the new job has its own
 * (`supersede`). That is not possible once a founder pressed Merge.
 */
export async function replaceJob(client: PoolClient, founder: string, old: string): Promise<{ packet: Json; plan: unknown; built?: number }> {
  await sweep(client);
  const { rows: [job] } = await client.query<{ state: string; packet: Json; plan: unknown; waiting: boolean; candidate: Json | null }>(
    `SELECT state, packet, plan, (${parked}) AS waiting, candidate FROM ${jobs} WHERE goal=$1 FOR UPDATE`, [old]);
  if (!job) throw new WorkerError("unknown_goal", 404);
  const cloud = job.packet.runner === "cloud";
  if (job.candidate && ["candidate_ready", "awaiting_delivery"].includes(job.state)) {
    if (cloud) throw new WorkerError("cloud_on_github");
    const number = jobDelivery(job)?.number, ship = storedShip(job.candidate);
    // A Mac that is checking it now may finish: its answer no longer counts (`recordShip`).
    if (!number || !canChange(job)) throw new WorkerError(["merge", "merging", "merged"].includes(String(ship?.state)) ? "already_merging" : "invalid_transition");
    await client.query(`UPDATE ${jobs} SET candidate=$2, updated_at=clock_timestamp() WHERE goal=$1`,
      [old, JSON.stringify({ ...job.candidate, ship: { state: "replaced", attempt: 0, by: founder, at: new Date().toISOString() } })]);
    return { packet: job.packet, plan: job.plan, built: number };
  }
  // Nothing in the cloud confirms a cancel. The session's key stops working at once instead.
  if (cloud && job.state === "claimed") {
    await client.query(`UPDATE ${jobs} SET state='cancelled', lease_expires_at=NULL, control=NULL, control_by=$2, updated_at=clock_timestamp() WHERE goal=$1`, [old, founder]);
  } else if (["claimed", "discovery"].includes(job.state) || (job.state === "awaiting_plan_approval" && !job.waiting)) {
    await client.query(`UPDATE ${jobs} SET control='cancel', control_by=$2, updated_at=clock_timestamp() WHERE goal=$1`, [old, founder]);
  } else if (job.waiting || job.state === "queued" || job.state === "paused") {
    await client.query(`UPDATE ${jobs} SET state='cancelled', control=NULL, control_by=$2, updated_at=clock_timestamp() WHERE goal=$1`, [old, founder]);
  } else if (job.state !== "failed") throw new WorkerError(job.state === "running" ? "already_running" : "invalid_transition");
  return { packet: job.packet, plan: job.plan };
}

/**
 * One attempt. The route repeats it to long-poll. A worker's own recently stalled job comes first, then an approved
 * plan waiting for it, then the queue. An approved plan goes back to the Mac that proposed it (the plan was made
 * against that Mac's checkout) unless a founder opened it to any Mac. It keeps its state and gets a new fence.
 */
export async function claimJob(db: Pool, device: WorkerDevice, repository: unknown, deliver: unknown = false, pictures: unknown = false, ship: unknown = false, parts: unknown = false, /** Only what a founder already approved: the Mac is waiting on another plan. */ approved: unknown = false) {
  if (typeof repository !== "string" || !repository || repository.length > 200) throw new WorkerError("invalid_command", 400);
  await sweep(db);
  // Seconds of work, and no agent: before any other job. Only for an app that knows how: an older one never asks.
  const finished = deliver === true ? await claimDelivery(db, device, repository) : null;
  if (finished) return finished;
  const shipping = ship === true ? await claimShip(db, device, repository) : null;
  if (shipping) return shipping;
  const { rows: [job] } = await db.query(`WITH next AS (
      SELECT goal FROM ${jobs}
      WHERE repository=$2 AND (state='queued' OR (state='stalled' AND worker=$1 AND
          stalled_at > clock_timestamp() - interval '${reclaimMinutes} minutes') OR
          (${parked} AND approved_plan_sha256=plan_sha256 AND (proposed_by=$1 OR any_device)))
        -- A picture only goes to an app that can show it to its planner. An older app would plan from the words alone.
        AND ($4 OR packet->'picture' IS NULL)
        -- HQ starts cloud jobs itself (hq-cloud.ts). No Mac takes one.
        AND packet->>'runner' IS DISTINCT FROM 'cloud'
        -- A part of a plan only goes to an app that can build one. An older app would refuse and end the job.
        AND ($5 OR packet->>'kind' IS DISTINCT FROM 'part')
        AND (NOT $6 OR state='awaiting_plan_approval')
        -- A job HQ started by itself runs only on the Mac its founder chose for that, and after everything founders asked for.
        AND (packet->'improve' IS NULL OR packet->'improve'->>'mac'=$1::text)
        AND EXISTS (SELECT 1 FROM threadflo_hq.worker_devices d WHERE d.id=$1 AND d.token_version=$3 AND d.revoked_at IS NULL)
      ORDER BY (state='stalled') DESC, (packet->'improve' IS NOT NULL), (state='awaiting_plan_approval') DESC, queued_at
      FOR UPDATE SKIP LOCKED LIMIT 1)
    UPDATE ${jobs} j SET state=CASE WHEN j.state='awaiting_plan_approval' THEN j.state ELSE 'claimed' END, worker=$1,
      fence=j.fence+1, lease_expires_at=${lease}, stalled_at=NULL, updated_at=clock_timestamp()
    FROM next WHERE j.goal=next.goal
    RETURNING j.goal, j.fence::int AS fence, j.state, j.packet, j.control, j.plan, j.plan_sha256 AS "planSha256",
      j.approved_plan_sha256 AS "approvedPlanSha256", j.lease_expires_at AS "leaseExpiresAt"`,
    [device.id, repository, device.tokenVersion, pictures === true, parts === true, approved === true]);
  return job ?? null;
}

/**
 * A finished job whose draft pull request is due: the approved plan said so, or a founder asked. It goes only to the Mac
 * that built it, which has the patches. `candidate_ready` holds it, under a new fence and lease, with its result kept.
 */
async function claimDelivery(db: Pool, device: WorkerDevice, repository: string) {
  const due = `repository=$2 AND worker=$1 AND state='awaiting_delivery' AND approved_plan_sha256=plan_sha256
    AND coalesce(packet->>'kind', '') NOT IN ('assess', 'steward') AND candidate->'delivery'->>'state' IN ('planned', 'requested', 'opening')
    AND coalesce((candidate->'delivery'->>'attempt')::int, 0) < ${deliveryAttempts}
    AND EXISTS (SELECT 1 FROM threadflo_hq.worker_devices d WHERE d.id=$1 AND d.token_version=$3 AND d.revoked_at IS NULL)`;
  const values = [device.id, repository, device.tokenVersion];
  if (!(await db.query(`SELECT 1 FROM ${jobs} WHERE ${due} LIMIT 1`, values)).rowCount) return null;
  return transaction(db, async client => {
    const { rows: [next] } = await client.query<{ goal: string; candidate: Json }>(`SELECT goal, candidate FROM ${jobs} WHERE ${due}
      ORDER BY updated_at FOR UPDATE SKIP LOCKED LIMIT 1`, values);
    if (!next) return null;
    const before = next.candidate.delivery as Json;
    const candidate = { ...next.candidate, delivery: { ...before, state: "opening", attempt: (Number(before.attempt) || 0) + 1 } };
    const { rows: [job] } = await client.query(`UPDATE ${jobs} SET state='candidate_ready', candidate=$2, fence=fence+1, lease_expires_at=${lease},
        updated_at=clock_timestamp() WHERE goal=$1
      RETURNING goal, fence::int AS fence, state, packet, control, plan, plan_sha256 AS "planSha256", approved_plan_sha256 AS "approvedPlanSha256",
        candidate, lease_expires_at AS "leaseExpiresAt"`, [next.goal, JSON.stringify(candidate)]);
    return job;
  });
}

/**
 * The next step of an open pull request: check it, merge it because a founder pressed Merge (or because HQ may merge its
 * own small one, hq-improve-gate.ts), close it because a newer one replaced it, or look whether HQ's deployment of the
 * merge finished. Like a delivery, it goes only to the Mac that built
 * the job, in `candidate_ready` under a new fence, and a lapsed lease loses nothing: the next try first looks at what the
 * last one did. An app that does not know this never asks.
 */
async function claimShip(db: Pool, device: WorkerDevice, repository: string) {
  const due = `repository=$2 AND worker=$1 AND state='awaiting_delivery' AND candidate->'delivery'->>'state'='opened' AND (
      (candidate->'ship'->>'state' IN ('check', 'checking', 'merge', 'merging', 'close', 'closing') AND coalesce((candidate->'ship'->>'attempt')::int, 0) < ${shipAttempts})
      OR (candidate->'ship'->>'state'='merged' AND candidate->'ship'->>'live'='waiting' AND updated_at < clock_timestamp() - interval '45 seconds')
      -- HQ's own, checked while GitHub's checks still ran: once more, a few minutes later.
      OR (candidate->'ship'->>'state' IN ('ready', 'blocked') AND candidate->'ship'->'own'->>'state'='wait' AND updated_at < clock_timestamp() - interval '${ownLimits.minutes} minutes'))
    AND EXISTS (SELECT 1 FROM threadflo_hq.worker_devices d WHERE d.id=$1 AND d.token_version=$3 AND d.revoked_at IS NULL)`;
  const values = [device.id, repository, device.tokenVersion];
  if (!(await db.query(`SELECT 1 FROM ${jobs} WHERE ${due} LIMIT 1`, values)).rowCount) return null;
  return transaction(db, async client => {
    // What a founder pressed comes first.
    const { rows: [next] } = await client.query<{ goal: string; candidate: Json }>(`SELECT goal, candidate FROM ${jobs} WHERE ${due}
      ORDER BY (candidate->'ship'->>'state' IN ('merge', 'merging')) DESC, updated_at FOR UPDATE SKIP LOCKED LIMIT 1`, values);
    if (!next) return null;
    const before = storedShip(next.candidate)!, again = ["ready", "blocked"].includes(String(before.state)), state = again ? "check" : String(before.state);
    const pressed = Date.parse(String(before.at));
    const ship = state === "merged" ? { ...before, looks: (Number(before.looks) || 0) + 1 }
      : { ...before, state: { check: "checking", merge: "merging", close: "closing" }[state] ?? state, attempt: again ? 1 : (Number(before.attempt) || 0) + 1,
        // An old press only finds out what happened. It merges nothing.
        ...(state.startsWith("merg") && { fresh: Date.now() - pressed < mergeMinutes * 60_000 }) };
    const { rows: [job] } = await client.query(`UPDATE ${jobs} SET state='candidate_ready', candidate=$2, fence=fence+1, lease_expires_at=${lease},
        updated_at=clock_timestamp() WHERE goal=$1
      RETURNING goal, fence::int AS fence, state, packet, control, plan, plan_sha256 AS "planSha256", approved_plan_sha256 AS "approvedPlanSha256",
        candidate, lease_expires_at AS "leaseExpiresAt"`, [next.goal, JSON.stringify({ ...next.candidate, ship })]);
    return job;
  });
}

function claimOf(input: Json) {
  if (typeof input.goal !== "string" || !agentId.test(input.goal) || !Number.isSafeInteger(input.fence) || (input.fence as number) < 1) {
    throw new WorkerError("invalid_command", 400);
  }
  return [input.goal, input.fence as number] as const;
}

export async function heartbeat(db: Pool, device: WorkerDevice, input: Json) {
  const [goal, fence] = claimOf(input);
  const { rows: [job] } = await db.query(`UPDATE ${jobs} SET lease_expires_at=${lease}
    WHERE goal=$1 AND fence=$2 AND worker=$3 AND lease_expires_at > clock_timestamp()
    RETURNING state, false AS parked, control, plan_sha256 AS "planSha256", approved_plan_sha256 AS "approvedPlanSha256",
      lease_expires_at AS "leaseExpiresAt"`, [goal, fence, device.id]);
  if (job) return job;
  // The Mac that proposed a parked plan may ask how the wait is going. It holds nothing: it claims again to go on.
  const { rows: [waiting] } = await db.query(`SELECT state, true AS parked, control, plan_sha256 AS "planSha256",
      approved_plan_sha256 AS "approvedPlanSha256", lease_expires_at AS "leaseExpiresAt"
    FROM ${jobs} WHERE goal=$1 AND fence=$2 AND proposed_by=$3 AND ${parked}`, [goal, fence, device.id]);
  if (!waiting) throw new WorkerError("stale_claim");
  return waiting;
}

type Held = { state: string; control: string | null; spec: unknown; plan_sha256: string | null; approved_plan_sha256: string | null;
  parked: boolean; candidate: Json | null; opens: Json | null; kind: string | null; loop: unknown; context: unknown; details: unknown; picture: unknown;
  /** HQ started it by itself. Its answers say so, because founders are told about it differently (hq-notify.ts). */ own: boolean };

/** The job this Mac holds under this fence, or the parked plan it proposed under this fence. */
async function held(client: PoolClient, device: WorkerDevice, input: Json) {
  const [goal, fence] = claimOf(input);
  const { rows: [job] } = await client.query<Held>(`SELECT state, control, packet->'spec' AS spec, plan_sha256, approved_plan_sha256,
      worker IS NULL AS parked, candidate, json_build_object('delivery', plan->'delivery') AS opens, packet->>'kind' AS kind, packet->'loop' AS loop,
      packet->'context' AS context, packet->'details' AS details, packet->'picture' AS picture, packet->'improve' IS NOT NULL AS own
    FROM ${jobs} WHERE goal=$1 AND fence=$2 AND ((worker=$3 AND lease_expires_at > clock_timestamp()) OR
      (proposed_by=$3 AND ${parked})) FOR UPDATE`, [goal, fence, device.id]);
  if (!job) throw new WorkerError("stale_claim");
  return { goal, fence, job };
}

const bounded = (value: unknown, limit: number) => {
  if (!isObject(value)) throw new WorkerError("invalid_command", 400);
  const text = JSON.stringify(value);
  // The database keeps at most 32,768 bytes of a plan or a result.
  if (text.length > limit || Buffer.byteLength(text) > Math.max(limit, 32000) || containsPrivateMaterial(text)) throw new WorkerError("invalid_command", 400);
  return text;
};

/**
 * What the plan says its planner was told must be exactly what HQ pinned, so nobody approves another version of it. A plan
 * without the context is allowed, because an older app does not use it, and the page says so. A picture cannot be left out:
 * the plan has to say in words what the planner saw.
 */
function checkTold(plan: Json, job: Held) {
  if (plan.context !== undefined && (!readContext(plan.context) || JSON.stringify(plan.context) !== JSON.stringify(job.context))) throw new WorkerError("invalid_command", 400);
  // The longer words too: exactly what HQ pinned, or none. The pull requests and the file rule are the Mac's own, and only have to be readable.
  if (plan.notes !== undefined) {
    const notes = readNotes(plan.notes, readContext(plan.context));
    if (!notes || (notes.details !== undefined && JSON.stringify(notes.details) !== JSON.stringify(job.details))) throw new WorkerError("invalid_command", 400);
  }
  const asked = isObject(job.picture) ? job.picture.file : undefined, seen = planPicture(plan);
  if (asked === undefined ? plan.picture !== undefined : !seen || seen.file !== asked) throw new WorkerError(asked === undefined ? "invalid_command" : "picture_unread", asked === undefined ? 400 : 409);
}

const from: Record<string, string[]> = {
  discovery: ["claimed"], awaiting_plan_approval: ["claimed", "discovery", "awaiting_plan_approval"], running: ["claimed", "awaiting_plan_approval"],
  candidate_ready: ["running"], paused: active, cancelled: active, failed: active,
};

type Reported = { state: string; recorded: number; parked?: true; planSha256?: string | null; /** HQ approved it by itself. */ approved?: true; /** A job HQ started by itself. */ own?: true };
/**
 * An event batch, a state transition, or both (events first). Reporting a plan parks the job. A parked job accepts
 * only a replacement plan, from the Mac that proposed it.
 */
export async function report(db: Pool, device: WorkerDevice, input: Json): Promise<Reported> {
  const events = input.events === undefined ? [] : input.events;
  if (!Array.isArray(events) || events.length > 50 || (input.state === undefined && !events.length)) throw new WorkerError("invalid_command", 400);
  const rows = events.map(event => {
    if (!isObject(event) || !Number.isSafeInteger(event.seq) || (event.seq as number) < 0 || (event.seq as number) > 2147483647 ||
        typeof event.kind !== "string" || !/^[a-z][a-z0-9_.-]{0,63}$/.test(event.kind)) throw new WorkerError("invalid_command", 400);
    const details = JSON.parse(bounded(event.details ?? {}, 4096));
    if (event.kind === "mac_approved" && (!["planSha256", "automatic,planSha256"].includes(Object.keys(details).sort().join()) || !sha.test(String(details.planSha256)) ||
        ("automatic" in details && details.automatic !== true))) {
      throw new WorkerError("invalid_command", 400);
    }
    return { seq: event.seq, kind: event.kind, details };
  });
  return transaction(db, async client => {
    const { goal, fence, job } = await held(client, device, input);
    const park = input.state === "awaiting_plan_approval";
    if (job.parked && !park) throw new WorkerError("stale_claim");
    // Opening a pull request can never fail, pause or restart a finished job. Its answer goes through the result route.
    if (job.candidate && job.state === "candidate_ready" && input.state !== undefined) throw new WorkerError("invalid_transition");
    let state = job.state, recorded = 0;
    for (const event of rows) {
      // This Mac confirmed this exact plan: a person there, or the Mac itself (`automatic`). It counts only for the fence it was given under.
      if (event.kind === "mac_approved") {
        if (job.parked) throw new WorkerError("stale_claim");
        if (event.details.planSha256 !== job.plan_sha256) throw new WorkerError("stale_plan");
      }
      recorded += (await client.query(`INSERT INTO threadflo_hq.worker_events(goal, fence, seq, worker, kind, details)
        VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (goal, fence, seq) DO NOTHING`,
        [goal, fence, event.seq, device.id, event.kind, event.details])).rowCount ?? 0;
    }
    if (input.state !== undefined) {
      const next = String(input.state);
      if (!Object.hasOwn(from, next) || !from[next].includes(state)) throw new WorkerError("invalid_transition");
      const stop = ["paused", "cancelled", "failed"].includes(next);
      // A pending founder control is acknowledged before anything else moves.
      const acknowledged = job.control === "pause" ? "paused" : job.control === "cancel" ? "cancelled" : null;
      if (next !== "failed" && next !== acknowledged && (acknowledged || ["paused", "cancelled"].includes(next))) {
        throw new WorkerError(acknowledged ? "control_pending" : "invalid_transition");
      }
      let plan: string | null = null, digest = job.plan_sha256;
      if (park) {
        plan = bounded(input.plan, 30000);
        // A plan may repeat only as the founder asked. One without the loop is allowed: the page says so before anyone approves it.
        const proposed = (input.plan as Json).loop, asked = readLoop(job.loop), taken = planLoop(input.plan);
        if (proposed !== undefined && (!asked || !taken || taken.rounds !== asked.rounds || taken.hours !== asked.hours || taken.until.join() !== asked.until.join())) {
          throw new WorkerError("invalid_command", 400);
        }
        checkTold(input.plan as Json, job);
        digest = contractDigest(job.spec, JSON.parse(plan));
      }
      if (next === "running") {
        if (!digest || digest !== job.approved_plan_sha256) throw new WorkerError("approval_required");
        const { rowCount } = await client.query(`SELECT 1 FROM threadflo_hq.worker_events WHERE goal=$1 AND fence=$2 AND worker=$3
          AND kind='mac_approved' AND details->>'planSha256'=$4 LIMIT 1`, [goal, fence, device.id, digest]);
        if (!rowCount) throw new WorkerError("mac_approval_required");
      }
      const reason = next === "failed" ? input.reason : null;
      if (next === "failed" && (typeof reason !== "string" || !/^[a-z][a-z0-9_]{0,63}$/.test(reason))) throw new WorkerError("invalid_command", 400);
      await client.query(`UPDATE ${jobs} SET state=$2, reason=$3, updated_at=clock_timestamp(),
          plan=coalesce($4::json, plan), plan_sha256=$5,
          approved_plan_sha256=CASE WHEN approved_plan_sha256=$5 THEN approved_plan_sha256 END,
          approved_by=CASE WHEN approved_plan_sha256=$5 THEN approved_by END,
          approved_at=CASE WHEN approved_plan_sha256=$5 THEN approved_at END,
          control=CASE WHEN $6 THEN NULL ELSE control END,
          lease_expires_at=CASE WHEN $6 OR $7 THEN NULL ELSE lease_expires_at END,
          worker=CASE WHEN $7 THEN NULL ELSE worker END,
          proposed_by=CASE WHEN $7 THEN $8::uuid ELSE proposed_by END,
          any_device=any_device AND NOT $7 WHERE goal=$1`,
        [goal, next, reason, plan, digest, stop, park, device.id]);
      state = next;
      if (park) {
        // Small, HQ's own, and a founder allows that: approved here, by HQ and in its own name. Any other plan waits for a founder.
        const approved = job.own && await approvesItself(client, goal, JSON.parse(plan!), device.id);
        if (approved) await client.query(`UPDATE ${jobs} SET approved_plan_sha256=plan_sha256, approved_by=$2, approved_at=clock_timestamp() WHERE goal=$1`, [goal, hqItself]);
        return { state, recorded, parked: true, planSha256: digest, ...(approved && { approved }) };
      }
    }
    return { state, recorded, ...(job.own && { own: true }) };
  });
}

/** What the Mac says about the draft pull request, recorded beside the result it already gave. The lease ends. */
async function recordDelivery(db: Pool, device: WorkerDevice, input: Json) {
  const outcome = typeof input.goal === "string" ? readDeliveryReport(input.delivery, input.goal) : null;
  if (!outcome || input.candidate !== undefined) throw new WorkerError("invalid_command", 400);
  bounded(outcome, 1000);
  return transaction(db, async client => {
    const { goal, job } = await held(client, device, input);
    if (job.state !== "candidate_ready" || !job.candidate || !isObject(job.candidate.delivery)) throw new WorkerError("invalid_transition");
    // An answer about the pull request itself is not an answer about opening it.
    if (job.candidate.delivery.state === "opened") throw new WorkerError("invalid_transition");
    const { by, attempt } = job.candidate.delivery;
    const delivery = { ...outcome, attempt, ...(by !== undefined && { by }), at: new Date().toISOString() };
    // An app that can check it says so, and is handed the job again for that. With an older app the draft waits as before.
    const ship = outcome.state === "opened" && input.ship === true ? { ship: { state: "check", attempt: 0 } } : {};
    await client.query(`UPDATE ${jobs} SET state='awaiting_delivery', candidate=$2, lease_expires_at=NULL, updated_at=clock_timestamp()
      WHERE goal=$1`, [goal, JSON.stringify({ ...job.candidate, delivery, ...ship })]);
    if (outcome.state === "opened") await supersede(client, goal, outcome.number);
    return { state: "awaiting_delivery", delivery: outcome.state, ...(job.own && { own: true }) };
  });
}

/** A follow-up has its own pull request now: the drafts it replaces are due to be closed, each by the Mac that opened it. */
async function supersede(client: PoolClient, goal: string, number: number) {
  const { rows } = await client.query<{ goal: string; candidate: Json }>(`SELECT o.goal, o.candidate FROM ${jobs} o JOIN ${jobs} n ON n.goal=$1
    WHERE o.goal<>n.goal AND o.packet->>'kind'='note' AND n.packet->>'kind'='note' AND o.packet->'spec'->>'note'=n.packet->'spec'->>'note'
      AND o.state='awaiting_delivery' AND o.candidate->'ship'->>'state'='replaced' FOR UPDATE OF o`, [goal]);
  for (const old of rows) {
    await client.query(`UPDATE ${jobs} SET candidate=$2, updated_at=clock_timestamp() WHERE goal=$1`,
      [old.goal, JSON.stringify({ ...old.candidate, ship: { ...storedShip(old.candidate), state: "close", attempt: 0, next: number } })]);
  }
}

/** What the Mac says about a step of the open pull request (`claimShip`). Only an answer to the step it was asked for counts. */
async function recordShip(db: Pool, device: WorkerDevice, input: Json) {
  if (!isObject(input.ship) || input.candidate !== undefined || input.delivery !== undefined) throw new WorkerError("invalid_command", 400);
  bounded(input.ship, 2000);
  return transaction(db, async client => {
    const { goal, job } = await held(client, device, input);
    const before = storedShip(job.candidate);
    if (job.state !== "candidate_ready" || !job.candidate || !before) throw new WorkerError("invalid_transition");
    // Replaced while the Mac was checking. The lease ends, and the answer changes nothing.
    if (before.state === "replaced") {
      await client.query(`UPDATE ${jobs} SET state='awaiting_delivery', lease_expires_at=NULL, updated_at=clock_timestamp() WHERE goal=$1`, [goal]);
      return { state: "awaiting_delivery" };
    }
    const outcome = readShipReport(input.ship, before.state === "merged" ? "watching" : before.state);
    if (!outcome) throw new WorkerError("invalid_command", 400);
    // The Mac checked the commit this job's pull request was opened with, and no other.
    if (outcome.state === "checked" && outcome.head !== (job.candidate.delivery as Json).commit) throw new WorkerError("invalid_command", 400);
    const at = new Date().toISOString(), { by, next, checks } = before;
    const kept = { at, attempt: 0 };
    // HQ's own: it merges a small one that passed everything, looks again when only time is missing, or leaves it to a founder.
    const mine = job.own && (by === undefined || by === hqItself), looks = (Number((before.own as Json | undefined)?.looks) || 0) + 1;
    let ship: Json, own: "merge" | "wait" | "leave" | null = null;
    if (outcome.state === "checked") {
      const { state: _state, head: checked, ...rest } = outcome, answer = job.own ? await mergesItself(client, goal, device.id, job.candidate, rest) : null;
      own = answer?.do ?? null;
      ship = { ...kept, state: "ready", head: checked, checks: rest, ...(answer && { own: { state: answer.do, looks, ...(answer.do !== "merge" && { reason: answer.reason }) } }) };
      if (own === "merge") ship = { ...ship, state: "merge", by: hqItself, auto: true };
    } else if (outcome.state === "blocked") {
      own = !mine ? null : passingTroubles.includes(outcome.reason) && looks <= ownLimits.looks ? "wait" : "leave";
      ship = { ...kept, state: "blocked", reason: outcome.reason, ...(outcome.detail && { detail: outcome.detail }), ...(own && { own: { state: own, reason: outcome.reason, looks } }) };
    }
    else if (outcome.state === "open") ship = { ...kept, state: "blocked", reason: outcome.reason };
    else if (outcome.state === "closed") ship = { ...kept, state: "closed", by_hand: outcome.by_hand, ...(next !== undefined && { next }) };
    else if (outcome.state === "merged") {
      ship = { ...kept, state: "merged", head: outcome.head, merge: outcome.merge, by_hand: outcome.by_hand, exact: outcome.exact, live: "waiting", looks: 0,
        ...(checks !== undefined && { checks }), ...(!outcome.by_hand && by !== undefined && { by }), ...(!outcome.by_hand && before.auto === true && { auto: true }) };
    } else ship = { ...before, live: outcome.live === "waiting" && Number(before.looks) >= watchLooks ? "unknown" : outcome.live };
    await client.query(`UPDATE ${jobs} SET state='awaiting_delivery', candidate=$2, lease_expires_at=NULL, updated_at=clock_timestamp()
      WHERE goal=$1`, [goal, JSON.stringify({ ...job.candidate, ship })]);
    return { state: "awaiting_delivery", ship: ship.state, ...(outcome.state === "deployment" && { live: ship.live }), ...(job.own && { own: own ?? true }), ...(ship.auto === true && { auto: true }) };
  });
}

/**
 * Records the verified candidate and releases the lease. When the approved plan ends in a draft pull request, the result
 * is safe first and the same Mac is then handed the job again to open it (`claimDelivery`).
 */
export async function recordResult(db: Pool, device: WorkerDevice, input: Json) {
  if (input.delivery !== undefined) return recordDelivery(db, device, input);
  if (input.ship !== undefined) return recordShip(db, device, input);
  const candidate = input.candidate;
  if (!isObject(candidate) || Object.keys(candidate).sort().join() !== "artifactSha256,receipt,verdict,verificationKey" ||
      !sha.test(String(candidate.artifactSha256)) || !sha.test(String(candidate.verificationKey)) ||
      !["ready", "human_review"].includes(String(candidate.verdict))) throw new WorkerError("invalid_command", 400);
  bounded(candidate.receipt, 16000);
  return transaction(db, async client => {
    const { goal, job } = await held(client, device, input);
    if (!["running", "candidate_ready"].includes(job.state) || (job.candidate && job.state === "candidate_ready")) throw new WorkerError("invalid_transition");
    if (job.control) throw new WorkerError("control_pending");
    if (!job.plan_sha256 || job.plan_sha256 !== job.approved_plan_sha256) throw new WorkerError("approval_required");
    const opens = job.kind !== "assess" && job.kind !== "steward" && plansPullRequest(job.opens);
    await client.query(`UPDATE ${jobs} SET state='awaiting_delivery', candidate=$2, lease_expires_at=NULL, updated_at=clock_timestamp()
      WHERE goal=$1`, [goal, JSON.stringify(opens ? { ...candidate, delivery: { state: "planned", attempt: 0 } } : candidate)]);
    return { state: "awaiting_delivery", ...(opens && { delivery: "planned" }), ...(job.own && { own: true }) };
  });
}

/**
 * Founder controls: approve the exact plan, pause, resume, cancel, the two releases, and the pull request of a finished
 * job: open it, check it, merge it. Chats reach a fixed list without these: nothing but a founder's own press merges what a
 * founder asked for.
 */
export async function founderControl(db: Pool, founder: string, input: Json) {
  const { action, goal } = input;
  if (typeof goal !== "string" || !agentId.test(goal)) throw new WorkerError("invalid_command", 400);
  return transaction(db, async client => {
    await sweep(client);
    const { rows: [job] } = await client.query<{ state: string; control: string | null; plan_sha256: string | null; waiting: boolean;
      opening: boolean; candidate: Json | null; kind: string | null; cloud: boolean; approved: boolean; mac: boolean }>(
      `SELECT state, control, plan_sha256, (${parked}) AS waiting, coalesce(${delivering}, false) AS opening, candidate, packet->>'kind' AS kind, coalesce(packet->>'runner'='cloud', false) AS cloud,
        coalesce(approved_plan_sha256=plan_sha256, false) AS approved, EXISTS (SELECT 1 FROM threadflo_hq.worker_devices d
          WHERE d.id=worker AND d.revoked_at IS NULL) AS mac FROM ${jobs} WHERE goal=$1 FOR UPDATE`, [goal]);
    if (!job) throw new WorkerError("unknown_goal", 404);
    const leased = active.includes(job.state) && !job.waiting;
    const set = (sql: string, ...values: unknown[]) => client.query(
      `UPDATE ${jobs} SET ${sql}, updated_at=clock_timestamp() WHERE goal=$1`, [goal, ...values]);
    // A Mac is working on the pull request of a finished job. Nothing is left to pause or cancel.
    if (job.opening) throw new WorkerError("delivery_in_progress");
    // The Mac that built it has the patches and does the work. Asking for what is already asked changes nothing.
    if (action === "merge_pull_request" || action === "check_pull_request") {
      const ship = jobShip(job);
      if (job.cloud) throw new WorkerError("cloud_on_github");
      // A part of a plan is merged on GitHub: its Mac does not check or merge it.
      if (job.state !== "awaiting_delivery" || job.kind === "part" || !job.candidate || jobDelivery(job)?.state !== "opened") throw new WorkerError("invalid_transition");
      if (ship && ["merge", "merging", "merged"].includes(ship.state)) throw new WorkerError("already_merging");
      if (!job.mac) throw new WorkerError("mac_unavailable");
      const next = { attempt: 0, by: founder, at: new Date().toISOString() };
      if (action === "check_pull_request") {
        if (!canCheck({ ...job, worker: "mac" })) throw new WorkerError("invalid_transition");
        await set("candidate=$2", JSON.stringify({ ...job.candidate, ship: { ...next, state: "check" } }));
      } else {
        // Exactly what the founder was shown: this pull request, this commit, checked on this commit of main.
        if (ship?.state !== "ready" || input.number !== ship.number || input.head !== ship.head || input.main !== ship.checks?.main) throw new WorkerError("stale_merge");
        await set("candidate=$2", JSON.stringify({ ...job.candidate, ship: { ...next, state: "merge", head: ship.head, checks: ship.checks } }));
      }
      return { state: job.state, control: null };
    }
    if (action === "approve_plan") {
      if (job.state !== "awaiting_plan_approval" || job.control) throw new WorkerError("invalid_transition");
      if (typeof input.planSha256 !== "string" || input.planSha256 !== job.plan_sha256) throw new WorkerError("stale_plan");
      await set("approved_plan_sha256=plan_sha256, approved_by=$2, approved_at=clock_timestamp()", founder);
    } else if (action === "pause") {
      if (leased && job.cloud) throw new WorkerError("cloud_no_pause");
      // A running Mac acknowledges the pause. Nothing is assumed to have stopped until it does.
      if (leased && !job.control) await set("control='pause', control_by=$2", founder);
      else if (job.state === "queued" || job.waiting) await set("state='paused'");
      else throw new WorkerError("invalid_transition");
    } else if (action === "resume") {
      // A paused job that has a plan goes back to the approval wait, parked, under its proposer-only rule: the plan was made
      // against that Mac's checkout, and it must be claimed and confirmed there again. Plan and founder approval are kept.
      // A paused job with no plan has nothing to wait for and returns to the queue.
      if (job.state === "paused") await set(`state=CASE WHEN ${planned} THEN 'awaiting_plan_approval' ELSE 'queued' END,
        worker=CASE WHEN ${planned} THEN NULL ELSE worker END`);
      else if (leased && job.control === "pause") await set("control=NULL, control_by=NULL");
      else throw new WorkerError("invalid_transition");
    } else if (action === "cancel") {
      // HQ cannot reach into a cloud session. Its key stops working at once, so nothing it still does counts.
      if (leased && job.cloud) await set("state='cancelled', lease_expires_at=NULL, control=NULL, control_by=$2", founder);
      else if (leased) await set("control='cancel', control_by=$2", founder);
      else if (job.waiting || ["queued", "paused", "stalled", "awaiting_delivery"].includes(job.state)) {
        await set("state='cancelled', stalled_at=NULL, control=NULL, control_by=$2", founder);
      } else throw new WorkerError("invalid_transition");
    } else if (action === "dismiss") {
      // A stopped job has nothing left to run. A founder who has seen why puts it away: it keeps its reason and its history.
      if (job.state !== "failed") throw new WorkerError("invalid_transition");
      await set("state='cancelled', control=NULL, control_by=$2", founder);
    } else if (action === "open_pull_request") {
      // A founder asks for the draft pull request of a finished build job. Only the Mac that built it has the patches.
      const before = jobDelivery(job);
      if (job.state !== "awaiting_delivery" || job.kind === "assess" || job.kind === "steward" || !job.approved || !job.candidate ||
          !isObject(job.candidate.receipt) || (before && before.state !== "kept")) throw new WorkerError("invalid_transition");
      if (!job.mac) throw new WorkerError("mac_unavailable");
      await set("candidate=$2", JSON.stringify({ ...job.candidate, delivery: { state: "requested", attempt: 0, by: founder, at: new Date().toISOString() } }));
    } else if (action === "release_to_any_mac") {
      // The plan was made against one Mac's checkout. Letting another Mac take it is a founder's explicit choice.
      if (!job.waiting || job.cloud) throw new WorkerError("invalid_transition");
      await set("any_device=true");
    } else if (action === "release_stalled") {
      // The founder accepts that the old Mac has stopped. The next Mac starts over: new fence, new plan, new approvals.
      if (job.state !== "stalled") throw new WorkerError("invalid_transition");
      await set(`state='queued', stalled_at=NULL, worker=NULL, control=NULL, plan=NULL, plan_sha256=NULL, approved_plan_sha256=NULL,
        approved_by=NULL, approved_at=NULL, proposed_by=NULL, any_device=false`);
    } else throw new WorkerError("invalid_command", 400);
    return (await client.query(`SELECT state, control FROM ${jobs} WHERE goal=$1`, [goal])).rows[0];
  });
}

/**
 * A job's title, from the prompt stored in its packet: the first non-empty line once any `HQ V5: objective` header is
 * skipped, without a `Goal:` prefix, at most 120 characters. Only this line leaves the server, never the packet.
 */
export function workerJobTitle(objective: unknown): string | null {
  if (typeof objective !== "string") return null;
  const line = objective.split(/\r?\n/).map(text => text.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, " ").trim())
    .find(text => text && !/^hq\s*v5:\s*objective$/i.test(text));
  const title = (line ?? "").replace(/^goal:\s*/i, "").replace(/^(?:in the )?cloud\s*[:,–-]\s*/i, "").trim();
  if (!title) return null;
  return title.length > 120 ? title.slice(0, 119).trimEnd() + "…" : title;
}

/**
 * What a founder sees: enrolled Macs, jobs without their packets, and the plan and recent progress of one job.
 * A judge job also says which item, manifesto revision and commit it is about, and a steward job which check and commit
 * (its report is the job's `candidate`, read again by `readStewardReport`). `verdicts` is the latest finished
 * verdict for each item, as a summary; `component` adds the full verdict of that one item.
 */
export async function workerOverview(db: Pool, goal: string | null, component: string | null = null) {
  if (goal !== null && !agentId.test(goal)) throw new WorkerError("invalid_command", 400);
  if (component !== null && (component.length > 100 || !/^[a-z]+:[a-z0-9._-]+$/.test(component))) throw new WorkerError("invalid_command", 400);
  await sweep(db);
  const [devices, queue, events, judged] = await Promise.all([
    db.query(`SELECT id, name, enrolled_at AS "enrolledAt", last_seen_at AS "lastSeenAt", revoked_at AS "revokedAt"
      FROM threadflo_hq.worker_devices WHERE id<>$1 ORDER BY enrolled_at`, [cloudDevice]),
    db.query(`SELECT j.goal, j.state, (j.state='awaiting_plan_approval' AND j.worker IS NULL) AS parked, j.control, j.fence::int AS fence, j.worker,
        j.lease_expires_at AS "leaseExpiresAt", j.stalled_at AS "stalledAt", CASE WHEN j.goal=$1 THEN j.plan END AS plan,
        CASE WHEN j.state='awaiting_plan_approval' THEN j.plan END AS waits,
        j.plan_sha256 AS "planSha256", j.approved_plan_sha256 AS "approvedPlanSha256", j.approved_by AS "approvedBy",
        j.approved_at AS "approvedAt", j.proposed_by AS "proposedBy", p.name AS "proposedByName", j.any_device AS "anyDevice",
        m.worker IS NOT NULL AS "macApproved", m.worker AS "macApprovedBy", m.at AS "macApprovedAt", coalesce(m.automatic, false) AS "macAutomatic",
        j.candidate, j.reason, j.queued_by AS "queuedBy", j.queued_at AS "queuedAt", j.updated_at AS "updatedAt",
        j.packet->'spec'->>'objective' AS objective, j.packet->>'kind' AS kind, j.packet->'loop' AS loop,
        CASE WHEN json_typeof(j.packet->'context')='object' THEN 'given' WHEN json_typeof(j.packet->'context')='null' THEN 'left_out' END AS context,
        j.packet->'picture' IS NOT NULL AS picture, coalesce(j.packet->>'runner'='cloud', false) AS cloud,
        CASE WHEN j.packet->>'kind'='assess' THEN json_build_object('component', j.packet->'spec'->>'component',
          'manifestoPath', j.packet->'spec'->>'manifestoPath', 'manifestoRevision', j.packet->'spec'->>'manifestoRevision',
          'baseline', j.packet->'spec'->>'baseline') END AS assess,
        CASE WHEN j.packet->>'kind'='steward' THEN json_build_object('agent', j.packet->'spec'->>'agent',
          'baseline', j.packet->'spec'->>'baseline') END AS steward,
        CASE WHEN j.packet->>'kind'='part' THEN json_build_object('plan', j.packet->'spec'->>'plan') END AS part,
        j.packet->'improve' AS improve, j.packet->'knowledge'->'pinned'->'components'->>0 AS item
      FROM ${jobs} j LEFT JOIN threadflo_hq.worker_devices p ON p.id=j.proposed_by
      LEFT JOIN LATERAL (SELECT e.worker, e.at, e.details->>'automatic'='true' AS automatic FROM threadflo_hq.worker_events e WHERE e.goal=j.goal AND e.fence=j.fence
        AND e.worker=j.worker AND e.kind='mac_approved' AND e.details->>'planSha256'=j.plan_sha256 ORDER BY e.id LIMIT 1) m ON true
      ORDER BY j.queued_at DESC LIMIT 200`, [goal]),
    goal ? db.query(`SELECT id::int AS id, fence::int AS fence, seq, worker, kind, details, at FROM threadflo_hq.worker_events
      WHERE goal=$1 AND (kind='round' OR id IN (SELECT id FROM threadflo_hq.worker_events WHERE goal=$1 ORDER BY id DESC LIMIT 200)) ORDER BY id DESC LIMIT 230`, [goal]) : { rows: [] },
    // A cancelled job's verdict is discarded. The receipt must be about the item and revision its own packet pinned.
    db.query(`SELECT DISTINCT ON (packet->'spec'->>'component') goal, candidate, updated_at AS at, packet->'spec' AS spec
      FROM ${jobs} WHERE packet->>'kind'='assess' AND state='awaiting_delivery' AND candidate IS NOT NULL
      ORDER BY packet->'spec'->>'component', updated_at DESC`),
  ]);
  // The prompt is read only to make the title. It is not returned.
  const titled = queue.rows.map(({ objective, kind, waits, improve, item, ...job }) => ({ ...job, ...(improveMark(improve) && { own: { by: improveMark(improve)!.by, item } }), small: Boolean(waits) && jobSize(waits).size === "small", kind: kind === "assess" || kind === "steward" || kind === "note" || kind === "part" ? kind : "handoff", title: workerJobTitle(objective) }));
  const verdicts: (VerdictSummary & Partial<Pick<AgentVerdict, "criteria" | "gaps" | "nextCheck">>)[] = [];
  for (const row of judged.rows) {
    const verdict = readVerdict(row.candidate);
    if (!verdict || verdict.component !== row.spec?.component || verdict.manifestoRevision !== row.spec.manifestoRevision ||
        verdict.base !== row.spec.baseline) continue;
    const { criteria, gaps, nextCheck, ...summary } = verdict;
    verdicts.push({ ...summary, goal: row.goal, at: new Date(row.at).toISOString(), ...(verdict.component === component && { criteria, gaps, nextCheck }) });
  }
  return { devices: devices.rows, jobs: titled, events: events.rows.reverse(), verdicts };
}

/**
 * What Today's "Running now" and "Needs attention" read besides the job list: the latest progress line of each job a
 * Mac holds or lost (from the Mac's own screened `progress` events), the agents each planned task is built by, and the
 * subscriptions that ran out of tokens in the last day (`provider_exhausted` events). No packet, prompt or plan leaves.
 */
export async function todayActivity(db: Pick<Pool, "query">) {
  const [progress, builders, exhausted] = await Promise.all([
    db.query<{ goal: string; text: string; at: Date }>(`SELECT DISTINCT ON (e.goal) e.goal::text AS goal, e.details->>'text' AS text, e.at
      FROM threadflo_hq.worker_events e JOIN ${jobs} j ON j.goal=e.goal AND j.fence=e.fence
      WHERE e.kind='progress' AND j.state IN ('claimed', 'discovery', 'running', 'candidate_ready', 'stalled') AND e.details ? 'text'
      ORDER BY e.goal, e.id DESC`),
    db.query<{ goal: string; builders: string[] }>(`SELECT j.goal::text AS goal,
        (SELECT coalesce(array_agg(coalesce(t->>'builder', '') ORDER BY n), '{}') FROM json_array_elements(j.plan->'tasks') WITH ORDINALITY AS x(t, n)) AS builders
      FROM ${jobs} j WHERE j.state IN ('awaiting_plan_approval', 'running', 'candidate_ready', 'stalled') AND json_typeof(j.plan->'tasks')='array'`),
    db.query<{ goal: string; worker: string; provider: string | null; until: string | null; at: Date }>(`SELECT e.goal::text AS goal, e.worker::text AS worker,
        e.details->>'provider' AS provider, e.details->>'until' AS until, e.at
      FROM threadflo_hq.worker_events e WHERE e.kind='provider_exhausted' AND e.at > clock_timestamp() - interval '1 day' ORDER BY e.id DESC LIMIT 20`),
  ]);
  const plain = (value: unknown, limit: number) => typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, limit) : null;
  return {
    progress: progress.rows.flatMap(row => { const text = plain(row.text, 160); return text && !containsPrivateMaterial(text)
      ? [{ goal: row.goal, text, at: new Date(row.at).toISOString() }] : []; }),
    builders: builders.rows.map(row => ({ goal: row.goal, builders: row.builders.map(name => plain(name, 24) ?? "") })),
    exhausted: exhausted.rows.map(row => ({ goal: row.goal, worker: row.worker, provider: plain(row.provider, 24),
      until: row.until && !Number.isNaN(Date.parse(row.until)) ? new Date(row.until).toISOString() : null, at: new Date(row.at).toISOString() })),
  };
}

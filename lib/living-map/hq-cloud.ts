import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { containsPrivateMaterial } from "@/scripts/engineering-control-plane/phase2/profiles.mjs";
import { cloudBranch, cloudDevice, cloudEnds, cloudFormat, cloudMinutes, cloudName, cloudSession } from "./hq-cloud-view";
import type { CloudConfig } from "./hq-cloud-config";
import { deliveryBase, deliveryRepository, isObject } from "./hq-delivery";
import { sensitiveReason } from "./hq-job-size";
import { report, transaction, WorkerError } from "./hq-worker";

/**
 * Cloud jobs (docs/architecture/hq-cloud.md). HQ itself does what a Mac's app does for its own jobs: it takes a due job, asks
 * Claude to start a cloud session for it, and records what the session sends back.
 *
 *  - Two sessions for each job: one reads the code and proposes a plan, and only after a founder approved exactly that plan
 *    a second one builds it.
 *  - A session proves itself with a key made for that one start. HQ keeps only its hash, and it works only while the job is
 *    held under the same fence: a cancelled, restarted or finished job's key is worth nothing.
 *  - What a session says about its pull request is not believed. HQ asks GitHub which files it changes, and records a result
 *    only when every one is in the approved plan.
 *  - Nothing here merges, and HQ's GitHub key can only read.
 */
const jobs = "threadflo_hq.worker_jobs", events = "threadflo_hq.worker_events";
type Json = Record<string, unknown>;
type Fetch = typeof fetch;
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const device = { id: cloudDevice, name: cloudName, tokenVersion: 1 };
export const cloudLimits = { files: 25, tasks: 6, refusals: 8, progress: 60, body: 40_000 } as const;

/** Adds one event under the job's fence. The caller holds the job's row, so numbers never collide. */
const record = (client: PoolClient, goal: string, fence: number, kind: string, details: Json) => client.query(
  `INSERT INTO ${events}(goal, fence, seq, worker, kind, details) SELECT $1, $2, coalesce(max(seq), -1) + 1, $3, $4, $5 FROM ${events} WHERE goal=$1 AND fence=$2`,
  [goal, fence, cloudDevice, kind, details]);

// ------------------------------------------------------------------ Starting

const approved = "state='awaiting_plan_approval' AND worker IS NULL AND control IS NULL AND approved_plan_sha256=plan_sha256";
type Due = { goal: string; state: string; packet: Json; plan: Json | null; plan_sha256: string | null; queued_by: string };
export type CloudStart = { goal: string; stage: "plan" | "build"; fence: number };

/** Takes one due job, so that two requests never start it twice. Claude's start has no way to say "only once". */
async function take(db: Pool): Promise<(CloudStart & { key: string; packet: Json; plan: Json | null }) | null> {
  return transaction(db, async client => {
    const { rows: [job] } = await client.query<Due>(`SELECT goal::text AS goal, state, packet, plan, plan_sha256, queued_by::text AS queued_by FROM ${jobs}
      WHERE packet->>'runner'='cloud' AND (state='queued' OR (${approved})) ORDER BY queued_at FOR UPDATE SKIP LOCKED LIMIT 1`);
    if (!job) return null;
    await client.query(`INSERT INTO threadflo_hq.worker_devices(id, name, secret_hash, enrolled_by) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
      [cloudDevice, cloudName, sha256(randomBytes(32).toString("hex")), job.queued_by]);
    const stage = job.state === "queued" ? "plan" as const : "build" as const, key = "hqk_" + randomBytes(32).toString("base64url");
    const { rows: [{ fence }] } = await client.query<{ fence: number }>(`UPDATE ${jobs} SET state=$2, worker=$3, fence=fence+1,
      lease_expires_at=clock_timestamp() + make_interval(mins => $4), updated_at=clock_timestamp() WHERE goal=$1 RETURNING fence::int AS fence`,
      [job.goal, stage === "plan" ? "claimed" : "running", cloudDevice, cloudMinutes[stage]]);
    await record(client, job.goal, fence, "cloud_started", { stage, keyHash: sha256(key), ...(stage === "build" && { planSha256: job.plan_sha256 }) });
    return { goal: job.goal, stage, fence, key, packet: job.packet, plan: job.plan };
  });
}

/** What the session is given. The rules are not in it: the session reads those from main (docs/hq-cloud/instructions.md). */
export function cloudBrief(job: CloudStart & { key: string; packet: Json; plan: Json | null }) {
  const spec = isObject(job.packet.spec) ? job.packet.spec : {}, pinned = isObject(job.packet.knowledge) && isObject(job.packet.knowledge.pinned) ? job.packet.knowledge.pinned.components : null;
  return JSON.stringify({ format: "threadflo-hq-cloud/brief/1", stage: job.stage, goal: job.goal, fence: job.fence, key: job.key, branch: cloudBranch(job.goal),
    item: Array.isArray(pinned) ? pinned[0] ?? null : null, task: spec.objective ?? "", ...(isObject(job.packet.context) && { background: job.packet.context }),
    ...(job.stage === "build" && { plan: { goal: job.plan?.goal, tasks: Array.isArray(job.plan?.tasks) ? job.plan.tasks.filter(isObject).map(({ files, checks, instructions }) => ({ files, checks, instructions })) : [] } }) });
}

async function fire(config: CloudConfig, text: string, call: Fetch): Promise<{ url: string | null } | { reason: string }> {
  let response: Response;
  try {
    response = await call(config.url, { method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(25_000), body: JSON.stringify({ text }),
      headers: { Authorization: "Bearer " + config.token, "anthropic-version": "2023-06-01", "anthropic-beta": "experimental-cc-routine-2026-04-01", "Content-Type": "application/json" } });
  } catch { return { reason: "cloud_unreachable" }; }
  if (!response.ok) return { reason: response.status === 429 ? "cloud_limit" : [401, 403, 404].includes(response.status) ? "cloud_refused" : response.status === 400 ? "cloud_paused" : "cloud_unreachable" };
  // It started. An address HQ does not recognise is left out, never shown.
  const body = await response.json().catch(() => null) as Json | null;
  return { url: cloudSession(body?.claude_code_session_url) };
}

export type CloudTold = { started?: (start: CloudStart) => unknown; failed?: (start: CloudStart, reason: string) => unknown };
/** Starts every due cloud job, a few at most. A start that failed or may have failed ends the job: it is never sent again by itself. */
export async function dispatchCloud(db: Pool, config: CloudConfig, told: CloudTold = {}, call: Fetch = fetch) {
  const done: CloudStart[] = [];
  for (let n = 0; n < 3; n++) {
    const job = await take(db);
    if (!job) break;
    const { goal, stage, fence } = job, start = { goal, stage, fence }, answer = await fire(config, cloudBrief(job), call);
    const held = await transaction(db, async client => {
      const { rows: [now] } = await client.query(`SELECT 1 FROM ${jobs} WHERE goal=$1 AND fence=$2 AND worker=$3 AND lease_expires_at IS NOT NULL FOR UPDATE`, [goal, fence, cloudDevice]);
      if ("url" in answer) { if (answer.url) await record(client, goal, fence, "cloud_session", { stage, url: answer.url }); }
      else if (now) await client.query(`UPDATE ${jobs} SET state='failed', reason=$2, lease_expires_at=NULL, control=NULL, updated_at=clock_timestamp() WHERE goal=$1`, [goal, answer.reason]);
      return Boolean(now);
    });
    if ("url" in answer) { done.push(start); await told.started?.(start); } else if (held) await told.failed?.(start, answer.reason);
  }
  return done;
}

// ------------------------------------------------------------------ What a session sends back

/** A refusal the session can act on. `say` is for the session: plain words, and nothing it did not already know. */
export class CloudRefusal extends Error { constructor(public say: string, public code = "refused", public status = 409) { super(code); } }

const path = /^[A-Za-z0-9_@()[\]-][A-Za-z0-9_@()[\].-]*(?:\/[A-Za-z0-9_@()[\]-][A-Za-z0-9_@()[\].-]*)*$/;
/** New checks belong with the change, although a job on a Mac may not touch this folder. */
const testFile = /^scripts\/[a-z0-9-]+-tests?\.(?:ts|mts|mjs|cjs)$/;
/** Why a cloud job may never change this file, or null. The same list that keeps a Mac's jobs away from GitHub. */
export function cloudRefuses(file: string): string | null {
  if (file.length > 200 || !path.test(file) || file.includes("..")) return "is not a plain path in the repository";
  if (/(?:^|\/)(?:AGENTS|CLAUDE|GEMINI)\.md$/i.test(file) || /^docs\/hq-cloud\//.test(file)) return "holds instructions for agents";
  return sensitiveReason([testFile.test(file) ? "tests/" + file.slice(8) : file]);
}

const line = (value: unknown, limit: number, name: string) => {
  // eslint-disable-next-line no-control-regex
  const text = typeof value === "string" ? value.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, " ").trim() : "";
  if (!text) throw new CloudRefusal(name + " is missing.");
  if (text.length > limit) throw new CloudRefusal(`${name} has ${text.length} characters. At most ${limit}.`);
  if (containsPrivateMaterial(text)) throw new CloudRefusal(name + " holds a path of this computer or something that looks like a key. Take it out.");
  return text;
};
const exact = (value: Json, keys: string[], name: string) => {
  const extra = Object.keys(value).filter(key => !keys.includes(key));
  if (extra.length) throw new CloudRefusal(`${name} has fields HQ does not know: ${extra.slice(0, 5).join(", ").slice(0, 100)}.`);
};

/** The plan both the founder's approval and HQ's own check of the pull request are about. Built here: the session only fills it in. */
export function cloudPlan(goal: string, packet: Json, input: unknown) {
  if (!isObject(input)) throw new CloudRefusal("plan is missing.");
  exact(input, ["goal", "tasks"], "plan");
  const spec = isObject(packet.spec) ? packet.spec : {}, pinned = isObject(packet.knowledge) && isObject(packet.knowledge.pinned) && Array.isArray(packet.knowledge.pinned.components) ? String(packet.knowledge.pinned.components[0]) : "";
  if (!Array.isArray(input.tasks) || !input.tasks.length || input.tasks.length > cloudLimits.tasks) throw new CloudRefusal(`tasks must hold 1 to ${cloudLimits.tasks} entries.`);
  const all = new Set<string>();
  const tasks = input.tasks.map((task, at) => {
    const name = "task " + (at + 1);
    if (!isObject(task)) throw new CloudRefusal(name + " is not an object.");
    exact(task, ["does", "files", "checks"], name);
    if (!Array.isArray(task.files) || !task.files.length || !task.files.every((file): file is string => typeof file === "string")) throw new CloudRefusal(name + " names no files.");
    const files = [...new Set(task.files)];
    for (const file of files) {
      const why = cloudRefuses(file);
      if (why) throw new CloudRefusal(`A cloud job may not change ${file.slice(0, 200)}: it ${why}. Plan without it, or stop and say why the task needs it.`, "file_refused");
      all.add(file);
    }
    return { component: pinned, order: "ordered", files, checks: line(task.checks, 300, name + " checks"), difficulty: "hard", builder: cloudName, reviewer: "a founder on GitHub", instructions: line(task.does, 900, name + " does") };
  });
  if (all.size > cloudLimits.files) throw new CloudRefusal(`The plan names ${all.size} files. At most ${cloudLimits.files}: plan a smaller first step.`);
  const branch = cloudBranch(goal), base = String(spec.baseline ?? "");
  return { format: cloudFormat, origin: "planned", prose: String(spec.objective ?? ""), planner: cloudName, base, key: sha256(JSON.stringify(tasks)), goal: line(input.goal, 300, "goal"), objective: String(spec.objective ?? ""), tasks,
    limits: { sessions: "1", tasks: String(tasks.length), starts: "1", maxStarts: "1", corrections: "0", minutes: String(cloudMinutes.build), planningStarts: "1" },
    boundary: "Claude works in a cloud session on a copy of the code, with the connected Claude account and its usage. It can run the app and its tests there. It has no HQ sign-in and no shop data. HQ cannot stop it from changing other files, so HQ checks the pull request on GitHub and takes no result that does.",
    ...(isObject(packet.context) && { context: packet.context }),
    delivery: { mode: "draft_pull_request", repository: deliveryRepository, base: deliveryBase, branch, text: cloudEnds(branch) } };
}

type Pull = { commit: string; files: { name: string; from: string | null }[]; added: number; removed: number };
/** The pull request as GitHub has it. HQ builds every address itself. */
async function readPull(config: CloudConfig, number: number, call: Fetch): Promise<{ pull: Json; files: Pull["files"] }> {
  const get = async (rest: string) => {
    let response: Response;
    try {
      response = await call(`https://api.github.com/repos/${deliveryRepository}/pulls/${number}${rest}`, { redirect: "error", cache: "no-store", signal: AbortSignal.timeout(12_000),
        headers: { Authorization: "Bearer " + config.github, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "Threadflo-HQ" } });
    } catch { throw new CloudRefusal("HQ could not reach GitHub. Wait a minute and send the same again.", "github_unreachable", 503); }
    if (response.status === 404) throw new CloudRefusal(`HQ cannot see pull request ${number} in ${deliveryRepository}.`);
    if (!response.ok) throw new CloudRefusal("GitHub did not answer HQ. Wait a minute and send the same again.", "github_unreachable", 503);
    return response.json() as Promise<unknown>;
  };
  const pull = await get("");
  if (!isObject(pull)) throw new CloudRefusal("GitHub did not answer HQ. Wait a minute and send the same again.", "github_unreachable", 503);
  // More than one page is already more files than any plan may name.
  if (Number(pull.changed_files) > 100) throw new CloudRefusal(`The pull request changes ${pull.changed_files} files, far more than the plan.`);
  const files = await get("/files?per_page=100");
  if (!Array.isArray(files) || files.length !== pull.changed_files) throw new CloudRefusal("GitHub did not give HQ the whole list of files. Wait a minute and send the same again.", "github_unreachable", 503);
  return { pull, files: files.map(file => ({ name: String((file as Json).filename), from: typeof (file as Json).previous_filename === "string" ? String((file as Json).previous_filename) : null })) };
}

/** Every reason the pull request is not what was approved. Empty: it is. Exported for the tests. */
export function pullProblems(goal: string, plan: Json, commit: string, pull: Json, files: Pull["files"]): string[] {
  const head = isObject(pull.head) ? pull.head : {}, base = isObject(pull.base) ? pull.base : {}, from = isObject(head.repo) ? head.repo.full_name : null, branch = cloudBranch(goal);
  const planned = new Set((Array.isArray(plan.tasks) ? plan.tasks : []).flatMap(task => isObject(task) && Array.isArray(task.files) ? task.files as string[] : []));
  const other = [...new Set(files.flatMap(file => [file.name, file.from]).filter((name): name is string => name !== null && !planned.has(name)))];
  return [
    ...(pull.state !== "open" ? ["The pull request is not open."] : []), ...(pull.draft !== true ? ["The pull request must be a draft. Convert it to a draft."] : []),
    ...(from !== deliveryRepository || head.ref !== branch ? [`The pull request must come from the branch ${branch} of ${deliveryRepository}.`] : []),
    ...(base.ref !== deliveryBase ? [`The pull request must go to ${deliveryBase}.`] : []),
    ...(head.sha !== commit ? ["The newest commit of the pull request is not the commit you sent."] : []),
    ...(!files.length ? ["The pull request changes nothing."] : []),
    ...(other.length ? [`It changes files that are not in the approved plan: ${other.slice(0, 10).join(", ").slice(0, 600)}. Undo those changes, or stop and say why they are needed.`] : []),
    // Refused at planning too. Read again, because the rules may have changed since.
    ...files.flatMap(file => { const why = cloudRefuses(file.name); return why && planned.has(file.name) ? [`${file.name.slice(0, 200)} ${why}.`] : []; }).slice(0, 5),
  ];
}

type Held = { state: string; packet: Json; plan: Json | null; plan_sha256: string | null; approved_plan_sha256: string | null };
/** The job this key was made for, only while it is held under that key's fence. */
async function hold(db: Pool, input: Json): Promise<{ goal: string; fence: number; job: Held }> {
  const { goal, fence, key } = input;
  if (typeof goal !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(goal) || !Number.isSafeInteger(fence) || typeof key !== "string" || !/^hqk_[A-Za-z0-9_-]{43}$/.test(key)) throw new CloudRefusal("HQ does not know this job or key.", "unauthorized", 401);
  const { rows: [row] } = await db.query<Held & { hash: string; held: boolean }>(`SELECT j.state, j.packet, j.plan, j.plan_sha256, j.approved_plan_sha256, e.details->>'keyHash' AS hash,
      coalesce(j.fence=$2 AND j.worker=$3 AND j.lease_expires_at > clock_timestamp() AND j.control IS NULL, false) AS held
    FROM ${jobs} j JOIN ${events} e ON e.goal=j.goal AND e.fence=$2 AND e.worker=$3 AND e.kind='cloud_started' WHERE j.goal=$1`, [goal, fence, cloudDevice]);
  if (!row || !timingSafeEqual(Buffer.from(row.hash, "hex"), Buffer.from(sha256(key), "hex"))) throw new CloudRefusal("HQ does not know this job or key.", "unauthorized", 401);
  if (!row.held) throw new CloudRefusal("This job is over for this session: it was cancelled, ran out of time, or already has your answer. Stop now. Push nothing more and open no pull request.", "over");
  return { goal, fence: fence as number, job: row };
}
/** Runs only if the job is still held under this fence: a founder may have cancelled it while GitHub answered. */
const whileHeld = <T,>(db: Pool, goal: string, fence: number, run: (client: PoolClient) => Promise<T>) => transaction(db, async client => {
  const { rowCount } = await client.query(`SELECT 1 FROM ${jobs} WHERE goal=$1 AND fence=$2 AND worker=$3 AND lease_expires_at > clock_timestamp() AND control IS NULL FOR UPDATE`, [goal, fence, cloudDevice]);
  if (!rowCount) throw new CloudRefusal("This job is over for this session. Stop now.", "over");
  return run(client);
});

export type CloudAnswer = { say: string; notice?: { route: "report" | "result"; input: Json; output: Json } };
/** One message from a cloud session. */
export async function cloudReport(db: Pool, input: Json, config: CloudConfig | null, call: Fetch = fetch): Promise<CloudAnswer> {
  const { goal, fence, job } = await hold(db, input), building = job.state === "running";
  if (input.kind === "progress") {
    exact(input, ["goal", "fence", "key", "kind", "text"], "The message");
    const text = line(input.text, 160, "text").replace(/\n/g, " ");
    await whileHeld(db, goal, fence, async client => {
      const { rows: [{ n }] } = await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${events} WHERE goal=$1 AND fence=$2 AND kind='progress'`, [goal, fence]);
      if (n < cloudLimits.progress) await record(client, goal, fence, "progress", { text });
    });
    return { say: "Noted." };
  }
  if (input.kind === "stopped") {
    exact(input, ["goal", "fence", "key", "kind", "text"], "The message");
    const text = line(input.text, 300, "text").replace(/\n/g, " ");
    await whileHeld(db, goal, fence, async client => {
      await record(client, goal, fence, "progress", { text });
      await client.query(`UPDATE ${jobs} SET state='failed', reason='cloud_stopped', lease_expires_at=NULL, updated_at=clock_timestamp() WHERE goal=$1`, [goal]);
    });
    return { say: "HQ told the founders. Stop here.", notice: { route: "report", input: { goal, fence, state: "failed", reason: "cloud_stopped" }, output: { state: "failed" } } };
  }
  if (input.kind === "plan") {
    if (building) throw new CloudRefusal("The plan is approved. Build it; it cannot change now.");
    exact(input, ["goal", "fence", "key", "kind", "plan"], "The message");
    const plan = cloudPlan(goal, job.packet, input.plan), message = { goal, fence, state: "awaiting_plan_approval", plan };
    let output: Json;
    try { output = await report(db, device, message); } catch (error) {
      if (error instanceof WorkerError && error.code === "invalid_command") throw new CloudRefusal("HQ could not keep this plan. It is too long, or holds a path of this computer.");
      if (error instanceof WorkerError) throw new CloudRefusal("This job is over for this session. Stop now.", "over");
      throw error;
    }
    return { say: "The plan is with the founders. Stop here: if they approve it, HQ starts a new session to build it.", notice: { route: "report", input: message, output } };
  }
  if (input.kind !== "done") throw new CloudRefusal("kind must be plan, progress, done or stopped.");
  if (!building || !job.plan || !job.plan_sha256 || job.plan_sha256 !== job.approved_plan_sha256) throw new CloudRefusal("Nothing is approved to be built. Send a plan.");
  exact(input, ["goal", "fence", "key", "kind", "pull", "commit", "summary", "passed", "notChecked"], "The message");
  if (!Number.isSafeInteger(input.pull) || (input.pull as number) < 1 || (input.pull as number) > 999_999_999) throw new CloudRefusal("pull must be the pull request's number.");
  if (typeof input.commit !== "string" || !/^[0-9a-f]{40}$/.test(input.commit)) throw new CloudRefusal("commit must be the full commit id.");
  const summary = line(input.summary, 900, "summary"), missing = line(input.notChecked, 600, "notChecked");
  if (!Array.isArray(input.passed) || input.passed.length > 20) throw new CloudRefusal("passed must be a list of at most 20 checks that ran and passed. It may be empty.");
  const passed = input.passed.map((name, at) => line(name, 120, "passed " + (at + 1)).replace(/\n/g, " "));
  if (!config) throw new CloudRefusal("HQ cannot read GitHub right now. Wait a minute and send the same again.", "github_unreachable", 503);
  const number = input.pull as number, commit = input.commit, { pull, files } = await readPull(config, number, call), problems = pullProblems(goal, job.plan, commit, pull, files);
  if (problems.length) {
    const ended = await whileHeld(db, goal, fence, async client => {
      await record(client, goal, fence, "cloud_refused", { text: problems.join(" ").slice(0, 900) });
      const { rows: [{ n }] } = await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${events} WHERE goal=$1 AND fence=$2 AND kind='cloud_refused'`, [goal, fence]);
      if (n < cloudLimits.refusals) return false;
      await client.query(`UPDATE ${jobs} SET state='failed', reason='cloud_not_as_planned', lease_expires_at=NULL, updated_at=clock_timestamp() WHERE goal=$1`, [goal]);
      return true;
    });
    if (ended) return { say: "HQ refused this pull request too often and ended the job. Stop here.", notice: { route: "report", input: { goal, fence, state: "failed", reason: "cloud_not_as_planned" }, output: { state: "failed" } } };
    throw new CloudRefusal(problems.join(" "), "not_as_planned");
  }
  const names = files.map(file => file.name), plan = job.plan, count = (value: unknown) => Number.isSafeInteger(value) ? value as number : 0;
  const receipt = { format: "threadflo-hq-cloud/receipt/1", base: plan.base, planSha256: job.plan_sha256, pull: String(number), commit, files: names, added: count(pull.additions), removed: count(pull.deletions),
    says: { summary, passed, notChecked: missing },
    tests: { summary: `Claude says ${passed.length ? passed.length + (passed.length === 1 ? " check" : " checks") + " passed" : "it ran no checks"}. HQ checked on GitHub that only planned files changed. No second agent reviewed it.` } };
  if (containsPrivateMaterial(JSON.stringify(receipt)) || JSON.stringify(receipt).length > 12_000) throw new CloudRefusal("The answer is too long or holds a path of this computer. Shorten it.");
  const candidate = { artifactSha256: sha256(commit + "\n" + names.join("\n")), verificationKey: sha256(job.plan_sha256 + commit), verdict: "human_review", receipt,
    delivery: { state: "opened", number, branch: cloudBranch(goal), commit, attempt: 1, at: new Date().toISOString() } };
  await whileHeld(db, goal, fence, async client => {
    await client.query(`UPDATE ${jobs} SET state='awaiting_delivery', candidate=$2, lease_expires_at=NULL, updated_at=clock_timestamp() WHERE goal=$1`, [goal, JSON.stringify(candidate)]);
  });
  return { say: "HQ checked the pull request and told the founders. The job is done. Do not merge it.", notice: { route: "result", input: { goal, fence }, output: { state: "awaiting_delivery", delivery: "opened" } } };
}

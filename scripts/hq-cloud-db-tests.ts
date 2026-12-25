import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { Pool } from "pg";
import type { CloudConfig } from "../lib/living-map/hq-cloud-config";
import { cloudLimits, cloudReport, CloudRefusal, dispatchCloud } from "../lib/living-map/hq-cloud";
import { cloudBranch, cloudDevice } from "../lib/living-map/hq-cloud-view";
import { deliverNotice, noticeFrom } from "../lib/living-map/hq-notify";
import { notePacket } from "../lib/living-map/hq-slack-notes";
import { authenticateWorker, claimJob, createEnrolment, enrolDevice, founderControl, queueJob, replaceJob, transaction, workerOverview } from "../lib/living-map/hq-worker";

process.env.THREADFLO_HQ_WORKER_TOKEN_SECRET ??= randomBytes(32).toString("hex");
type Json = Record<string, any>;

test("a cloud job: planned, approved, built and checked on GitHub, with no Mac and every wrong answer refused", async t => {
  const host = process.env.THREADFLO_HQ_TEST_SOCKET;
  assert.match(host ?? "", /^\/(?:private\/)?tmp\/threadflo-hq-pg\.[a-zA-Z0-9]+$/);
  const options = { host, database: "postgres", port: 56771 };
  const admin = new Pool(options), app = new Pool({ ...options, user: "threadflo_hq_runtime", max: 6 });
  t.after(async () => { await app.end(); await admin.end(); });
  const sql = async (name: string) => admin.query(await readFile(new URL("../supabase/hq/" + name, import.meta.url), "utf8"));
  const exists = async (table: string) => Boolean((await admin.query("SELECT to_regclass($1) AS found", ["threadflo_hq." + table])).rows[0].found);
  if (!(await admin.query("SELECT to_regnamespace('threadflo_hq') AS found")).rows[0].found) {
    await admin.query("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE ROLE threadflo_hq_runtime LOGIN");
    await sql("001_private_ledger.sql");
    await admin.query("GRANT threadflo_hq_writer TO threadflo_hq_runtime");
  }
  for (const [table, file] of [["worker_jobs", "003_worker.sql"], ["worker_notices", "004_notifications.sql"]]) if (!(await exists(table))) await sql(file);

  const founder = randomUUID(), repository = "https://example.com/cloud.git", baseline = "d".repeat(40), commit = "b".repeat(40);
  const config: CloudConfig = { url: "https://api.anthropic.com/v1/claude_code/routines/trig_01ABCDEFGHJKLMNOP/fire", token: "sk-ant-" + "t".repeat(30), github: "github_pat_" + "g".repeat(40) };
  const fired: Json[] = [], asked: string[] = [], told: string[] = [];
  let start: { status: number; body?: unknown; dies?: boolean } = { status: 200 }, during: (() => Promise<unknown>) | null = null;
  let github: { pull: Json; files: Json[]; status?: number } = { pull: {}, files: [] };
  const call = (async (url: string, init: Json) => {
    if (url === config.url) {
      assert.equal(init.headers.Authorization, "Bearer " + config.token);
      fired.push(JSON.parse(JSON.parse(init.body).text));
      const then = during; during = null; await then?.();
      if (start.dies) throw new Error("socket");
      return new Response(JSON.stringify(start.body ?? { type: "routine_fire", claude_code_session_url: "https://claude.ai/code/session_01ABCDEFGHJKLMNOP" }), { status: start.status });
    }
    assert.ok(url.startsWith("https://api.github.com/repos/Mady356/threadflo/pulls/7"), url);
    assert.equal(init.headers.Authorization, "Bearer " + config.github);
    asked.push(url);
    const then = during; during = null; await then?.();
    return new Response(JSON.stringify(url.includes("/files") ? github.files : github.pull), { status: github.status ?? 200 });
  }) as unknown as typeof fetch;
  const go = () => dispatchCloud(app, config, { started: s => told.push("started " + s.stage), failed: (_s, reason) => told.push(reason) }, call);
  const queue = async (over: Json = { cloud: true }) => { const goal = randomUUID(); await queueJob(app, founder, goal, notePacket(goal, randomUUID(), "cloud: Show the count", "module:map", { repository, baseline }, null, over)); return goal; };
  const row = async (goal: string) => (await admin.query("SELECT *, plan->'tasks' AS tasks FROM threadflo_hq.worker_jobs WHERE goal=$1", [goal])).rows[0];
  const send = (kind: string, brief: Json, more: Json = {}) => cloudReport(app, { goal: brief.goal, fence: brief.fence, key: brief.key, kind, ...more }, config, call);
  const refused = async (run: Promise<unknown>, code: string, words = /./) => assert.rejects(run, (error: CloudRefusal) => { assert.ok(error instanceof CloudRefusal, String(error)); assert.equal(error.code, code, error.say); assert.match(error.say, words); return true; });
  const plan = { goal: "The legend shows counts", tasks: [{ does: "Show the count.", files: ["components/map/Legend.tsx"], checks: "npm run test:atlas" }] };
  const result = { pull: 7, commit, summary: "The legend shows counts.", passed: ["Types"], notChecked: "The phone layout." };
  const good = (goal: string) => ({ pull: { state: "open", draft: true, changed_files: 1, additions: 4, deletions: 1, head: { ref: cloudBranch(goal), sha: commit, repo: { full_name: "Mady356/threadflo" } }, base: { ref: "main" } }, files: [{ filename: "components/map/Legend.tsx" }] });

  // ---------------------------------------------------------------- No Mac takes it, and HQ starts it once
  const enrolled = await enrolDevice(app, { code: (await createEnrolment(app, founder)).code, name: "Test Mac" });
  const mac = await authenticateWorker(app, "Bearer " + enrolled.accessToken);
  const goal = await queue();
  assert.equal(await claimJob(app, mac, repository, true, true, true, true), null);
  // Two requests at the same moment start it once.
  await Promise.all([go(), go(), go()]);
  assert.deepEqual([fired.length, fired[0].stage, fired[0].task, fired[0].item, told], [1, "plan", "cloud: Show the count", "module:map", ["started plan"]]);
  const first = fired[0];
  assert.deepEqual([(await row(goal)).state, (await row(goal)).worker], ["claimed", cloudDevice]);
  assert.ok(!JSON.stringify((await admin.query("SELECT details FROM threadflo_hq.worker_events WHERE goal=$1", [goal])).rows).includes(first.key));
  // The founders see where it runs. The cloud is not in the list of their Macs, and its row is nobody's sign-in.
  const seen = await workerOverview(app, goal);
  assert.ok(!seen.devices.some(device => device.id === cloudDevice));
  assert.deepEqual([seen.jobs.find(job => job.goal === goal)!.cloud, seen.jobs.find(job => job.goal === goal)!.title], [true, "Show the count"]);

  // ---------------------------------------------------------------- Only this job's key, and only a plan HQ accepts
  for (const wrong of [{ key: "hqk_" + "x".repeat(43) }, { key: undefined }, { goal: randomUUID() }, { fence: 2 }, { fence: "1" }]) await refused(send("progress", { ...first, ...wrong }, { text: "x" }), "unauthorized");
  await refused(send("done", first, result), "refused", /Nothing is approved/);
  await refused(send("plan", first, { plan: { ...plan, tasks: [{ ...plan.tasks[0], files: ["lib/sales/x.ts"] }] } }), "file_refused", /money/);
  await refused(send("merge", first), "refused");
  await send("progress", first, { text: "Reading the legend" });
  const planned = await send("plan", first, { plan });
  assert.equal(noticeFrom(planned.notice!.route, planned.notice!.input, planned.notice!.output)?.kind, "plan_ready");
  const waiting = await row(goal);
  assert.deepEqual([waiting.state, waiting.worker, waiting.proposed_by, waiting.tasks[0].files], ["awaiting_plan_approval", null, cloudDevice, ["components/map/Legend.tsx"]]);
  await refused(send("plan", first, { plan }), "over");
  await go();
  assert.equal(fired.length, 1, "nothing is built before a founder approves");
  assert.equal(await claimJob(app, mac, repository, true, true, true, true), null);
  await assert.rejects(founderControl(app, founder, { action: "release_to_any_mac", goal }), { code: "invalid_transition" });

  // ---------------------------------------------------------------- Approved: a second session, a new key
  await assert.rejects(founderControl(app, founder, { action: "approve_plan", goal, planSha256: "0".repeat(64) }), { code: "stale_plan" });
  await founderControl(app, founder, { action: "approve_plan", goal, planSha256: waiting.plan_sha256 });
  // Nobody is asked to confirm on a Mac.
  const push: Json[] = [];
  const quiet = await deliverNotice(app, { kind: "confirm", goal, key: waiting.plan_sha256, actor: founder }, { config: null, readers: all => all, slack: { config: { token: "x", signingSecret: "x", channel: "C", team: "T", origin: "https://hq.example.test" }, founders: [founder], thread: async () => null, send: async (_m, body) => { push.push(body); return { ok: true, ts: "1" }; } } });
  assert.deepEqual([quiet.outcome, push.length], ["nobody", 0]);
  await go();
  assert.deepEqual([fired.length, fired[1].stage, fired[1].fence, fired[1].branch], [2, "build", 2, cloudBranch(goal)]);
  assert.deepEqual(fired[1].plan.tasks, [{ files: ["components/map/Legend.tsx"], checks: "npm run test:atlas", instructions: "Show the count." }]);
  const build = fired[1];
  assert.equal((await row(goal)).state, "running");
  await refused(send("progress", first, { text: "old key" }), "over");
  await refused(send("plan", build, { plan }), "refused", /cannot change now/);
  await assert.rejects(founderControl(app, founder, { action: "pause", goal }), { code: "cloud_no_pause" });

  // ---------------------------------------------------------------- What it says is checked on GitHub
  github = { ...good(goal), files: [{ filename: "components/map/Legend.tsx" }, { filename: "vercel.json" }] }; github.pull.changed_files = 2;
  await refused(send("done", build, result), "not_as_planned", /vercel\.json/);
  assert.equal((await row(goal)).state, "running");
  github = { ...good(goal), status: 500 };
  await refused(send("done", build, result), "github_unreachable");
  github = { ...good(goal), files: [] };
  await refused(send("done", build, result), "github_unreachable", /whole list/);
  github = good(goal);
  await refused(send("done", build, { ...result, merged: true }), "refused", /does not know: merged/);
  const done = await send("done", build, result);
  assert.deepEqual(noticeFrom(done.notice!.route, done.notice!.input, done.notice!.output), { kind: "result", goal, key: "2", delivery: "opened" });
  const finished = await row(goal);
  assert.deepEqual([finished.state, finished.lease_expires_at, finished.candidate.delivery.number, finished.candidate.verdict], ["awaiting_delivery", null, 7, "human_review"]);
  assert.match(finished.candidate.receipt.tests.summary, /No second agent reviewed it/);
  await refused(send("done", build, result), "over");
  for (const action of ["merge_pull_request", "check_pull_request"]) await assert.rejects(founderControl(app, founder, { action, goal, number: 7 }), { code: "cloud_on_github" });
  await assert.rejects(transaction(app, client => replaceJob(client, founder, goal)), { code: "cloud_on_github" });
  assert.equal(await claimJob(app, mac, repository, true, true, true, true), null);

  // ---------------------------------------------------------------- Cancelled: at once, and the session's answer is worth nothing
  const approve = async () => { const one = await queue(); await go(); await send("plan", fired.at(-1)!, { plan }); await founderControl(app, founder, { action: "approve_plan", goal: one, planSha256: (await row(one)).plan_sha256 }); await go(); return one; };
  const cancelled = await approve(), late = fired.at(-1)!;
  github = good(cancelled);
  // Cancelled while GitHub answers.
  during = () => founderControl(app, founder, { action: "cancel", goal: cancelled });
  await refused(send("done", late, result), "over");
  assert.deepEqual([(await row(cancelled)).state, (await row(cancelled)).candidate], ["cancelled", null]);
  // Cancelled while Claude starts it: the start changes nothing afterwards.
  const quick = await queue();
  during = () => founderControl(app, founder, { action: "cancel", goal: quick });
  await go();
  assert.equal((await row(quick)).state, "cancelled");
  // Reworded while it is being planned: the old session is over at once.
  const reworded = await queue(); await go();
  const packet = (await transaction(app, client => replaceJob(client, founder, reworded))).packet;
  assert.deepEqual([(await row(reworded)).state, packet.runner], ["cancelled", "cloud"]);

  // ---------------------------------------------------------------- Starts that fail are told once and never repeated
  for (const [answer, reason] of [[{ status: 429 }, "cloud_limit"], [{ status: 401 }, "cloud_refused"], [{ status: 400 }, "cloud_paused"], [{ status: 503 }, "cloud_unreachable"], [{ status: 200, dies: true }, "cloud_unreachable"]] as const) {
    start = answer; told.length = 0;
    const lost: string = await queue(), before: number = fired.length;
    await go(); await go();
    assert.deepEqual([(await row(lost)).state, (await row(lost)).reason, told, fired.length - before], ["failed", reason, [reason], 1]);
    // It may have started all the same. Its answer is not taken.
    await refused(send("plan", fired.at(-1)!, { plan }), "over");
  }
  // An address HQ does not know is not kept, and the job goes on.
  start = { status: 200, body: { claude_code_session_url: "https://evil.test/session_1" } };
  const odd = await queue(); await go();
  assert.equal((await admin.query("SELECT count(*)::int AS n FROM threadflo_hq.worker_events WHERE goal=$1 AND kind='cloud_session'", [odd])).rows[0].n, 0);
  start = { status: 200 };

  // ---------------------------------------------------------------- It stops by itself, or never gets it right
  const stopped = await send("stopped", fired.at(-1)!, { text: "The task needs lib/sales, which a cloud job may not change." });
  assert.deepEqual([(await row(odd)).reason, noticeFrom(stopped.notice!.route, stopped.notice!.input, stopped.notice!.output)?.kind], ["cloud_stopped", "failed"]);
  const wrong = await approve(), stubborn = fired.at(-1)!;
  github = good(wrong); github.pull.draft = false;
  for (let n = 1; n < cloudLimits.refusals; n++) await refused(send("done", stubborn, result), "not_as_planned", /must be a draft/);
  assert.match((await send("done", stubborn, result)).say, /ended the job/);
  assert.equal((await row(wrong)).reason, "cloud_not_as_planned");

  // ---------------------------------------------------------------- Out of time, then started over by a founder
  const slow = await queue(); await go();
  const old = fired.at(-1)!;
  await admin.query("UPDATE threadflo_hq.worker_jobs SET lease_expires_at=clock_timestamp() - interval '1 second' WHERE goal=$1", [slow]);
  await refused(send("plan", old, { plan }), "over");
  await workerOverview(app, null);
  assert.equal((await row(slow)).state, "stalled");
  assert.equal(await claimJob(app, mac, repository, true, true, true, true), null);
  await founderControl(app, founder, { action: "release_stalled", goal: slow });
  await go();
  assert.deepEqual([fired.at(-1)!.goal, fired.at(-1)!.fence], [slow, 2]);
  await refused(send("plan", old, { plan }), "over");

  // A job for a Mac is still a Mac's.
  const usual = await queue({}), count = fired.length;
  await go();
  assert.equal(fired.length, count);
  assert.equal((await claimJob(app, mac, repository, true, true, true, true))?.goal, usual);
  assert.ok(asked.length > 0);
});

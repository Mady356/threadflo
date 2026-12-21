import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { Pool } from "pg";
import { authenticateWorker, claimJob, createEnrolment, enrolDevice, exchangeDeviceSecret, founderControl, heartbeat,
  issueWorkerToken, queueJob, recordResult, report, revokeDevice, verifyWorkerToken, workerJobTitle, workerOverview,
  type WorkerDevice } from "../lib/living-map/hq-worker";
import { contractDigest } from "./engineering-control-plane/phase4/contracts.mjs";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// @ts-ignore The Mac app is plain JavaScript with no type declarations, and is outside tsconfig.
import { worker as macWorker } from "../hq-mac/worker.mjs";
// @ts-ignore
import { planDigest } from "../hq-mac/digest.mjs";
// @ts-ignore
import { assessPlan, checkEvidence, readAnswer, readManifesto } from "../hq-mac/judge.mjs";
// @ts-ignore
import { screened } from "../hq-mac/worker.mjs";
import { existsSync } from "node:fs";
import { assessGoals, assessPacket, finishedVerdict, proposeFromVerdict, queueAssessment } from "../lib/living-map/hq-assess";
import { withPostgresLedger } from "../lib/living-map/hosted-ledger";
import { projectComponentRegistry } from "../lib/living-map/component-workspace";
import { itemGoal } from "../lib/living-map/directory-items";
import { manifestoFor } from "../lib/living-map/manifesto";
import { readAssessPlan, readVerdict, verdictStale } from "../lib/living-map/manifesto-verdict";
import { publishedAssessments, sessionCommand } from "../lib/living-map/scoped-session-service";
import { jobUsage, readPlan, sentTo, taskAgents, weekUsage } from "../lib/living-map/hq-work";
// @ts-ignore
import { compactEvaluations, stewardPlan } from "../hq-mac/steward.mjs";
import { queueSteward, reusableHistory, stewardGoals, stewardPacket } from "../lib/living-map/hq-steward";
import { readStewardPlan, readStewardReport, stewardTallyText } from "../lib/living-map/steward-report";
import { EVALUATIONS } from "../lib/living-map/agents/evaluation-steward/registry";
import { stewardRun } from "../lib/living-map/agents/evaluation-steward/steward";
import { deliverNotice, endpointHash, noticeFrom, pushStatus, removePushSubscription, savePushSubscription, testPush,
  type WorkerNotice } from "../lib/living-map/hq-notify";
import { pushConfig, type PushOutcome, type PushTarget } from "../lib/living-map/hq-push";
import { createECDH, createHmac, generateKeyPairSync } from "node:crypto";
import { answerSlackEvent, fileSlackMessage, slackConfig, slackVariables, slackView, type MatchItem, type SlackSend } from "../lib/living-map/hq-slack";
import type { SlackChannel } from "../lib/living-map/hq-notify";

process.env.THREADFLO_HQ_WORKER_TOKEN_SECRET = randomBytes(32).toString("hex");
const code = (name: string, status = 409) => ({ code: name, status });

test("worker tokens are signed, versioned and short-lived", () => {
  const device = { id: randomUUID(), tokenVersion: 3 };
  const now = Date.now();
  const { accessToken } = issueWorkerToken(device, now);
  assert.deepEqual(verifyWorkerToken(accessToken, now), device);
  assert.equal(verifyWorkerToken(accessToken, now + 16 * 60 * 1000), null);
  const [prefix, body, signature] = accessToken.split(".");
  const forged = Buffer.from(JSON.stringify({ v: 1, sub: device.id, tv: 4, exp: Math.floor(now / 1000) + 900 })).toString("base64url");
  assert.equal(verifyWorkerToken(`${prefix}.${forged}.${signature}`, now), null);
  assert.equal(verifyWorkerToken(`tfb.${body}.${signature}`, now), null);
  const secret = process.env.THREADFLO_HQ_WORKER_TOKEN_SECRET;
  process.env.THREADFLO_HQ_WORKER_TOKEN_SECRET = randomBytes(32).toString("hex");
  assert.equal(verifyWorkerToken(accessToken, now), null);
  process.env.THREADFLO_HQ_WORKER_TOKEN_SECRET = "short";
  assert.throws(() => issueWorkerToken(device), code("workspace_unavailable", 503));
  process.env.THREADFLO_HQ_WORKER_TOKEN_SECRET = secret;
});

test("a job's title is the first line of its prompt, without the V5 header or Goal prefix", () => {
  assert.equal(workerJobTitle("HQ V5: objective\nGoal: Receive 28 of 30 pieces\nComponent: module:inventory"), "Receive 28 of 30 pieces");
  assert.equal(workerJobTitle("\n\n  Make inventory search faster for merchants.\nMore detail"), "Make inventory search faster for merchants.");
  assert.equal(workerJobTitle("Goal: only a goal line"), "only a goal line");
  assert.equal(workerJobTitle("hq v5: OBJECTIVE\r\n\r\nGoal:   Spaced"), "Spaced");
  assert.equal(workerJobTitle("Tab\tand\u202eoverride"), "Tab and override");
  const long = workerJobTitle("x".repeat(500))!;
  assert.equal(long.length, 120); assert.ok(long.endsWith("…"));
  for (const nothing of [null, undefined, 42, "", "  \n ", "HQ V5: objective", "HQ V5: objective\nGoal:"]) assert.equal(workerJobTitle(nothing), null);
});

test("the plan digest matches the documented vectors", async () => {
  const vectors = JSON.parse(await readFile(new URL("./fixtures/hq-worker-digest-vectors.json", import.meta.url), "utf8"));
  assert.ok(vectors.length >= 6);
  for (const { name, spec, plan, canonical, sha256 } of vectors) {
    assert.equal(JSON.stringify({ spec, plan }), canonical, name);
    assert.equal(createHash("sha256").update(canonical, "utf8").digest("hex"), sha256, name);
    assert.equal(contractDigest(spec, plan), sha256, name);
  }
  assert.notEqual(vectors[0].sha256, vectors[1].sha256);
});

test("Postgres enrols Macs, leases each job to one of them and rejects stale fences", async t => {
  // Only use a disposable cluster on a private local socket.
  const host = process.env.THREADFLO_HQ_TEST_SOCKET;
  assert.match(host ?? "", /^\/(?:private\/)?tmp\/threadflo-hq-pg\.[a-zA-Z0-9]+$/);
  const options = { host, database: "postgres", port: 56771 };
  const admin = new Pool(options);
  const app = new Pool({ ...options, user: "threadflo_hq_runtime" });
  t.after(async () => { await app.end(); await admin.end(); });
  const sql = (name: string) => readFile(new URL(`../supabase/hq/${name}`, import.meta.url), "utf8");
  if (!(await admin.query("SELECT to_regnamespace('threadflo_hq') AS found")).rows[0].found) {
    await admin.query("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE ROLE threadflo_hq_runtime LOGIN");
    await admin.query(await sql("001_private_ledger.sql"));
    await admin.query("GRANT threadflo_hq_writer TO threadflo_hq_runtime");
  }
  await admin.query(await sql("003_worker.sql"));

  for (const role of ["anon", "authenticated", "service_role"]) {
    const client = await admin.connect();
    try {
      await client.query(`SET ROLE ${role}`);
      await assert.rejects(client.query("SELECT goal FROM threadflo_hq.worker_jobs"), { code: "42501" });
    } finally { await client.query("RESET ROLE"); client.release(); }
  }
  await assert.rejects(app.query("UPDATE threadflo_hq.worker_events SET kind='rewritten'"), { code: "42501" });
  await assert.rejects(app.query("DELETE FROM threadflo_hq.worker_events"), { code: "42501" });
  await assert.rejects(app.query("UPDATE threadflo_hq.worker_devices SET secret_hash=repeat('0', 64)"), { code: "42501" });
  await assert.rejects(app.query("UPDATE threadflo_hq.worker_jobs SET packet='{}'"), { code: "42501" });

  const founder = randomUUID();
  const cofounder = randomUUID();
  const lapse = (goal: string) => admin.query(
    "UPDATE threadflo_hq.worker_jobs SET lease_expires_at=clock_timestamp() - interval '1 second' WHERE goal=$1 AND lease_expires_at IS NOT NULL", [goal]);
  const stateOf = async (goal: string) => (await workerOverview(app, null)).jobs.find(job => job.goal === goal);

  // Enrolment: one live code, single use, and wrong guesses retire it.
  const first = await createEnrolment(app, founder);
  assert.match(first.code, /^[2-9A-HJKMNP-Z]{6}$/);
  const second = await createEnrolment(app, founder);
  await assert.rejects(enrolDevice(app, { code: first.code, name: "Mac A" }), code("enrolment_rejected", 400));
  await assert.rejects(enrolDevice(app, { code: "bad", name: "Mac A" }), code("invalid_command", 400));
  const paired = await enrolDevice(app, { code: second.code.toLowerCase(), name: "Mac A" });
  await assert.rejects(enrolDevice(app, { code: second.code, name: "Mac A again" }), code("enrolment_rejected", 400));
  const guessed = await createEnrolment(app, founder);
  const wrong = guessed.code.replace(/./g, letter => letter === "2" ? "3" : "2");
  for (let attempt = 0; attempt < 5; attempt++) {
    await assert.rejects(enrolDevice(app, { code: wrong, name: "Guess" }), code("enrolment_rejected", 400));
  }
  await assert.rejects(enrolDevice(app, { code: guessed.code, name: "Late" }), code("enrolment_rejected", 400));
  const other = await enrolDevice(app, { code: (await createEnrolment(app, cofounder)).code, name: "Mac B" });

  // Device tokens.
  await assert.rejects(exchangeDeviceSecret(app, { deviceId: paired.deviceId, deviceSecret: other.deviceSecret }), code("unauthorized", 401));
  const { accessToken } = await exchangeDeviceSecret(app, { deviceId: paired.deviceId, deviceSecret: paired.deviceSecret });
  const mac: WorkerDevice = await authenticateWorker(app, `Bearer ${accessToken}`);
  assert.deepEqual(mac, { id: paired.deviceId, tokenVersion: 1, name: "Mac A" });
  const macB = await authenticateWorker(app, `Bearer ${other.accessToken}`);
  await assert.rejects(authenticateWorker(app, null), code("unauthorized", 401));
  await assert.rejects(authenticateWorker(app, `Bearer ${issueWorkerToken({ id: randomUUID(), tokenVersion: 1 }).accessToken}`), code("unauthorized", 401));

  // One job, two Macs: exactly one claim.
  const spec = { repository: "https://example.com/synthetic.git", baseline: "f".repeat(40), objective: "Synthetic objective." };
  const queue = async () => { const goal = randomUUID(); await queueJob(app, founder, goal, { goal, spec, knowledge: { session: randomUUID() } }); return goal; };
  const goal = await queue();
  await assert.rejects(queueJob(app, cofounder, goal, { goal, spec }), code("already_queued"));
  assert.equal(await claimJob(app, mac, "https://example.com/other.git"), null);
  const claims = await Promise.all([claimJob(app, mac, spec.repository), claimJob(app, macB, spec.repository)]);
  assert.equal(claims.filter(Boolean).length, 1);
  const holder = claims[0] ? mac : macB;
  const bystander = claims[0] ? macB : mac;
  const claim = claims.find(Boolean)!;
  assert.equal(claim.fence, 1);
  assert.deepEqual(claim.packet.spec, spec);
  const held = { goal, fence: 1 };

  // Fencing: wrong fence, wrong Mac, malformed claim.
  await assert.rejects(heartbeat(app, holder, { goal, fence: 2 }), code("stale_claim"));
  await assert.rejects(heartbeat(app, bystander, held), code("stale_claim"));
  await assert.rejects(report(app, bystander, { ...held, state: "discovery" }), code("stale_claim"));
  await assert.rejects(heartbeat(app, holder, { goal, fence: "1" }), code("invalid_command", 400));
  assert.equal((await heartbeat(app, holder, held)).state, "claimed");

  // Nothing runs without a plan. Reporting a plan parks the job: no holder, no lease.
  await assert.rejects(report(app, holder, { ...held, state: "running" }), code("approval_required"));
  await assert.rejects(report(app, holder, { ...held, state: "candidate_ready" }), code("invalid_transition"));
  await assert.rejects(report(app, holder, { ...held, state: "paused" }), code("invalid_transition"));
  await assert.rejects(report(app, holder, held), code("invalid_command", 400));
  assert.deepEqual(await report(app, holder, { ...held, state: "discovery" }), { state: "discovery", recorded: 0 });
  const plan = { interpretation: "Synthetic plan.", tasks: [{ id: "one", writes: ["lib/living-map/example.ts"] }] };
  const draft = { ...plan, interpretation: "Synthetic first draft." };
  const digest = contractDigest(spec, plan);
  const draftDigest = contractDigest(spec, draft);
  const approves = (sha: string, seq = 100) => ({ seq, kind: "mac_approved", details: { planSha256: sha } });
  await assert.rejects(report(app, holder, { ...held, state: "awaiting_plan_approval", plan: { note: "/Users/someone/private" } }), code("invalid_command", 400));
  await assert.rejects(report(app, holder, { ...held, events: [approves(draftDigest)] }), code("stale_plan"));
  assert.deepEqual(await report(app, holder, { ...held, state: "awaiting_plan_approval", plan: draft }),
    { state: "awaiting_plan_approval", recorded: 0, parked: true, planSha256: draftDigest });
  let waiting = await stateOf(goal);
  assert.deepEqual([waiting.state, waiting.parked, waiting.worker, waiting.leaseExpiresAt, waiting.fence, waiting.proposedBy, waiting.proposedByName],
    ["awaiting_plan_approval", true, null, null, 1, holder.id, holder.name]);

  // The wait survives any amount of time. Nobody can claim or run an unapproved plan.
  await lapse(goal);
  await admin.query("UPDATE threadflo_hq.worker_jobs SET updated_at=clock_timestamp() - interval '2 days' WHERE goal=$1", [goal]);
  assert.equal(await claimJob(app, holder, spec.repository), null);
  assert.equal(await claimJob(app, bystander, spec.repository), null);
  assert.equal((await stateOf(goal)).state, "awaiting_plan_approval");
  assert.deepEqual(await heartbeat(app, holder, held),
    { state: "awaiting_plan_approval", parked: true, control: null, planSha256: draftDigest, approvedPlanSha256: null, leaseExpiresAt: null });
  await assert.rejects(heartbeat(app, bystander, held), code("stale_claim"));
  await assert.rejects(report(app, holder, { ...held, state: "running" }), code("stale_claim"));
  await assert.rejects(report(app, holder, { ...held, events: [approves(draftDigest)] }), code("stale_claim"));

  // A founder approves while it is parked. Replacing the plan (only its proposer can) clears that approval.
  await assert.rejects(founderControl(app, cofounder, { action: "approve_plan", goal, planSha256: "0".repeat(64) }), code("stale_plan"));
  await assert.rejects(founderControl(app, cofounder, { action: "approve_plan", goal: randomUUID(), planSha256: draftDigest }), code("unknown_goal", 404));
  await founderControl(app, founder, { action: "approve_plan", goal, planSha256: draftDigest });
  assert.equal((await stateOf(goal)).approvedPlanSha256, draftDigest);
  await assert.rejects(report(app, bystander, { ...held, state: "awaiting_plan_approval", plan }), code("stale_claim"));
  assert.equal((await report(app, holder, { ...held, state: "awaiting_plan_approval", plan })).planSha256, digest);
  waiting = await stateOf(goal);
  assert.deepEqual([waiting.parked, waiting.planSha256, waiting.approvedPlanSha256, waiting.approvedBy, waiting.plan], [true, digest, null, null, null]);
  assert.deepEqual((await workerOverview(app, goal)).jobs.find(job => job.goal === goal).plan, plan);
  assert.equal(await claimJob(app, holder, spec.repository), null);
  await assert.rejects(founderControl(app, cofounder, { action: "approve_plan", goal, planSha256: draftDigest }), code("stale_plan"));
  await founderControl(app, cofounder, { action: "approve_plan", goal, planSha256: digest });

  // Once approved, only the Mac that proposed the plan may claim it. It gets a new fence and the plan to show.
  assert.equal(await claimJob(app, bystander, spec.repository), null);
  const approved = (await claimJob(app, holder, spec.repository))!;
  assert.deepEqual([approved.goal, approved.fence, approved.state, approved.planSha256, approved.approvedPlanSha256],
    [goal, 2, "awaiting_plan_approval", digest, digest]);
  assert.deepEqual(approved.plan, plan);
  assert.deepEqual(approved.packet.spec, spec);
  assert.equal(contractDigest(approved.packet.spec, approved.plan), approved.planSha256);
  await assert.rejects(heartbeat(app, holder, held), code("stale_claim"));
  held.fence = 2;
  assert.equal((await heartbeat(app, holder, held)).parked, false);

  // The founder's approval is not enough: a person on this Mac confirms the same plan under this fence.
  await assert.rejects(report(app, holder, { ...held, state: "running" }), code("mac_approval_required"));
  await assert.rejects(report(app, holder, { ...held, events: [approves(draftDigest)] }), code("stale_plan"));
  await assert.rejects(report(app, holder, { ...held, events: [{ ...approves(digest), details: { planSha256: digest, note: "x" } }] }), code("invalid_command", 400));
  await assert.rejects(report(app, holder, { ...held, events: [{ ...approves(digest), details: {} }] }), code("invalid_command", 400));
  assert.equal((await stateOf(goal)).macApproved, false);
  assert.equal((await report(app, holder, { ...held, events: [approves(digest)] })).recorded, 1);
  assert.equal((await stateOf(goal)).macApproved, true);

  // The Mac sleeps before starting. Nothing ran, so the job parks again, and the earlier Mac approval no longer counts.
  await lapse(goal);
  waiting = await stateOf(goal);
  assert.deepEqual([waiting.state, waiting.parked, waiting.approvedPlanSha256, waiting.macApproved], ["awaiting_plan_approval", true, digest, false]);
  await assert.rejects(report(app, holder, { ...held, state: "running" }), code("stale_claim"));
  held.fence = (await claimJob(app, holder, spec.repository))!.fence;
  assert.equal(held.fence, 3);
  await assert.rejects(report(app, holder, { ...held, state: "running" }), code("mac_approval_required"));
  // Neither an approval of an earlier plan nor one from another Mac counts under this fence.
  await admin.query(`INSERT INTO threadflo_hq.worker_events(goal, fence, seq, worker, kind, details) VALUES
    ($1, 3, 90, $2, 'mac_approved', $4), ($1, 3, 91, $3, 'mac_approved', $5)`,
    [goal, holder.id, bystander.id, { planSha256: draftDigest }, { planSha256: digest }]);
  await assert.rejects(report(app, holder, { ...held, state: "running" }), code("mac_approval_required"));
  assert.equal((await stateOf(goal)).macApproved, false);
  assert.deepEqual(await report(app, holder, { ...held, state: "running", events: [approves(digest)] }), { state: "running", recorded: 1 });
  const ran = await stateOf(goal);
  assert.deepEqual([ran.state, ran.parked, ran.macApproved, ran.macApprovedBy, ran.approvedBy, ran.proposedByName],
    ["running", false, true, holder.id, cofounder, holder.name]);
  assert.ok(ran.approvedAt instanceof Date && ran.macApprovedAt instanceof Date);

  // Events append once, even when a batch is retried.
  const events = [{ seq: 0, kind: "task.started", details: { task: "one" } }, { seq: 1, kind: "check.passed", details: { check: "types" } }];
  assert.equal((await report(app, holder, { ...held, events })).recorded, 2);
  assert.equal((await report(app, holder, { ...held, events: [...events, { seq: 2, kind: "model.usage" }] })).recorded, 1);
  await assert.rejects(report(app, holder, { ...held, events: [{ seq: 3, kind: "leak", details: { token: `sk-${"a".repeat(30)}` } }] }), code("invalid_command", 400));
  await assert.rejects(report(app, bystander, { ...held, events }), code("stale_claim"));
  assert.deepEqual((await workerOverview(app, goal)).events.filter(event => event.kind !== "mac_approved").map(event => [event.seq, event.kind, event.worker]),
    [[0, "task.started", holder.id], [1, "check.passed", holder.id], [2, "model.usage", holder.id]]);

  // The candidate is recorded once, releases the lease and waits for a founder.
  const candidate = { artifactSha256: "a".repeat(64), verificationKey: "b".repeat(64), verdict: "ready", receipt: { checks: ["types"] } };
  await assert.rejects(recordResult(app, holder, { ...held, candidate: { ...candidate, verdict: "changes_requested" } }), code("invalid_command", 400));
  await assert.rejects(recordResult(app, bystander, { ...held, candidate }), code("stale_claim"));
  assert.deepEqual(await recordResult(app, holder, { ...held, candidate }), { state: "awaiting_delivery" });
  await assert.rejects(heartbeat(app, holder, held), code("stale_claim"));
  await lapse(goal);
  const delivered = await stateOf(goal);
  assert.equal(delivered.state, "awaiting_delivery");
  assert.deepEqual(delivered.candidate, candidate);
  assert.equal(delivered.approvedBy, cofounder);
  assert.equal("packet" in delivered, false);

  // Pause is a request the Mac acknowledges; resume returns the job to the queue with a new fence.
  const paused = await queue();
  const one = (await claimJob(app, mac, spec.repository))!;
  assert.deepEqual([one.goal, one.fence], [paused, 1]);
  assert.deepEqual(await founderControl(app, founder, { action: "pause", goal: paused }), { state: "claimed", control: "pause" });
  assert.equal((await heartbeat(app, mac, { goal: paused, fence: 1 })).control, "pause");
  await assert.rejects(report(app, mac, { goal: paused, fence: 1, state: "discovery" }), code("control_pending"));
  await assert.rejects(report(app, mac, { goal: paused, fence: 1, state: "cancelled" }), code("control_pending"));
  await report(app, mac, { goal: paused, fence: 1, state: "paused" });
  assert.equal(await claimJob(app, mac, spec.repository), null);
  assert.deepEqual(await founderControl(app, cofounder, { action: "resume", goal: paused }), { state: "queued", control: null });
  assert.equal((await claimJob(app, mac, spec.repository))!.fence, 2);
  await assert.rejects(heartbeat(app, mac, { goal: paused, fence: 1 }), code("stale_claim"));

  // A lapsed lease stalls the job. Only the same Mac may reclaim it, and only for ten minutes.
  await lapse(paused);
  await assert.rejects(heartbeat(app, mac, { goal: paused, fence: 2 }), code("stale_claim"));
  await assert.rejects(report(app, mac, { goal: paused, fence: 2, state: "discovery" }), code("stale_claim"));
  assert.equal(await claimJob(app, macB, spec.repository), null);
  assert.equal((await stateOf(paused)).state, "stalled");
  await assert.rejects(founderControl(app, founder, { action: "pause", goal: paused }), code("invalid_transition"));
  await assert.rejects(founderControl(app, founder, { action: "resume", goal: paused }), code("invalid_transition"));
  assert.equal((await claimJob(app, mac, spec.repository))!.fence, 3);
  await lapse(paused);
  assert.equal((await stateOf(paused)).state, "stalled");
  await admin.query("UPDATE threadflo_hq.worker_jobs SET stalled_at=clock_timestamp() - interval '11 minutes' WHERE goal=$1", [paused]);
  assert.equal(await claimJob(app, mac, spec.repository), null);
  assert.deepEqual(await founderControl(app, founder, { action: "cancel", goal: paused }), { state: "cancelled", control: null });
  await assert.rejects(founderControl(app, founder, { action: "resume", goal: paused }), code("invalid_transition"));
  assert.equal(await claimJob(app, mac, spec.repository), null);

  // Cancel while a Mac holds the job is acknowledged by that Mac. A queued job can be paused and cancelled at once.
  const cancelled = await queue();
  assert.deepEqual(await founderControl(app, founder, { action: "pause", goal: cancelled }), { state: "paused", control: null });
  await founderControl(app, founder, { action: "resume", goal: cancelled });
  await claimJob(app, mac, spec.repository);
  await founderControl(app, founder, { action: "pause", goal: cancelled });
  assert.deepEqual(await founderControl(app, founder, { action: "cancel", goal: cancelled }), { state: "claimed", control: "cancel" });
  await assert.rejects(report(app, mac, { goal: cancelled, fence: 1, state: "paused" }), code("control_pending"));
  assert.deepEqual(await report(app, mac, { goal: cancelled, fence: 1, state: "cancelled" }), { state: "cancelled", recorded: 0 });
  const failed = await queue();
  await claimJob(app, mac, spec.repository);
  await assert.rejects(report(app, mac, { goal: failed, fence: 1, state: "failed", reason: "Not A Code" }), code("invalid_command", 400));
  await report(app, mac, { goal: failed, fence: 1, state: "failed", reason: "baseline_unavailable" });
  assert.equal((await stateOf(failed)).reason, "baseline_unavailable");

  // A founder may open an approved plan to any Mac. The Mac that takes it still confirms it there.
  const propose = async (device: WorkerDevice, approve = true) => {
    const id = await queue();
    assert.equal((await claimJob(app, device, spec.repository))!.goal, id);
    await report(app, device, { goal: id, fence: 1, state: "awaiting_plan_approval", plan });
    if (approve) await founderControl(app, founder, { action: "approve_plan", goal: id, planSha256: digest });
    return id;
  };
  const shared = await propose(mac);
  assert.equal(await claimJob(app, macB, spec.repository), null);
  assert.deepEqual(await founderControl(app, cofounder, { action: "release_to_any_mac", goal: shared }), { state: "awaiting_plan_approval", control: null });
  assert.equal((await stateOf(shared)).anyDevice, true);
  const taken = (await claimJob(app, macB, spec.repository))!;
  assert.deepEqual([taken.goal, taken.fence, taken.state], [shared, 2, "awaiting_plan_approval"]);
  assert.deepEqual(taken.plan, plan);
  await assert.rejects(founderControl(app, founder, { action: "release_to_any_mac", goal: shared }), code("invalid_transition"));
  await assert.rejects(report(app, mac, { goal: shared, fence: 2, events: [approves(digest)] }), code("stale_claim"));
  await assert.rejects(report(app, macB, { goal: shared, fence: 2, state: "running" }), code("mac_approval_required"));
  await report(app, macB, { goal: shared, fence: 2, state: "running", events: [approves(digest)] });
  const sharedJob = await stateOf(shared);
  assert.deepEqual([sharedJob.proposedByName, sharedJob.macApprovedBy], ["Mac A", macB.id]);

  // A stalled job is released by a founder: back to the queue, same packet, no plan and no approvals.
  await assert.rejects(founderControl(app, founder, { action: "release_stalled", goal: shared }), code("invalid_transition"));
  await lapse(shared);
  assert.equal((await stateOf(shared)).state, "stalled");
  assert.equal(await claimJob(app, mac, spec.repository), null);
  await assert.rejects(founderControl(app, founder, { action: "release_to_any_mac", goal: shared }), code("invalid_transition"));
  assert.deepEqual(await founderControl(app, founder, { action: "release_stalled", goal: shared }), { state: "queued", control: null });
  const released = (await workerOverview(app, shared)).jobs.find(job => job.goal === shared);
  assert.deepEqual([released.worker, released.plan, released.planSha256, released.approvedPlanSha256, released.approvedBy, released.proposedBy,
    released.anyDevice, released.stalledAt, released.fence], [null, null, null, null, null, null, false, null, 2]);
  const again = (await claimJob(app, mac, spec.repository))!;
  assert.deepEqual([again.goal, again.fence, again.state, again.plan, again.planSha256], [shared, 3, "claimed", null, null]);
  assert.deepEqual(again.packet.spec, spec);
  await assert.rejects(heartbeat(app, macB, { goal: shared, fence: 2 }), code("stale_claim"));
  await assert.rejects(report(app, mac, { goal: shared, fence: 3, state: "running" }), code("approval_required"));
  await report(app, mac, { goal: shared, fence: 3, state: "failed", reason: "synthetic_end" });

  // A parked job has no Mac to ask, so pause and cancel take effect at once. A Mac's approval never replaces the founder's.
  const held2 = await propose(mac, false);
  assert.deepEqual(await founderControl(app, founder, { action: "pause", goal: held2 }), { state: "paused", control: null });
  // Resume returns a paused job that has a plan to the approval wait, still parked and still its proposer's.
  assert.deepEqual(await founderControl(app, founder, { action: "resume", goal: held2 }), { state: "awaiting_plan_approval", control: null });
  const rewait = await stateOf(held2);
  assert.deepEqual([rewait.parked, rewait.worker, rewait.planSha256, rewait.approvedPlanSha256, rewait.proposedBy, rewait.fence],
    [true, null, digest, null, mac.id, 1]);
  assert.equal((await heartbeat(app, mac, { goal: held2, fence: 1 })).parked, true);
  assert.equal(await claimJob(app, macB, spec.repository), null);
  assert.equal(await claimJob(app, mac, spec.repository), null);
  // The founder's approval survives a pause and resume. The job stays with the Mac that proposed the plan.
  await founderControl(app, founder, { action: "approve_plan", goal: held2, planSha256: digest });
  assert.deepEqual(await founderControl(app, cofounder, { action: "pause", goal: held2 }), { state: "paused", control: null });
  assert.equal(await claimJob(app, mac, spec.repository), null);
  assert.deepEqual(await founderControl(app, cofounder, { action: "resume", goal: held2 }), { state: "awaiting_plan_approval", control: null });
  assert.equal(await claimJob(app, macB, spec.repository), null);
  const resumed = (await claimJob(app, mac, spec.repository))!;
  assert.deepEqual([resumed.goal, resumed.fence, resumed.state, resumed.planSha256, resumed.approvedPlanSha256],
    [held2, 2, "awaiting_plan_approval", digest, digest]);
  assert.deepEqual(resumed.plan, plan);
  // The founder's approval never replaces the Mac's: the new fence needs its own confirmation.
  await assert.rejects(report(app, mac, { goal: held2, fence: 2, state: "running" }), code("mac_approval_required"));
  await report(app, mac, { goal: held2, fence: 2, state: "running", events: [approves(digest)] });
  // Paused while running, then resumed: the same wait again, not the general queue. Nothing restarts without a new confirmation.
  assert.deepEqual(await founderControl(app, founder, { action: "pause", goal: held2 }), { state: "running", control: "pause" });
  await report(app, mac, { goal: held2, fence: 2, state: "paused" });
  assert.deepEqual(await founderControl(app, founder, { action: "resume", goal: held2 }), { state: "awaiting_plan_approval", control: null });
  await assert.rejects(report(app, mac, { goal: held2, fence: 2, state: "running" }), code("stale_claim"));
  assert.equal(await claimJob(app, macB, spec.repository), null);
  const back = (await claimJob(app, mac, spec.repository))!;
  assert.deepEqual([back.fence, back.state, back.approvedPlanSha256], [3, "awaiting_plan_approval", digest]);
  await assert.rejects(report(app, mac, { goal: held2, fence: 3, state: "running" }), code("mac_approval_required"));
  assert.deepEqual(await founderControl(app, founder, { action: "cancel", goal: held2 }), { state: "awaiting_plan_approval", control: "cancel" });
  await report(app, mac, { goal: held2, fence: 3, state: "cancelled" });
  assert.equal(await claimJob(app, mac, spec.repository), null);

  // A pause requested while a Mac was only showing the plan takes effect when that Mac's lease lapses.
  const shown = await propose(mac);
  assert.equal((await claimJob(app, mac, spec.repository))!.fence, 2);
  assert.deepEqual(await founderControl(app, founder, { action: "pause", goal: shown }), { state: "awaiting_plan_approval", control: "pause" });
  await lapse(shown);
  const stopped = await stateOf(shown);
  assert.deepEqual([stopped.state, stopped.control, stopped.worker, stopped.stalledAt], ["paused", null, null, null]);
  await founderControl(app, founder, { action: "cancel", goal: shown });

  // Revoking a Mac ends its tokens at once. Its held job stalls when the lease runs out.
  const last = await queue();
  await claimJob(app, mac, spec.repository);
  await revokeDevice(app, mac.id);
  await assert.rejects(revokeDevice(app, mac.id), code("unknown_device", 404));
  await assert.rejects(authenticateWorker(app, `Bearer ${accessToken}`), code("unauthorized", 401));
  await assert.rejects(exchangeDeviceSecret(app, { deviceId: paired.deviceId, deviceSecret: paired.deviceSecret }), code("unauthorized", 401));
  await lapse(last);
  assert.equal(await claimJob(app, mac, spec.repository), null);
  assert.equal((await stateOf(last)).state, "stalled");
  assert.equal((await workerOverview(app, null)).devices.filter(device => device.revokedAt).length, 1);
});

// The Mac client (hq-mac/worker.mjs) against the real queue. Only the agent run and the Mac dialog are stand-ins.
test("the Mac client proposes, waits for both approvals, runs once and records a result", async t => {
  const host = process.env.THREADFLO_HQ_TEST_SOCKET;
  const options = { host, database: "postgres", port: 56771 };
  const admin = new Pool(options);
  const app = new Pool({ ...options, user: "threadflo_hq_runtime" });
  const top = mkdtempSync(join(tmpdir(), "hq-mac-contract-"));
  t.after(async () => { await app.end(); await admin.end(); rmSync(top, { recursive: true, force: true }); });
  const founder = randomUUID();
  const repository = "https://github.com/Mady356/threadflo.git";
  const baseline = "1".repeat(40);
  const objective = readFileSync(new URL("../hq-mac/drill.txt", import.meta.url), "utf8").split("\n---\n")[0];
  const enrolled = await enrolDevice(app, { code: (await createEnrolment(app, founder)).code, name: "Contract Mac" });
  const device = await authenticateWorker(app, `Bearer ${enrolled.accessToken}`);
  const wire = <T>(value: T): T => JSON.parse(JSON.stringify(value));
  // What Swift and the routes do between them: JSON text in, JSON text out, key order kept.
  const call = async (route: string, body: Record<string, unknown>) => {
    const input = wire(body);
    if (route === "claim") return wire({ job: await claimJob(app, device, input.repository) });
    if (route === "heartbeat") return wire(await heartbeat(app, device, input));
    if (route === "report") return wire(await report(app, device, input));
    if (route === "result") return wire(await recordResult(app, device, input));
    throw new Error("unknown route");
  };
  const dir = join(top, "private"), root = join(top, "sessions");
  mkdirSync(dir); mkdirSync(root);
  const mac = { clock: Date.now(), starts: 0, dialogs: [] as { planSha256: string }[], answer: true, during: null as null | (() => Promise<unknown>),
    evidence: [] as unknown[], planned: 0 };
  const patch = "diff --git a/hq-checks/available-v5.mjs b/hq-checks/available-v5.mjs\n+SYNTHETIC\n";
  const objectives = {
    prepare: async () => ({ token: randomUUID(), preview: "Synthetic preview", jobs: [{ id: randomUUID(), component: "module:inventory", request: "Synthetic request" }], count: 1 }),
    defer() {}, stop() {},
    async start(_token: string, _repairs: boolean, run: { heartbeat: (s: object) => Promise<void> }) {
      mac.starts++;
      for (let beat = 0; beat < 2; beat++) { mac.clock += 25_000; await mac.during?.(); await run.heartbeat({}); }
      const id = randomUUID(), session = randomUUID(), place = join(root, session, "task-1", "round-0");
      mkdirSync(place, { recursive: true }); writeFileSync(join(place, "draft.patch"), patch);
      mkdirSync(join(root, `objective-${id}`));
      writeFileSync(join(root, `objective-${id}`, "objective.json"), JSON.stringify({ id, status: "Founder review", plan: { base: baseline }, combined: { tree: "c".repeat(40) } }));
      mac.evidence = [{ session, component: "module:inventory", state: "review", cases: 3, staticOnly: 0, rounds: [{ task: 1, round: 0,
        files: ["hq-checks/available-v5.mjs"], builder: "claude", reviewer: "codex", verdict: "pass", tests: "passed",
        sha256: createHash("sha256").update(patch).digest("hex") }] }];
      return { complete: true, id, message: "Founder review", starts: 2 };
    },
  };
  const client = macWorker({ dir, root, repository, call, objectives,
    confirm: async (request: { planSha256: string }) => { mac.dialogs.push(request); return mac.answer; },
    local: { revision: () => baseline, hasSpace: () => true }, receipts: () => ({ claude: { status: "Passed" }, codex: { status: "Passed" } }),
    evidence: () => mac.evidence, now: () => mac.clock, pause: async (ms: number) => { mac.clock += ms; },
    // The read-only planning start for a prose goal, standing in for the agent. It proposes the V5 objective.
    planner: async () => { mac.planned++; return { text: objective }; } });
  const queue = async (text = objective) => {
    const goal = randomUUID();
    const spec = { objective: text, priority: "normal", baseline, repository, ref: baseline, policy: "offline-internal-v1" };
    await queueJob(app, founder, goal, { goal, spec, knowledge: { session: randomUUID(), pinned: { components: ["module:inventory"] } } });
    return goal;
  };
  const view = async (goal: string) => (await workerOverview(app, goal)).jobs.find(job => job.goal === goal);
  const later = async () => { mac.clock += 61_000; return client.tick(); };

  // Propose, park, wait. Nothing runs before a founder approves.
  const first = await queue();
  await client.tick();
  const parked = await view(first);
  assert.deepEqual([parked.state, parked.parked, parked.proposedBy], ["awaiting_plan_approval", true, device.id]);
  // The title comes from the stored prompt. The packet and the prompt never leave the server.
  assert.equal(parked.title, "Verify independent cap inventory and purchase calculations on synthetic values.");
  for (const listed of (await workerOverview(app, null)).jobs) assert.ok(!("packet" in listed) && !("objective" in listed) && !("spec" in listed));
  assert.equal(parked.planSha256, planDigest((await admin.query("SELECT packet FROM threadflo_hq.worker_jobs WHERE goal=$1", [first])).rows[0].packet.spec, parked.plan));
  await later(); await later();
  assert.deepEqual([mac.starts, mac.dialogs.length], [0, 0]);
  // Both approvals, one run, a result with no patch text.
  await founderControl(app, founder, { action: "approve_plan", goal: first, planSha256: parked.planSha256 });
  await later();
  const done = await view(first);
  assert.deepEqual([done.state, done.fence, done.macApproved, mac.starts, mac.dialogs.length], ["awaiting_delivery", 2, true, 1, 1]);
  assert.equal(mac.dialogs[0].planSha256, parked.planSha256);
  assert.equal(done.candidate.verdict, "ready");
  assert.ok(!JSON.stringify(done.candidate).includes("SYNTHETIC"));

  // A founder pauses the run: the Mac stops and acknowledges. Resume returns the job to the approval wait on this Mac,
  // and it runs again only after a new confirmation on the Mac.
  const second = await queue();
  await client.tick();
  await founderControl(app, founder, { action: "approve_plan", goal: second, planSha256: (await view(second)).planSha256 });
  mac.during = async () => { mac.during = null; await founderControl(app, founder, { action: "pause", goal: second }); };
  await later();
  assert.deepEqual([(await view(second)).state, mac.starts, mac.dialogs.length], ["paused", 2, 2]);
  await founderControl(app, founder, { action: "resume", goal: second });
  const resumed = await view(second);
  assert.deepEqual([resumed.state, resumed.parked, resumed.approvedPlanSha256], ["awaiting_plan_approval", true, resumed.planSha256]);
  await client.tick();
  assert.deepEqual([(await view(second)).state, mac.starts, mac.dialogs.length], ["awaiting_delivery", 3, 3]);

  // Declined on the Mac: failed, nothing run.
  const third = await queue();
  await client.tick();
  await founderControl(app, founder, { action: "approve_plan", goal: third, planSha256: (await view(third)).planSha256 });
  mac.answer = false;
  await later();
  assert.deepEqual([(await view(third)).state, (await view(third)).reason, mac.starts], ["failed", "mac_declined", 3]);
  // A prose handoff: planned once on the Mac, stored with its provenance, approved, confirmed, run.
  mac.answer = true;
  const prose = await queue("Make inventory search faster for merchants.");
  await client.tick();
  const proposed = await view(prose);
  assert.deepEqual([proposed.state, proposed.parked, proposed.title, mac.planned], ["awaiting_plan_approval", true, "Make inventory search faster for merchants.", 1]);
  assert.deepEqual([proposed.plan.origin, proposed.plan.prose, proposed.plan.planner, proposed.plan.objective, proposed.plan.limits.planningStarts],
    ["planned", "Make inventory search faster for merchants.", "codex", objective, "1"]);
  assert.equal(proposed.planSha256, planDigest((await admin.query("SELECT packet FROM threadflo_hq.worker_jobs WHERE goal=$1", [prose])).rows[0].packet.spec, proposed.plan));
  await founderControl(app, founder, { action: "approve_plan", goal: prose, planSha256: proposed.planSha256 });
  await later();
  const ran = await view(prose);
  assert.deepEqual([ran.state, ran.macApproved, mac.starts, mac.planned], ["awaiting_delivery", true, 4, 1]);
  assert.equal(mac.dialogs.at(-1)!.planSha256, proposed.planSha256);
});

// The local model and an out-of-tokens subscription, through the real queue. The plan names the local model as the
// builder of a simple task with a subscription reviewer; both approvals cover that exact plan. A subscription that runs
// out of tokens mid-run fails the job with provider_exhausted and one event naming the provider and its reset time.
test("a plan with a local-model task round-trips both approvals, and running out of tokens is reported plainly", async t => {
  const host = process.env.THREADFLO_HQ_TEST_SOCKET;
  const options = { host, database: "postgres", port: 56771 };
  const admin = new Pool(options);
  const app = new Pool({ ...options, user: "threadflo_hq_runtime" });
  const top = mkdtempSync(join(tmpdir(), "hq-mac-local-"));
  t.after(async () => { await app.end(); await admin.end(); rmSync(top, { recursive: true, force: true }); });
  const founder = randomUUID();
  const repository = "https://github.com/Mady356/threadflo.git";
  const baseline = "1".repeat(40);
  const drill = readFileSync(new URL("../hq-mac/drill.txt", import.meta.url), "utf8").trim();
  // The first task stays hard; the other two are simple.
  const objective = drill.replace(/^(Checks: .*)$/gm, "$1\nDifficulty: simple").replace("Difficulty: simple\n", "");
  const enrolled = await enrolDevice(app, { code: (await createEnrolment(app, founder)).code, name: "Local Mac" });
  const device = await authenticateWorker(app, `Bearer ${enrolled.accessToken}`);
  const wire = <T>(value: T): T => JSON.parse(JSON.stringify(value));
  const call = async (route: string, body: Record<string, unknown>) => {
    const input = wire(body);
    if (route === "claim") return wire({ job: await claimJob(app, device, input.repository) });
    if (route === "heartbeat") return wire(await heartbeat(app, device, input));
    if (route === "report") return wire(await report(app, device, input));
    if (route === "result") return wire(await recordResult(app, device, input));
    throw new Error("unknown route");
  };
  const dir = join(top, "private"), root = join(top, "sessions");
  mkdirSync(dir); mkdirSync(root);
  const mac = { clock: Date.now(), starts: 0, routings: [] as unknown[], during: null as null | (() => void) };
  const patch = "diff --git a/hq-checks/available-v5.mjs b/hq-checks/available-v5.mjs\n+SYNTHETIC\n";
  let client: { tick: () => Promise<string>; exhausted: (entry: { provider: string; until?: number }) => void };
  const objectives = {
    prepare: async (_text: string, _id: unknown, routing: unknown) => { mac.routings.push(routing);
      return { token: randomUUID(), preview: "Synthetic preview", jobs: [{ id: randomUUID(), component: "module:inventory", request: "Synthetic request" }], count: 3 }; },
    defer() {}, stop() {},
    async start(_token: string, _repairs: boolean, run: { heartbeat: (s: object) => Promise<void> }) {
      mac.starts++;
      for (let beat = 0; beat < 2; beat++) { mac.clock += 25_000; mac.during?.(); await run.heartbeat({}); }
      const id = randomUUID(), session = randomUUID(), place = join(root, session, "task-1", "round-0");
      mkdirSync(place, { recursive: true }); writeFileSync(join(place, "draft.patch"), patch);
      mkdirSync(join(root, `objective-${id}`));
      writeFileSync(join(root, `objective-${id}`, "objective.json"), JSON.stringify({ id, status: "Founder review", plan: { base: baseline }, combined: { tree: "c".repeat(40) } }));
      evidence = [{ session, component: "module:inventory", state: "review", cases: 3, staticOnly: 0, rounds: [{ task: 1, round: 0,
        files: ["hq-checks/available-v5.mjs"], builder: "local", reviewer: "codex", verdict: "pass", tests: "passed",
        sha256: createHash("sha256").update(patch).digest("hex") }] }];
      return { complete: true, id, message: "Founder review", starts: 4 };
    },
  };
  let evidence: unknown[] = [];
  client = macWorker({ dir, root, repository, call, objectives, confirm: async () => true,
    local: { revision: () => baseline, hasSpace: () => true },
    receipts: () => ({ claude: { status: "Passed" }, codex: { status: "Passed" }, local: { status: "Passed" } }),
    agents: () => ({ claude: "ready", codex: "ready", local: "ready" }),
    team: () => ({ builders: ["claude", "codex"], planner: "codex", openModel: "local", localModel: "qwen2.5-coder:32b", openrouterModel: "qwen/qwen3-coder:free" }),
    evidence: () => evidence, now: () => mac.clock, pause: async (ms: number) => { mac.clock += ms; } });
  const queue = async () => {
    const goal = randomUUID();
    const spec = { objective, priority: "normal", baseline, repository, ref: baseline, policy: "offline-internal-v1" };
    await queueJob(app, founder, goal, { goal, spec, knowledge: { session: randomUUID(), pinned: { components: ["module:inventory", "module:purchase"] } } });
    return goal;
  };
  const view = async (goal: string) => (await workerOverview(app, goal)).jobs.find(job => job.goal === goal);
  const later = async () => { mac.clock += 61_000; return client.tick(); };

  const first = await queue();
  await client.tick();
  const parked = await view(first);
  assert.deepEqual(parked.plan.tasks.map((task: { difficulty: string; builder: string; reviewer: string }) => [task.difficulty, task.builder, task.reviewer]),
    [["hard", "claude", "codex"], ["simple", "local", "codex"], ["simple", "local", "claude"]]);
  assert.deepEqual([parked.plan.localModel, parked.plan.limits.localCorrections, parked.plan.limits.maxStarts], ["qwen2.5-coder:32b", "1", "14"]);
  // The server's digest of the stored plan is the Mac's digest of the plan it sent.
  const spec = (await admin.query("SELECT packet FROM threadflo_hq.worker_jobs WHERE goal=$1", [first])).rows[0].packet.spec;
  assert.equal(parked.planSha256, planDigest(spec, parked.plan));
  await founderControl(app, founder, { action: "approve_plan", goal: first, planSha256: parked.planSha256 });
  await later();
  const done = await view(first);
  assert.deepEqual([done.state, done.macApproved, mac.starts], ["awaiting_delivery", true, 1]);
  assert.deepEqual(mac.routings.at(-1), parked.plan.tasks.map((task: { builder: string; reviewer: string }) => ({ builder: task.builder, reviewer: task.reviewer })));

  // Codex runs out of tokens during the run: the job fails, one event says who and until when, nothing else runs.
  const second = await queue();
  await client.tick();
  await founderControl(app, founder, { action: "approve_plan", goal: second, planSha256: (await view(second)).planSha256 });
  const until = mac.clock + 3_600_000;
  mac.during = () => { mac.during = null; client.exhausted({ provider: "codex", until }); };
  await later();
  const stopped = await workerOverview(app, second);
  const job = stopped.jobs.find(item => item.goal === second);
  assert.deepEqual([job.state, job.reason, mac.starts], ["failed", "provider_exhausted", 2]);
  assert.deepEqual(stopped.events.filter(event => event.kind === "provider_exhausted").map(event => event.details),
    [{ provider: "codex", until: new Date(until).toISOString() }]);
});

// A judge job through the real queue: no migration, the same plan digest and both approvals, two simulated judges that
// read this checkout, and a verdict that reaches a rating only through the existing proposal and a founder's approval.
test("a judge job is queued without a migration, takes both approvals, and its verdict becomes a rating only when a founder approves it", async t => {
  const host = process.env.THREADFLO_HQ_TEST_SOCKET;
  const options = { host, database: "postgres", port: 56771 };
  const admin = new Pool(options);
  const app = new Pool({ ...options, user: "threadflo_hq_runtime" });
  const top = mkdtempSync(join(tmpdir(), "hq-mac-judge-"));
  t.after(async () => { await app.end(); await admin.end(); rmSync(top, { recursive: true, force: true }); });
  const founder = randomUUID(), cofounder = randomUUID();
  const repository = "https://github.com/Mady356/threadflo.git";
  const baseline = "1".repeat(40);
  const pin = { repository, baseline };
  const component = "module:purchase";
  const manifesto = manifestoFor(component)!;

  // The packet is fixed by HQ. An item with no criteria, or one that is not on the map, cannot be judged.
  await assert.rejects(queueAssessment(app, founder, "integration:tally", pin), code("no_criteria"));
  await assert.rejects(queueAssessment(app, founder, "module:not-a-thing", pin), code("unknown_component", 404));
  await assert.rejects(queueAssessment(app, founder, component, { repository, baseline: null }), code("baseline_configuration_required", 503));
  await assert.rejects(queueAssessment(app, founder, 42, pin), code("invalid_command", 400));
  assert.equal((await admin.query("SELECT count(*)::int AS n FROM threadflo_hq.worker_jobs WHERE packet->>'kind'='assess'")).rows[0].n, 0);
  const queued = await queueAssessment(app, founder, component, pin);
  assert.match(queued.goal, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  const { rows: [stored] } = await admin.query("SELECT packet, repository, queued_by, state FROM threadflo_hq.worker_jobs WHERE goal=$1", [queued.goal]);
  assert.deepEqual(stored.packet, { goal: queued.goal, kind: "assess",
    spec: { objective: stored.packet.spec.objective, priority: "normal", baseline, repository, ref: baseline, policy: "read-only-assess-v1",
      component, manifestoPath: "docs/manifesto/module/purchase.md", manifestoRevision: manifesto.revision },
    knowledge: { pinned: { components: [component] } } });
  assert.deepEqual(stored.packet, assessPacket(queued.goal, component, pin));
  assert.match(stored.packet.spec.objective, /^Judge Purchase against its manifesto\nRead only\./);
  assert.deepEqual([stored.repository, stored.queued_by, stored.state], [repository, founder, "queued"]);
  // One open judge job for an item. Another item can be queued beside it.
  await assert.rejects(queueAssessment(app, cofounder, component, pin), code("already_queued"));
  // Every founder reads a judge job: it belongs to the map, not to a session.
  assert.deepEqual(await assessGoals(app, [queued.goal, randomUUID()]), [queued.goal]);
  const view = async (goal: string) => (await workerOverview(app, goal)).jobs.find(job => job.goal === goal);
  const listed = await view(queued.goal);
  assert.deepEqual([listed.title, listed.kind, listed.assess], ["Judge Purchase against its manifesto", "assess",
    { component, manifestoPath: manifesto.path, manifestoRevision: manifesto.revision, baseline }]);
  assert.ok(!("packet" in listed) && !("objective" in listed));
  assert.ok((await workerOverview(app, null)).jobs.filter(job => job.kind !== "assess").every(job => job.assess === null));

  const enrolled = await enrolDevice(app, { code: (await createEnrolment(app, founder)).code, name: "Judge Mac" });
  const device = await authenticateWorker(app, `Bearer ${enrolled.accessToken}`);
  const wire = <T>(value: T): T => JSON.parse(JSON.stringify(value));
  const call = async (route: string, body: Record<string, unknown>) => {
    const input = wire(body);
    if (route === "claim") return wire({ job: await claimJob(app, device, input.repository) });
    if (route === "heartbeat") return wire(await heartbeat(app, device, input));
    if (route === "report") return wire(await report(app, device, input));
    if (route === "result") return wire(await recordResult(app, device, input));
    throw new Error("unknown route");
  };
  const dir = join(top, "private"), root = join(top, "sessions");
  mkdirSync(dir); mkdirSync(root);
  const mac = { clock: Date.now(), dialogs: [] as { planSha256: string; assess?: boolean }[], answer: true, judged: [] as string[], built: 0,
    verdicts: { claude: ["met", "met", "met"], codex: ["met", "met", "met"] } as Record<string, string[]>, paths: ["lib/living-map/manifesto.ts"] };
  const never = async () => { mac.built++; throw new Error("A judge job builds nothing."); };
  const client = macWorker({ dir, root, repository, call, objectives: { prepare: never, start: never, defer() {}, stop() {} },
    confirm: async (request: { planSha256: string }) => { mac.dialogs.push(request); return mac.answer; },
    local: { revision: () => baseline, hasSpace: () => true }, receipts: () => ({ claude: { status: "Passed" }, codex: { status: "Passed" } }),
    now: () => mac.clock, pause: async (ms: number) => { mac.clock += ms; }, planner: never,
    // The two judges, standing in for the agents. They read the manifesto in this checkout as the Mac does, and the
    // paths they cite are checked against this checkout.
    judge: async ({ provider, spec }: { provider: string; spec: { manifestoPath: string; manifestoRevision: string } }, context: { heartbeat: () => Promise<void> }) => {
      mac.judged.push(provider);
      const read = readManifesto(readFileSync(spec.manifestoPath, "utf8"));
      if (!read || read.revision !== spec.manifestoRevision) return { error: "Manifesto differs", reason: "manifesto_mismatch" };
      mac.clock += 25_000; await context.heartbeat();
      const answer = readAnswer(JSON.stringify({ criteria: read.criteria.map((item: { id: string }, index: number) => ({ id: item.id,
        verdict: mac.verdicts[provider][index], reason: provider + " on " + item.id, evidence: mac.paths.map(path => ({ path, lines: "1-20", note: "Read here" })) })),
        overall: "achieved", gaps: ["A return is not reconciled yet"], nextCheck: "Post a supplier return and reconcile it." }), read.criteria, screened);
      return { criteria: read.criteria, answer: checkEvidence(answer, (path: string) => existsSync(path)) };
    } });
  const later = async () => { mac.clock += 61_000; return client.tick(); };

  // The Mac plans without an agent. HQ and the Mac agree on the digest. Nothing is judged before both approvals.
  await client.tick();
  const parked = await view(queued.goal);
  assert.deepEqual([parked.state, parked.parked, parked.proposedBy], ["awaiting_plan_approval", true, device.id]);
  assert.deepEqual(parked.plan, assessPlan(stored.packet.spec, { builders: ["claude", "codex"] }).plan);
  assert.deepEqual(readAssessPlan(parked.plan), { kind: "assess", format: "threadflo-hq-mac/assess/1", component, manifestoPath: manifesto.path,
    manifestoRevision: manifesto.revision, base: baseline, judge: "claude", second: "codex", limits: { starts: "2", minutes: "10" },
    boundary: parked.plan.boundary, unavailable: [] });
  assert.equal(parked.planSha256, planDigest(stored.packet.spec, parked.plan));
  await later(); await later();
  assert.deepEqual([mac.judged.length, mac.dialogs.length], [0, 0]);
  await assert.rejects(founderControl(app, founder, { action: "approve_plan", goal: queued.goal, planSha256: "0".repeat(64) }), code("stale_plan"));
  // HQ approved, the Mac declined: nothing is judged, and the item can be queued again.
  await founderControl(app, founder, { action: "approve_plan", goal: queued.goal, planSha256: parked.planSha256 });
  mac.answer = false;
  await later();
  assert.deepEqual([(await view(queued.goal)).state, (await view(queued.goal)).reason, mac.judged.length, mac.dialogs.length], ["failed", "mac_declined", 0, 1]);
  assert.equal(mac.dialogs[0].assess, true);
  assert.deepEqual((await workerOverview(app, null)).verdicts, []);

  // Both approvals: two judges, and a verdict. The founder's approval alone never starts them.
  mac.answer = true;
  mac.verdicts.codex = ["met", "not_met", "met"];
  const second = await queueAssessment(app, cofounder, component, pin);
  await client.tick();
  await founderControl(app, cofounder, { action: "approve_plan", goal: second.goal, planSha256: (await view(second.goal)).planSha256 });
  await later();
  const done = await view(second.goal);
  assert.deepEqual([done.state, done.macApproved, mac.judged, mac.built], ["awaiting_delivery", true, ["claude", "codex"], 0]);
  assert.equal(done.candidate.verdict, "human_review");
  const verdict = readVerdict(done.candidate)!;
  assert.deepEqual([verdict.component, verdict.manifestoRevision, verdict.base, verdict.judges, verdict.overall, verdict.met, verdict.total, verdict.level],
    [component, manifesto.revision, baseline, ["claude", "codex"], "not_yet", 2, 3, 4]);
  // The judges disagreed on D2: unclear, with both reasons.
  assert.deepEqual(verdict.criteria.map(item => [item.id, item.verdict]), [["D1", "met"], ["D2", "unclear"], ["D3", "met"]]);
  assert.deepEqual(verdict.criteria[1].judged, [{ judge: "claude", verdict: "met", reason: "claude on D2" }, { judge: "codex", verdict: "not_met", reason: "codex on D2" }]);
  assert.deepEqual(verdict.criteria[0].evidence, [{ path: "lib/living-map/manifesto.ts", lines: "1-20", note: "Read here" }]);
  assert.equal(verdictStale(verdict, manifesto.revision), false);
  assert.equal(verdictStale(verdict, "f".repeat(64)), true);
  assert.deepEqual(await finishedVerdict(app, second.goal), verdict);
  await assert.rejects(finishedVerdict(app, queued.goal), code("invalid_transition"));
  // The list carries a summary for every item. The full verdict comes only for the item asked for.
  const summary = (await workerOverview(app, null)).verdicts;
  assert.deepEqual(summary.map(item => [item.component, item.goal, item.overall, item.met, item.total, item.level, "criteria" in item]),
    [[component, second.goal, "not_yet", 2, 3, 4, false]]);
  assert.deepEqual((await workerOverview(app, null, component)).verdicts[0].criteria, verdict.criteria);
  assert.equal("criteria" in (await workerOverview(app, null, "module:sales")).verdicts[0], false);
  await assert.rejects(workerOverview(app, null, "x' OR 1=1"), code("invalid_command", 400));

  // "Use as suggested rating": the existing proposal path, submitted for approval, never approved by itself.
  const registry = projectComponentRegistry(baseline, () => null);
  const ledger = <T>(run: Parameters<typeof withPostgresLedger<T>>[2]) => withPostgresLedger(app, true, run);
  const published = () => withPostgresLedger(app, false, store => publishedAssessments(store, { id: founder, founder: true }, registry));
  // HQ knows the co-founder from their visits to Today: they join the new session and can approve there.
  await withPostgresLedger(app, true, store => store.saveVisit(cofounder, "Co-founder", new Date().toISOString()));
  const proposed = await proposeFromVerdict(app, founder, second.goal, registry, ledger);
  assert.equal(proposed.status, "awaiting_approval");
  assert.deepEqual(await withPostgresLedger(app, false, store => { const made = store.session(proposed.sessionId)!;
    return [made.creator, made.participants, made.components, made.writable, made.title]; }), [founder, [cofounder], [component], [component], "Rating for Purchase"]);
  const decision = await withPostgresLedger(app, false, store => store.decision(proposed.decisionId)!);
  assert.deepEqual([decision.status, decision.sessionId, decision.author, decision.approval, decision.authority], ["awaiting_approval", proposed.sessionId, founder, null, null]);
  assert.deepEqual(decision.assessment, { item: component, goal: itemGoal(registry.components.find(item => item.id === component)!), score: 4, fixture: false,
    milestone: "Post a supplier return and reconcile it." });
  assert.match(decision.rationale, /^Agent verdict, not a founder's judgement\. Claude Code and Codex judged this item at commit 111111111111 against manifesto revision [0-9a-f]{12}: 2 of 3 criteria met \(D2 unclear\)\. Suggested level 4, Close to goal\./);
  assert.deepEqual(decision.evidence, [`https://github.com/Mady356/threadflo/blob/${baseline}/docs/manifesto/module/purchase.md`,
    `https://github.com/Mady356/threadflo/blob/${baseline}/lib/living-map/manifesto.ts#L1-L20`]);
  // No rating is published by the verdict or by the proposal.
  assert.deepEqual(await published(), {});
  // Pressing the button again records nothing new.
  assert.deepEqual(await proposeFromVerdict(app, cofounder, second.goal, registry, ledger), { ...proposed });
  assert.equal((await withPostgresLedger(app, false, store => store.decisions(proposed.sessionId))).length, 1);
  // A founder approves the exact revision, exactly as for any assessment. Only then is it the item's rating.
  await withPostgresLedger(app, true, (store, goals) => sessionCommand(store, goals, { id: cofounder, founder: true }, registry, { action: "approve",
    key: randomUUID(), session: proposed.sessionId, version: store.session(proposed.sessionId)!.version, input: { id: proposed.decisionId, version: 2 } }));
  assert.deepEqual([(await published())[component].assessment.score, (await published())[component].id], [4, proposed.decisionId]);

  // Achieved needs every criterion met by both judges. The next verdict replaces the last one in the list.
  mac.verdicts.codex = ["met", "met", "met"];
  const third = await queueAssessment(app, founder, component, pin);
  await client.tick();
  await founderControl(app, founder, { action: "approve_plan", goal: third.goal, planSha256: (await view(third.goal)).planSha256 });
  await later();
  assert.deepEqual((await workerOverview(app, null)).verdicts.map(item => [item.goal, item.overall, item.met, item.level]), [[third.goal, "achieved", 3, 5]]);
  // A cited path that is not in the checkout proves nothing: every "met" falls to unclear.
  mac.paths = ["lib/living-map/not-a-file.ts"];
  const fourth = await queueAssessment(app, founder, component, pin);
  await client.tick();
  await founderControl(app, founder, { action: "approve_plan", goal: fourth.goal, planSha256: (await view(fourth.goal)).planSha256 });
  await later();
  const unproven = readVerdict((await view(fourth.goal)).candidate)!;
  assert.deepEqual([unproven.overall, unproven.met, unproven.level, unproven.dropped, unproven.criteria.map(item => item.verdict)],
    ["not_yet", 0, 1, 6, ["unclear", "unclear", "unclear"]]);
  // A founder discards a verdict by cancelling its job. The one before it is the latest again.
  await founderControl(app, founder, { action: "cancel", goal: fourth.goal });
  assert.deepEqual((await workerOverview(app, null)).verdicts.map(item => item.goal), [third.goal]);
  // A receipt that claims more than its criteria show is recounted, and one about another item is ignored.
  const forged = wire(done.candidate);
  forged.receipt.overall = "achieved"; forged.receipt.met = 3;
  assert.deepEqual([readVerdict(forged)!.overall, readVerdict(forged)!.met], ["not_yet", 2]);
  await admin.query("UPDATE threadflo_hq.worker_jobs SET candidate=jsonb_set(candidate::jsonb, '{receipt,component}', '\"module:sales\"')::json WHERE goal=$1", [third.goal]);
  assert.deepEqual((await workerOverview(app, null)).verdicts, []);
  await assert.rejects(proposeFromVerdict(app, founder, third.goal, registry, ledger), code("invalid_transition"));
  // The schema is the one migration 003 made: no column, table or constraint was added for judge jobs.
  const { rows: columns } = await admin.query(`SELECT string_agg(column_name, ',' ORDER BY ordinal_position) AS names FROM information_schema.columns
    WHERE table_schema='threadflo_hq' AND table_name='worker_jobs'`);
  assert.equal(columns[0].names, "goal,packet,repository,state,control,control_by,fence,worker,lease_expires_at,stalled_at,plan,plan_sha256,approved_plan_sha256,approved_by,approved_at,proposed_by,any_device,candidate,reason,queued_by,queued_at,updated_at");
});

// An open model in the cloud, through the real queue. The plan names the service and model that receive the simple
// tasks; HQ stores exactly that plan and both approvals cover its digest. The run's usage arrives in the receipt and as
// one event, and the founder view can total it. A free tier at its limit is planned around, or stops the job plainly.
test("a plan with cloud-built tasks round-trips both approvals with its service named, and usage reaches the founder view", async t => {
  const host = process.env.THREADFLO_HQ_TEST_SOCKET;
  const options = { host, database: "postgres", port: 56771 };
  const admin = new Pool(options);
  const app = new Pool({ ...options, user: "threadflo_hq_runtime" });
  const top = mkdtempSync(join(tmpdir(), "hq-mac-cloud-"));
  t.after(async () => { await app.end(); await admin.end(); rmSync(top, { recursive: true, force: true }); });
  const founder = randomUUID();
  const repository = "https://github.com/Mady356/threadflo.git";
  const baseline = "1".repeat(40);
  const drill = readFileSync(new URL("../hq-mac/drill.txt", import.meta.url), "utf8").trim();
  // The first task stays hard; the other two are simple.
  const objective = drill.replace(/^(Checks: .*)$/gm, "$1\nDifficulty: simple").replace("Difficulty: simple\n", "");
  const enrolled = await enrolDevice(app, { code: (await createEnrolment(app, founder)).code, name: "Cloud Mac" });
  const device = await authenticateWorker(app, `Bearer ${enrolled.accessToken}`);
  const wire = <T>(value: T): T => JSON.parse(JSON.stringify(value));
  const call = async (route: string, body: Record<string, unknown>) => {
    const input = wire(body);
    if (route === "claim") return wire({ job: await claimJob(app, device, input.repository) });
    if (route === "heartbeat") return wire(await heartbeat(app, device, input));
    if (route === "report") return wire(await report(app, device, input));
    if (route === "result") return wire(await recordResult(app, device, input));
    throw new Error("unknown route");
  };
  const dir = join(top, "private"), root = join(top, "sessions");
  mkdirSync(dir); mkdirSync(root);
  type Dialog = { planSha256: string; plan: { openModel?: { backend: string; model: string } } };
  const mac = { clock: Date.now(), starts: 0, routings: [] as unknown[], dialogs: [] as Dialog[], during: null as null | (() => Promise<void> | void),
    out: {} as Record<string, { until: number | null }> };
  const patch = "diff --git a/hq-checks/available-v5.mjs b/hq-checks/available-v5.mjs\n+SYNTHETIC\n";
  // What the real runner saves: one run per component with a ledger entry per agent start.
  const groups = [{ id: randomUUID(), component: "module:inventory", offset: 0 }, { id: randomUUID(), component: "module:purchase", offset: 2 }];
  const at = (task: number, provider: string, role: string, ms: number, usage?: object) =>
    ({ task, provider, role, started: 0, finished: ms, spawned: 0, exited: ms, outcome: "review", ...(usage ? { usage } : {}) });
  const runs = [{ id: groups[0].id, ledger: [at(1, "claude", "build", 60_000, { input: 1000, output: 200, usd: 0.03 }), at(1, "codex", "review", 20_000, { input: 500, output: 40 }),
    at(2, "cloud", "build", 90_000, { input: 2000, output: 600 }), at(2, "codex", "review", 15_000)] },
  { id: groups[1].id, ledger: [at(1, "cloud", "build", 30_000), at(1, "claude", "review", 12_000, { input: 300, output: 30 })] }];
  let evidence: unknown[] = [];
  let client: { tick: () => Promise<string>; exhausted: (entry: { provider: string; until?: number }) => void; lease: { goal: string; fence: number } | null };
  const objectives = {
    prepare: async (_text: string, _id: unknown, routing: unknown) => { mac.routings.push(routing);
      return { token: randomUUID(), preview: "Synthetic preview", jobs: [{ id: randomUUID(), component: "module:inventory", request: "Synthetic request" }], count: 3 }; },
    defer() {}, stop() {},
    async start(_token: string, _repairs: boolean, run: { heartbeat: (s: object) => Promise<void> }) {
      mac.starts++;
      const id = randomUUID(), session = randomUUID(), place = join(root, session, "task-2", "round-0");
      mkdirSync(join(root, `objective-${id}`));
      const save = (status: string) => writeFileSync(join(root, `objective-${id}`, "objective.json"),
        JSON.stringify({ id, status, plan: { base: baseline, groups }, combined: { tree: "c".repeat(40) }, runs }));
      // Like the real runner: a run that is stopped saves what ran and returns it.
      try { for (let beat = 0; beat < 2; beat++) { mac.clock += 25_000; await mac.during?.(); await run.heartbeat({}); } }
      catch { save("Stopped"); return { complete: false, id, message: "Stopped", starts: 6 }; }
      mkdirSync(place, { recursive: true }); writeFileSync(join(place, "draft.patch"), patch);
      save("Founder review");
      evidence = [{ session, component: "module:inventory", state: "review", cases: 3, staticOnly: 0, rounds: [{ task: 2, round: 0,
        files: ["hq-checks/reserved-v5.mjs"], builder: "cloud", reviewer: "codex", verdict: "pass", tests: "passed",
        sha256: createHash("sha256").update(patch).digest("hex") }] }];
      return { complete: true, id, message: "Founder review", starts: 6 };
    },
  };
  client = macWorker({ dir, root, repository, call, objectives,
    confirm: async (request: Dialog) => { mac.dialogs.push(request); return true; },
    local: { revision: () => baseline, hasSpace: () => true },
    receipts: () => ({ claude: { status: "Passed" }, codex: { status: "Passed" }, cloud: { status: "Passed" } }),
    agents: () => ({ claude: "ready", codex: "ready", cloud: "ready" }),
    team: () => ({ builders: ["claude", "codex"], planner: "codex", openModel: "openrouter", localModel: "qwen2.5-coder:32b", openrouterModel: "qwen/qwen3-coder:free" }),
    usage: () => mac.out, evidence: () => evidence, now: () => mac.clock, pause: async (ms: number) => { mac.clock += ms; } });
  const queue = async () => {
    const goal = randomUUID();
    const spec = { objective, priority: "normal", baseline, repository, ref: baseline, policy: "offline-internal-v1" };
    await queueJob(app, founder, goal, { goal, spec, knowledge: { session: randomUUID(), pinned: { components: ["module:inventory", "module:purchase"] } } });
    return goal;
  };
  const view = async (goal: string) => (await workerOverview(app, goal)).jobs.find(job => job.goal === goal);
  const later = async () => { mac.clock += 61_000; return client.tick(); };
  const openModel = { backend: "openrouter", model: "qwen/qwen3-coder:free" };

  // The plan HQ stores names the builder as cloud, the service and the model, and a subscription reviewer for each task.
  const first = await queue();
  await client.tick();
  const parked = await view(first);
  assert.deepEqual(parked.plan.tasks.map((task: { difficulty: string; builder: string; reviewer: string }) => [task.difficulty, task.builder, task.reviewer]),
    [["hard", "claude", "codex"], ["simple", "cloud", "codex"], ["simple", "cloud", "claude"]]);
  assert.deepEqual([parked.plan.openModel, parked.plan.limits.cloudCorrections, parked.plan.limits.cloudMinutes, parked.plan.limits.maxStarts],
    [openModel, "1", "10", "14"]);
  // What a founder reads on the job page before approving.
  const shown = readPlan(parked.plan);
  assert.equal(shown?.kind === "plan" && sentTo(shown), "Simple tasks are sent to OpenRouter (qwen/qwen3-coder:free). Free tiers may log prompts.");
  assert.equal(shown?.kind === "plan" && taskAgents(shown.tasks[1], shown), "Open model on OpenRouter (qwen/qwen3-coder:free) · reviewed by Codex");
  // The server's digest of the stored plan is the Mac's digest of the plan it sent: the approval covers the service and model.
  const spec = (await admin.query("SELECT packet FROM threadflo_hq.worker_jobs WHERE goal=$1", [first])).rows[0].packet.spec;
  assert.equal(parked.planSha256, planDigest(spec, parked.plan));
  assert.notEqual(planDigest(spec, { ...parked.plan, openModel: { ...openModel, model: "other/model:free" } }), parked.planSha256);
  await later(); await later();
  assert.deepEqual([mac.starts, mac.dialogs.length], [0, 0]);
  await founderControl(app, founder, { action: "approve_plan", goal: first, planSha256: parked.planSha256 });
  // While the Mac holds the job: HQ refuses any event that carries something shaped like an API key, so one can never be stored.
  const key = "sk-or-v1-" + "0123456789abcdef".repeat(3);
  mac.during = async () => { mac.during = null;
    await assert.rejects(report(app, device, { ...client.lease!, events: [{ seq: 900, kind: "usage", details: { note: key } }] }), code("invalid_command", 400)); };
  await later();
  const done = await view(first);
  assert.deepEqual([done.state, done.macApproved, mac.starts, mac.dialogs.length], ["awaiting_delivery", true, 1, 1]);
  // The Mac dialog was given the same plan and digest HQ approved, service and model included.
  assert.deepEqual([mac.dialogs[0].planSha256, mac.dialogs[0].plan.openModel], [parked.planSha256, openModel]);
  assert.deepEqual(mac.routings.at(-1), parked.plan.tasks.map((task: { builder: string; reviewer: string }) => ({ builder: task.builder, reviewer: task.reviewer })));

  // Usage: in the stored receipt, and the same summary as one event recorded before the result.
  const used = done.candidate.receipt.usage;
  assert.deepEqual(used.rows.map((row: Record<string, unknown>) => [row.task, row.role, row.provider, row.model, row.tier, row.starts, row.seconds, row.input, row.output]), [
    [1, "builder", "claude", null, "subscription", 1, 60, 1000, 200], [1, "reviewer", "codex", null, "subscription", 1, 20, 500, 40],
    [2, "builder", "cloud", "qwen/qwen3-coder:free", "cloud-free", 1, 90, 2000, 600], [2, "reviewer", "codex", null, "subscription", 1, 15, null, null],
    [3, "builder", "cloud", "qwen/qwen3-coder:free", "cloud-free", 1, 30, null, null], [3, "reviewer", "claude", null, "subscription", 1, 12, 300, 30]]);
  assert.deepEqual(used.totals, { starts: 6, seconds: 227, input: 3800, output: 870, reported: 4, usdEstimate: 0.03 });
  const history = await workerOverview(app, first);
  assert.deepEqual(history.events.filter(event => event.kind === "usage").map(event => event.details), [used]);
  assert.ok(!JSON.stringify([done, history.events]).includes("SYNTHETIC") && !JSON.stringify([done, history.events]).includes(key));
  // The founder list (no goal) already carries what Work needs for a job's totals and the "This week" card.
  const listed = (await workerOverview(app, null)).jobs;
  const row = listed.find(job => job.goal === first)!;
  assert.deepEqual(jobUsage(row)?.totals, { starts: 6, seconds: 227, input: 3800, output: 870, reported: 4, usdEstimate: 0.03 });
  const week = weekUsage(listed.filter(job => job.goal === first), Date.now() + 1000)!;
  assert.deepEqual([week.jobs, week.seconds, week.tokens], [1, 227, 4670]);
  assert.deepEqual(week.agents.map(agent => [agent.provider, agent.tier, agent.seconds, agent.tokens]),
    [["cloud", "cloud-free", 120, 2600], ["claude", "subscription", 72, 1530], ["codex", "subscription", 35, 540]]);

  // The free tier is at its limit when the next job is planned: its simple tasks go to the subscriptions, and the plan says so.
  mac.out = { cloud: { until: null } };
  const second = await queue();
  await client.tick();
  const around = await view(second);
  assert.deepEqual(around.plan.tasks.map((task: { builder: string; reviewer: string }) => [task.builder, task.reviewer]), [["claude", "codex"], ["codex", "claude"], ["claude", "codex"]]);
  assert.deepEqual([around.plan.unavailable, around.plan.openModel], [["cloud"], undefined]);
  // A founder cancels it instead. The Mac notices at its next check and stops waiting. Nothing ran.
  await founderControl(app, founder, { action: "cancel", goal: second });
  assert.match(await later(), /no longer waiting/);
  assert.equal(mac.starts, 1);
  mac.out = {};

  // The limit is reached during a run: the job fails, one event says the cloud model and until when, and the usage so far is kept.
  const third = await queue();
  await client.tick();
  await founderControl(app, founder, { action: "approve_plan", goal: third, planSha256: (await view(third)).planSha256 });
  const until = mac.clock + 3_600_000;
  mac.during = () => { mac.during = null; client.exhausted({ provider: "cloud", until }); };
  await later();
  const stopped = await workerOverview(app, third);
  const job = stopped.jobs.find(item => item.goal === third)!;
  assert.deepEqual([job.state, job.reason, mac.starts], ["failed", "provider_exhausted", 2]);
  assert.deepEqual(stopped.events.filter(event => event.kind === "provider_exhausted").map(event => event.details),
    [{ provider: "cloud", until: new Date(until).toISOString() }]);
  assert.equal(jobUsage(job, stopped.events)?.totals.starts, 6);
});

// Steward jobs through the real queue: no migration, the same plan digest and both approvals, a simulated check on the
// Mac, and a report HQ reads again. The evaluation check is compared with the last run HQ recorded and nothing else.
test("a steward job is queued without a migration, takes both approvals, and its report changes nothing but the job", async t => {
  const host = process.env.THREADFLO_HQ_TEST_SOCKET;
  const options = { host, database: "postgres", port: 56771 };
  const admin = new Pool(options);
  const app = new Pool({ ...options, user: "threadflo_hq_runtime" });
  const top = mkdtempSync(join(tmpdir(), "hq-mac-steward-"));
  t.after(async () => { await app.end(); await admin.end(); rmSync(top, { recursive: true, force: true }); });
  const founder = randomUUID(), cofounder = randomUUID();
  const repository = "https://github.com/Mady356/threadflo.git";
  const baseline = "1".repeat(40);
  const pin = { repository, baseline };
  const untouched = async () => (await admin.query(`SELECT (SELECT count(*) FROM threadflo_hq.worker_jobs WHERE packet->>'kind' IS DISTINCT FROM 'steward')::int AS others,
    (SELECT coalesce(max(updated_at), 'epoch') FROM threadflo_hq.worker_jobs WHERE packet->>'kind' IS DISTINCT FROM 'steward') AS latest`)).rows[0];
  const before = await untouched();

  // The packet is fixed by HQ: one of four checks at the deployed commit. Nothing else can be asked for.
  await assert.rejects(queueSteward(app, founder, "scan", pin), code("invalid_command", 400));
  await assert.rejects(queueSteward(app, founder, { agent: "stack-librarian" }, pin), code("invalid_command", 400));
  await assert.rejects(queueSteward(app, founder, "stack-librarian", { repository, baseline: null }), code("baseline_configuration_required", 503));
  assert.equal((await admin.query("SELECT count(*)::int AS n FROM threadflo_hq.worker_jobs WHERE packet->>'kind'='steward'")).rows[0].n, 0);
  const queued = await queueSteward(app, founder, "stack-librarian", pin);
  assert.match(queued.goal, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  const packetOf = async (goal: string) => (await admin.query("SELECT packet, repository, queued_by, state FROM threadflo_hq.worker_jobs WHERE goal=$1", [goal])).rows[0];
  const stored = await packetOf(queued.goal);
  assert.deepEqual(stored.packet, { goal: queued.goal, kind: "steward",
    spec: { objective: stored.packet.spec.objective, priority: "normal", baseline, repository, ref: baseline, policy: "read-only-steward-v1", agent: "stack-librarian" },
    knowledge: { pinned: { components: [] } } });
  assert.deepEqual(stored.packet, stewardPacket(queued.goal, "stack-librarian", pin));
  assert.match(stored.packet.spec.objective, /^Check pull request stacks\nRead only\. No agent or model starts\./);
  assert.deepEqual([stored.repository, stored.queued_by, stored.state], [repository, founder, "queued"]);
  // One open job for a check. Another check can be queued beside it.
  await assert.rejects(queueSteward(app, cofounder, "stack-librarian", pin), code("already_queued"));
  // Every founder reads a steward job: it belongs to the repository, not to a session.
  assert.deepEqual(await stewardGoals(app, [queued.goal, randomUUID()]), [queued.goal]);
  const view = async (goal: string) => (await workerOverview(app, goal)).jobs.find(job => job.goal === goal);
  const listed = await view(queued.goal);
  assert.deepEqual([listed.title, listed.kind, listed.steward, listed.assess], ["Check pull request stacks", "steward", { agent: "stack-librarian", baseline }, null]);
  assert.ok(!("packet" in listed) && !("objective" in listed));
  assert.ok((await workerOverview(app, null)).jobs.filter(job => job.kind !== "steward").every(job => job.steward === null));

  const enrolled = await enrolDevice(app, { code: (await createEnrolment(app, founder)).code, name: "Steward Mac" });
  const device = await authenticateWorker(app, `Bearer ${enrolled.accessToken}`);
  const wire = <T>(value: T): T => JSON.parse(JSON.stringify(value));
  const call = async (route: string, body: Record<string, unknown>) => {
    const input = wire(body);
    if (route === "claim") return wire({ job: await claimJob(app, device, input.repository) });
    if (route === "heartbeat") return wire(await heartbeat(app, device, input));
    if (route === "report") return wire(await report(app, device, input));
    if (route === "result") return wire(await recordResult(app, device, input));
    throw new Error("unknown route");
  };
  const dir = join(top, "private"), root = join(top, "sessions");
  mkdirSync(dir); mkdirSync(root);
  const scores = JSON.parse(readFileSync("fixtures/agents/evaluation-steward/baseline-report.json", "utf8"));
  const mac = { clock: Date.now(), dialogs: [] as { planSha256: string; steward?: boolean }[], answer: true, ran: [] as string[], started: 0, gh: "",
    rows: [{ tone: "attention", title: "#7 · stale base", detail: "Base moved. Mail ops@example.com", ref: "pull/7" }, { tone: "info", title: "#6 · closed contained in merge", detail: "Closed.", ref: "pull/6" },
      { tone: "unverified", title: "#5 · review unknown", detail: "", ref: "https://example.com/" }] as unknown[] };
  const never = async () => { mac.started++; throw new Error("A steward job starts no agent."); };
  const client = macWorker({ dir, root, repository, call, objectives: { prepare: never, start: never, defer() {}, stop() {} },
    confirm: async (request: { planSha256: string }) => { mac.dialogs.push(request); return mac.answer; },
    local: { revision: () => baseline, hasSpace: () => true }, receipts: () => ({ claude: { status: "Passed" }, codex: { status: "Passed" } }),
    now: () => mac.clock, pause: async (ms: number) => { mac.clock += ms; }, planner: never, judge: never,
    // The check, standing in for steward-run.mjs. The evaluation check is the real engine on a recorded score report.
    steward: { ready: (agent: string) => ["release-steward", "stack-librarian"].includes(agent) ? mac.gh : "",
      run: async ({ agent, spec, ranAt }: { agent: string; spec: { history?: string[]; baseline: string }; ranAt: string }, context: { heartbeat: () => Promise<void> }) => {
        mac.ran.push(agent);
        mac.clock += 25_000; await context.heartbeat();
        if (agent !== "evaluation-steward") return { report: { headline: "2 open pull requests in 1 stack · 3 pull requests read", rows: mac.rows, caveats: ["One call failed"] } };
        const evaluation = EVALUATIONS[0];
        const result = stewardRun({ evaluation, adapter: "oracle", report: scores, historyText: (spec.history ?? []).join("\n"), sha: spec.baseline, recordedAt: ranAt });
        return { report: compactEvaluations([{ evaluation: evaluation.id, adapter: "oracle", role: "reference", result }]) };
      } } });
  const later = async () => { mac.clock += 61_000; return client.tick(); };
  const approveAndRun = async (goal: string, by = founder) => {
    await client.tick();
    await founderControl(app, by, { action: "approve_plan", goal, planSha256: (await view(goal)).planSha256 });
    return later();
  };

  // The Mac plans without an agent. HQ and the Mac agree on the digest. Nothing runs before both approvals.
  await client.tick();
  const parked = await view(queued.goal);
  assert.deepEqual([parked.state, parked.parked, parked.proposedBy], ["awaiting_plan_approval", true, device.id]);
  assert.deepEqual(parked.plan, stewardPlan(stored.packet.spec).plan);
  assert.deepEqual(readStewardPlan(parked.plan), { kind: "steward", format: "threadflo-hq-mac/steward/1", agent: "stack-librarian", base: baseline, source: "github",
    reads: parked.plan.reads, compares: null, limits: { starts: "0", minutes: "10" }, boundary: parked.plan.boundary });
  assert.equal(parked.planSha256, planDigest(stored.packet.spec, parked.plan));
  await later(); await later();
  assert.deepEqual([mac.ran.length, mac.dialogs.length], [0, 0]);
  await assert.rejects(founderControl(app, founder, { action: "approve_plan", goal: queued.goal, planSha256: "0".repeat(64) }), code("stale_plan"));
  // HQ approved, the Mac declined: nothing runs, and the check can be queued again.
  await founderControl(app, founder, { action: "approve_plan", goal: queued.goal, planSha256: parked.planSha256 });
  mac.answer = false;
  await later();
  assert.deepEqual([(await view(queued.goal)).state, (await view(queued.goal)).reason, mac.ran.length, mac.dialogs.length], ["failed", "mac_declined", 0, 1]);
  assert.equal(mac.dialogs[0].steward, true);

  // No gh on the Mac: a check that needs GitHub fails with a plain reason before any founder is asked to approve.
  mac.answer = true; mac.gh = "gh_not_signed_in";
  const blocked = await queueSteward(app, cofounder, "release-steward", pin);
  await client.tick();
  const refused = await view(blocked.goal);
  assert.deepEqual([refused.state, refused.reason, refused.plan, refused.planSha256, mac.dialogs.length], ["failed", "gh_not_signed_in", null, null, 1]);
  mac.gh = "";

  // Both approvals: one check, and a report. The founder's approval alone never runs it.
  const second = await queueSteward(app, cofounder, "stack-librarian", pin);
  await client.tick();
  await founderControl(app, cofounder, { action: "approve_plan", goal: second.goal, planSha256: (await view(second.goal)).planSha256 });
  assert.equal(mac.ran.length, 0);
  assert.equal(await later(), "HQ job · report recorded · nothing was changed");
  const done = await view(second.goal);
  assert.deepEqual([done.state, done.macApproved, mac.ran, mac.started, done.candidate.verdict], ["awaiting_delivery", true, ["stack-librarian"], 0, "human_review"]);
  const read = readStewardReport(done.candidate, done.steward)!;
  assert.deepEqual([read.agent, read.base, read.headline, read.caveats], ["stack-librarian", baseline, "2 open pull requests in 1 stack · 3 pull requests read", ["One call failed"]]);
  // The e-mail address never left the Mac, and the link that was not a pull request or a compare is not a link.
  assert.deepEqual(read.rows, [{ tone: "attention", title: "#7 · stale base", detail: "", href: "https://github.com/Mady356/threadflo/pull/7" },
    { tone: "info", title: "#6 · closed contained in merge", detail: "Closed.", href: "https://github.com/Mady356/threadflo/pull/6" },
    { tone: "unverified", title: "#5 · review unknown", detail: "", href: null }]);
  assert.deepEqual([read.tally, read.withheld, stewardTallyText(read)], [{ attention: 1, unverified: 1, info: 1, ok: 0 }, 1, "1 needs attention · 1 not verified · 1 for information"]);
  assert.ok(!JSON.stringify(done.candidate).includes("example.com"));
  // The receipt is read against the job's own packet: it is not a report for another check or another commit.
  assert.equal(readStewardReport(done.candidate, { agent: "release-steward", baseline }), null);
  assert.equal(readStewardReport(done.candidate, { agent: "stack-librarian", baseline: "2".repeat(40) }), null);
  // It is not a verdict either: nothing reaches the map's ratings.
  assert.deepEqual((await workerOverview(app, null)).verdicts.filter(verdict => verdict.goal === second.goal), []);

  // Evaluations: the first run has nothing to compare with. HQ keeps its score line in the job's result only.
  const first = await queueSteward(app, founder, "evaluation-steward", pin);
  assert.equal("history" in (await packetOf(first.goal)).packet.spec, false);
  await approveAndRun(first.goal);
  const firstJob = await view(first.goal);
  assert.equal(firstJob.plan.compares, "0");
  const firstReport = readStewardReport(firstJob.candidate, firstJob.steward)!;
  assert.match(firstReport.rows[0].title, /first recorded run$/);
  assert.equal(firstReport.history.length, 1);
  assert.deepEqual(reusableHistory(firstReport.history, baseline), firstReport.history);
  // A line about another commit, an unregistered adapter, or one that is not a record is never handed to the next run.
  const record = JSON.parse(firstReport.history[0]);
  assert.deepEqual(reusableHistory(firstReport.history, "2".repeat(40)), []);
  assert.deepEqual(reusableHistory([JSON.stringify({ ...record, adapter: "scripts/evil.mjs" }), JSON.stringify({ ...record, evaluationId: "other" }), "{}", "not json",
    firstReport.history[0] + "\n" + firstReport.history[0]], baseline), []);
  // The next run is pinned to the earlier score: it is in the packet, so both approvals cover it.
  const next = await queueSteward(app, cofounder, "evaluation-steward", pin);
  assert.deepEqual((await packetOf(next.goal)).packet.spec.history, firstReport.history);
  await approveAndRun(next.goal, cofounder);
  const nextJob = await view(next.goal);
  assert.equal(nextJob.plan.compares, "1");
  const nextReport = readStewardReport(nextJob.candidate, nextJob.steward)!;
  assert.deepEqual([nextReport.rows[0].tone, nextReport.rows[0].title.split(" · ").at(-1)], ["ok", "unchanged"]);
  assert.ok(!/accuracy|readiness/i.test(JSON.stringify(nextReport)));
  // A founder discards both reports by cancelling their jobs. The run after that starts without a baseline again.
  for (const goal of [first.goal, next.goal]) await founderControl(app, founder, { action: "cancel", goal });
  const fresh = await queueSteward(app, founder, "evaluation-steward", pin);
  assert.equal("history" in (await packetOf(fresh.goal)).packet.spec, false);
  await founderControl(app, founder, { action: "cancel", goal: fresh.goal });

  // Nothing but steward job rows changed, and the schema is the one migration 003 made.
  assert.deepEqual(await untouched(), before);
  const { rows: columns } = await admin.query(`SELECT string_agg(column_name, ',' ORDER BY ordinal_position) AS names FROM information_schema.columns
    WHERE table_schema='threadflo_hq' AND table_name='worker_jobs'`);
  assert.equal(columns[0].names, "goal,packet,repository,state,control,control_by,fence,worker,lease_expires_at,stalled_at,plan,plan_sha256,approved_plan_sha256,approved_by,approved_at,proposed_by,any_device,candidate,reason,queued_by,queued_at,updated_at");
  assert.equal(mac.started, 0);
});

// Notifications ride beside the queue, never inside it. 004 is applied by hand after this code ships, so the first half
// of this test runs without it.
test("founders are told once per event on the browsers they switched on, and the queue never depends on it", async t => {
  const host = process.env.THREADFLO_HQ_TEST_SOCKET;
  const options = { host, database: "postgres", port: 56771 };
  const admin = new Pool(options);
  const app = new Pool({ ...options, user: "threadflo_hq_runtime" });
  t.after(async () => { await app.end(); await admin.end(); });
  // A key pair made for this test and thrown away. The real one exists only in the founders' Vercel settings.
  const jwk = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ format: "jwk" });
  const config = pushConfig({ THREADFLO_HQ_PUSH_PRIVATE_KEY: jwk.d,
    THREADFLO_HQ_PUSH_PUBLIC_KEY: Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x!, "base64url"), Buffer.from(jwk.y!, "base64url")]).toString("base64url") },
    "https://hq.example.test")!;
  assert.ok(config);
  const browser = (service = "https://fcm.googleapis.com/fcm/send/"): PushTarget => {
    const keys = createECDH("prime256v1");
    keys.generateKeys();
    return { endpoint: service + randomUUID(), p256dh: keys.getPublicKey("base64url"), auth: randomBytes(16).toString("base64url") };
  };
  const mady = randomUUID(), advik = randomUUID();
  const laptop = browser(), phone = browser("https://web.push.apple.com/"), adviks = browser("https://updates.push.services.mozilla.com/wpush/v2/");
  const sent: { endpoint: string; message: { title: string; body: string; url: string; tag: string } }[] = [];
  let answer: PushOutcome | "throw" = "sent";
  const send = async (_config: unknown, target: PushTarget, payload: string): Promise<PushOutcome> => {
    sent.push({ endpoint: target.endpoint, message: JSON.parse(payload) });
    if (answer === "throw") throw new Error("push service down");
    return answer;
  };
  let readers = (founders: string[]) => founders;
  const deliver = (notice: WorkerNotice | null) => deliverNotice(app, notice!, { config, send, readers: founders => readers(founders) });
  const told = () => sent.splice(0).map(item => item.endpoint).sort();

  // Advik's Mac. Mady queues a job; the Mac proposes a plan.
  const enrolled = await enrolDevice(app, { code: (await createEnrolment(app, advik)).code, name: "Advik's MacBook" });
  const mac = await authenticateWorker(app, `Bearer ${enrolled.accessToken}`);
  const repository = "https://example.com/notify.git";
  const queue = async (objective: string) => {
    const goal = randomUUID();
    const spec = { repository, baseline: "f".repeat(40), objective };
    await queueJob(app, mady, goal, { goal, spec, knowledge: { session: randomUUID() } });
    return goal;
  };
  const propose = async (goal: string, plan: Record<string, unknown>) => {
    const claim = await claimJob(app, mac, repository);
    assert.equal(claim.goal, goal);
    const input = { goal, fence: claim.fence, state: "awaiting_plan_approval", plan, events: [{ seq: 0, kind: "plan_proposed", details: {} }] };
    return { fence: claim.fence as number, input, output: await report(app, mac, input) };
  };
  const goal = await queue("HQ V5: objective\nGoal: Receive 28 of 30 pieces\nPROMPT-BODY-STAYS-IN-HQ and its files");
  const proposed = await propose(goal, { tasks: ["PLAN-TEXT-STAYS-IN-HQ"] });
  const planReady = noticeFrom("report", proposed.input, proposed.output);
  assert.equal(planReady?.kind, "plan_ready");
  const digest = planReady!.key;

  // Before 004: HQ says notifications are not set up, sends nothing, and the queue above worked regardless.
  assert.equal((await admin.query("SELECT to_regclass('threadflo_hq.push_subscriptions') AS found")).rows[0].found, null);
  assert.deepEqual(await pushStatus(app, mady, config), { state: "unstored", publicKey: null, devices: [] });
  assert.deepEqual(await pushStatus(app, mady, null), { state: "unset", publicKey: null, devices: [] });
  await assert.rejects(savePushSubscription(app, mady, laptop, config), { code: "push_unstored" });
  await assert.rejects(removePushSubscription(app, mady, laptop.endpoint), { code: "push_unstored" });
  await assert.rejects(testPush(app, mady, laptop.endpoint, { config, send }), { code: "push_unstored" });
  assert.deepEqual(await deliver(planReady), { outcome: "unstored", sent: 0, failed: 0, removed: 0 });
  assert.equal(sent.length, 0);

  // 004 is additive and can be run again.
  const migration = await readFile(new URL("../supabase/hq/004_notifications.sql", import.meta.url), "utf8");
  const before = (await admin.query("SELECT count(*)::int AS jobs FROM threadflo_hq.worker_jobs")).rows[0].jobs;
  await admin.query(migration);
  await admin.query(migration);
  assert.equal((await admin.query("SELECT count(*)::int AS jobs FROM threadflo_hq.worker_jobs")).rows[0].jobs, before);
  for (const role of ["anon", "authenticated", "service_role"]) {
    const client = await admin.connect();
    try {
      await client.query(`SET ROLE ${role}`);
      await assert.rejects(client.query("SELECT endpoint FROM threadflo_hq.push_subscriptions"), { code: "42501" });
      await assert.rejects(client.query("SELECT goal FROM threadflo_hq.worker_notices"), { code: "42501" });
    } finally { await client.query("RESET ROLE"); client.release(); }
  }
  // Without the keys nothing is stored and nothing is sent, whatever the database holds.
  await assert.rejects(savePushSubscription(app, mady, laptop, null), { code: "push_unset" });
  assert.deepEqual(await deliverNotice(app, planReady!, { config: null, send, readers }), { outcome: "unset", sent: 0, failed: 0, removed: 0 });
  await assert.rejects(testPush(app, mady, laptop.endpoint, { config: null, send }), { code: "push_unset" });

  // "Notify me on this device": Mady on a laptop and a phone, Advik on one browser.
  assert.deepEqual(await savePushSubscription(app, mady, laptop, config), { state: "ready", publicKey: config.publicKey, devices: [endpointHash(laptop.endpoint)] });
  assert.deepEqual((await savePushSubscription(app, mady, phone, config)).devices, [laptop, phone].map(item => endpointHash(item.endpoint)));
  await savePushSubscription(app, advik, adviks, config);
  await savePushSubscription(app, mady, laptop, config);
  assert.equal((await pushStatus(app, mady, config)).devices.length, 2);
  assert.deepEqual((await pushStatus(app, advik, config)).devices, [endpointHash(adviks.endpoint)]);
  for (const bad of [{ ...laptop, endpoint: "https://hq.example.test/steal" }, { ...laptop, auth: "short" }, null, "x"]) {
    await assert.rejects(savePushSubscription(app, mady, bad, config), { code: "invalid_subscription" });
  }
  // The stored row can be replaced or removed, never pointed at another address.
  await assert.rejects(app.query("UPDATE threadflo_hq.push_subscriptions SET endpoint='https://example.test/x'"), { code: "42501" });

  // 1. A plan waits for approval: both founders, on every device they switched on. Sent once, however often it is retried.
  assert.deepEqual(await deliver(planReady), { outcome: "sent", sent: 3, failed: 0, removed: 0 });
  assert.deepEqual(sent[0].message, { title: "Plan to approve", body: "Receive 28 of 30 pieces · from Advik's MacBook",
    url: "/internal/control-room/map?area=work&job=" + goal, tag: "hq-job-" + goal });
  assert.ok(!JSON.stringify(sent).includes("STAYS-IN-HQ"));
  assert.deepEqual(told(), [laptop, phone, adviks].map(item => item.endpoint).sort());
  assert.equal((await deliver(planReady)).outcome, "duplicate");
  // The Mac's request is retried after a lost answer: the same plan, the same fingerprint, no second notification.
  const retried = await report(app, mac, { ...proposed.input, events: [] });
  assert.deepEqual(noticeFrom("report", proposed.input, retried), planReady);
  assert.equal((await deliver(noticeFrom("report", proposed.input, retried))).outcome, "duplicate");
  assert.equal(sent.length, 0);
  // A different plan has a different fingerprint and needs a new approval, so it is announced.
  const replaced = await report(app, mac, { ...proposed.input, plan: { tasks: ["second plan"] }, events: [] });
  const replacement = noticeFrom("report", proposed.input, replaced)!;
  assert.notEqual(replacement.key, digest);
  // Two servers handle the same event at once: exactly one sends.
  const raced = await Promise.all([deliver(replacement), deliver(replacement), deliver(replacement)]);
  assert.deepEqual(raced.map(item => item.outcome).sort(), ["duplicate", "duplicate", "sent"]);
  assert.equal(told().length, 3);

  // A second job, proposed before anything is approved (an approved plan is claimed ahead of the queue).
  const own = await queue("Goal: Advik's own job");
  const ownPlan = await propose(own, { tasks: ["own"] });

  // 2. Mady approves: Advik, whose Mac it is, is told to confirm. Mady is not told about her own approval.
  const approval = { action: "approve_plan", goal, planSha256: replacement.key };
  const confirm = noticeFrom("founder", approval, await founderControl(app, mady, approval), mady);
  assert.equal((await deliver(confirm)).sent, 1);
  assert.equal(sent[0].message.title, "Confirm on Advik's MacBook");
  assert.deepEqual(told(), [adviks.endpoint]);
  assert.equal((await deliver(noticeFrom("founder", approval, await founderControl(app, mady, approval), mady))).outcome, "duplicate");
  // Had Advik approved the plan from his own Mac, nobody would be interrupted.
  const ownApproval = { action: "approve_plan", goal: own, planSha256: (ownPlan.output as { planSha256: string }).planSha256 };
  assert.deepEqual(await deliver(noticeFrom("founder", ownApproval, await founderControl(app, advik, ownApproval), advik)), { outcome: "nobody", sent: 0, failed: 0, removed: 0 });
  assert.equal(sent.length, 0);

  // 3. The Mac confirms, runs and records a result: both founders are told once.
  const claim = await claimJob(app, mac, repository);
  assert.equal(claim.goal, goal);
  const held = { goal, fence: claim.fence };
  const confirmed = { ...held, events: [{ seq: 0, kind: "mac_approved", details: { planSha256: replacement.key } }] };
  assert.equal(noticeFrom("report", confirmed, await report(app, mac, confirmed)), null);
  assert.equal(noticeFrom("report", { ...held, state: "running" }, await report(app, mac, { ...held, state: "running" })), null);
  const result = { ...held, candidate: { artifactSha256: "a".repeat(64), verificationKey: "b".repeat(64), verdict: "ready", receipt: { tests: { summary: "1 passed" } } } };
  const finished = noticeFrom("result", result, await recordResult(app, mac, result));
  assert.deepEqual(finished, { kind: "result", goal, key: String(claim.fence) });
  // A founder who cannot read the job (not in its session) hears nothing about it.
  readers = founders => founders.filter(founder => founder === mady);
  assert.equal((await deliver(finished)).sent, 2);
  assert.deepEqual(sent[0].message, { title: "Result ready", body: "Receive 28 of 30 pieces", url: "/internal/control-room/map?area=work&job=" + goal, tag: "hq-job-" + goal });
  assert.deepEqual(told(), [laptop.endpoint, phone.endpoint].sort());
  readers = founders => founders;
  assert.equal((await deliver(finished)).outcome, "duplicate");
  // The Mac retries the result after a lost answer: the queue refuses it, so there is nothing to announce.
  await assert.rejects(recordResult(app, mac, result), code("stale_claim"));

  // 4. A job stops because an agent ran out of tokens. One notification, and it says so.
  const ownClaim = await claimJob(app, mac, repository);
  assert.equal(ownClaim.goal, own);
  const failure = { goal: own, fence: ownClaim.fence, state: "failed", reason: "provider_exhausted",
    events: [{ seq: 0, kind: "provider_exhausted", details: { provider: "claude" } }] };
  const spent = noticeFrom("report", failure, await report(app, mac, failure));
  // A push service that is down, or one that throws, costs the notification and nothing else.
  answer = "failed";
  assert.deepEqual(await deliver(spent), { outcome: "sent", sent: 0, failed: 3, removed: 0 });
  assert.deepEqual(sent[0].message, { title: "Out of tokens · job stopped", body: "Advik's own job · on Advik's MacBook",
    url: "/internal/control-room/map?area=work&job=" + own, tag: "hq-job-" + own });
  sent.length = 0;
  assert.equal((await deliver(spent)).outcome, "duplicate");
  answer = "throw";
  const third = await queue("Fix /Users/mady/threadflo/lib/secret.ts and sk-" + "a".repeat(30));
  const thirdPlan = await propose(third, { tasks: ["third"] });
  const leaky = noticeFrom("report", thirdPlan.input, thirdPlan.output);
  assert.deepEqual(await deliver(leaky), { outcome: "sent", sent: 0, failed: 3, removed: 0 });
  // A title that looks like a path or a key never leaves HQ.
  assert.equal(sent[0].message.body, "An HQ job · from Advik's MacBook");
  assert.ok(!/Users|sk-|secret/.test(JSON.stringify(sent)));
  sent.length = 0;
  // A job a person declined at the Mac: that Mac's founder is not told what he just did.
  const thirdApproval = { action: "approve_plan", goal: third, planSha256: leaky!.key };
  await founderControl(app, mady, thirdApproval);
  const thirdClaim = await claimJob(app, mac, repository);
  const declined = { goal: third, fence: thirdClaim.fence, state: "failed", reason: "mac_declined" };
  answer = "sent";
  assert.equal((await deliver(noticeFrom("report", declined, await report(app, mac, declined)))).sent, 2);
  assert.equal(sent[0].message.title, "Job stopped");
  assert.deepEqual(told(), [laptop.endpoint, phone.endpoint].sort());

  // A browser whose subscription has expired is forgotten the first time its push service says so.
  const fourth = await queue("Goal: Fourth job");
  const fourthPlan = await propose(fourth, { tasks: ["fourth"] });
  const gone = async (_config: unknown, target: PushTarget): Promise<PushOutcome> => target.endpoint === phone.endpoint ? "gone" : "sent";
  assert.deepEqual(await deliverNotice(app, noticeFrom("report", fourthPlan.input, fourthPlan.output)!, { config, send: gone, readers }),
    { outcome: "sent", sent: 2, failed: 0, removed: 1 });
  assert.deepEqual((await pushStatus(app, mady, config)).devices, [endpointHash(laptop.endpoint)]);
  // A notice about a job that does not exist is dropped without a row.
  assert.equal((await deliver({ kind: "result", goal: randomUUID(), key: "1" })).outcome, "unknown_job");
  // The record of what was sent cannot be rewritten or removed by the app.
  await assert.rejects(app.query("UPDATE threadflo_hq.worker_notices SET key='0'"), { code: "42501" });
  await assert.rejects(app.query("DELETE FROM threadflo_hq.worker_notices"), { code: "42501" });
  assert.equal((await admin.query("SELECT count(*)::int AS notices FROM threadflo_hq.worker_notices")).rows[0].notices, 9);

  // "Send a test" goes to the founder's own browser only.
  assert.deepEqual(await testPush(app, mady, laptop.endpoint, { config, send }), { sent: true, gone: false });
  assert.deepEqual(sent.splice(0).map(item => [item.endpoint, item.message.body]), [[laptop.endpoint, "Notifications are on for this device."]]);
  await assert.rejects(testPush(app, mady, adviks.endpoint, { config, send }), { code: "unknown_subscription" });
  assert.equal(sent.length, 0);
  // "Turn off" removes only the founder's own device. The same browser signing in as the other founder moves to them.
  assert.equal((await removePushSubscription(app, mady, adviks.endpoint)).devices.length, 1);
  assert.equal((await pushStatus(app, advik, config)).devices.length, 1);
  await savePushSubscription(app, advik, laptop, config);
  assert.deepEqual((await pushStatus(app, mady, config)).devices, []);
  assert.equal((await pushStatus(app, advik, config)).devices.length, 2);
  assert.deepEqual((await removePushSubscription(app, advik, laptop.endpoint)).devices, [endpointHash(adviks.endpoint)]);
  // At most eight devices each: the oldest drops off.
  const many = Array.from({ length: 9 }, () => browser());
  for (const item of many) await savePushSubscription(app, mady, item, config);
  assert.deepEqual((await pushStatus(app, mady, config)).devices, many.slice(1).map(item => endpointHash(item.endpoint)));
});

test("Slack: posted once per notice, signed messages kept once and filed, and nothing breaks before migration 005", async t => {
  const host = process.env.THREADFLO_HQ_TEST_SOCKET;
  const options = { host, database: "postgres", port: 56771 };
  const admin = new Pool(options);
  const app = new Pool({ ...options, user: "threadflo_hq_runtime" });
  t.after(async () => { await app.end(); await admin.end(); });
  const origin = "https://hq.example.test";
  // Settings made for this test and thrown away. Slack itself is a local fake: nothing here reaches slack.com.
  const config = slackConfig({ THREADFLO_HQ_SLACK_BOT_TOKEN: "xoxb-" + randomBytes(12).toString("hex"), THREADFLO_HQ_SLACK_SIGNING_SECRET: randomBytes(16).toString("hex"),
    THREADFLO_HQ_SLACK_CHANNEL_ID: "C0HQFOUNDERS", THREADFLO_HQ_SLACK_TEAM_ID: "T0THREADFLO" }, origin)!;
  assert.ok(config);
  const posts: Record<string, unknown>[] = [];
  let slackAnswer: "ok" | "refuse" | "throw" = "ok";
  let postCount = 0;
  const slack: SlackSend = async (method, body) => {
    if (method === "users.info") return { ok: true, user: { name: "mady", profile: { display_name: body.user === "U0MADY" ? "Mady" : "", real_name: "Advik H" } } };
    posts.push(body);
    if (slackAnswer === "throw") throw new Error("slack down");
    if (slackAnswer === "refuse") return null;
    return { ok: true, channel: config.channel, ts: "17663" + String(10000 + ++postCount).padStart(5, "0") + ".000100" };
  };
  const mady = randomUUID(), advik = randomUUID();
  const channel = (over: Partial<SlackChannel> = {}): SlackChannel => ({ config, send: slack, founders: [mady, advik], ...over });
  const everyone = (founders: string[]) => founders;
  // Every query the app makes, so the "not applied" path can show it never puts an error in the database log.
  const failures: unknown[] = [];
  const watched = new Proxy(app, { get(target, key) {
    if (key === "query") return (...args: Parameters<Pool["query"]>) => (target.query as (...input: unknown[]) => Promise<unknown>)(...args)
      .catch((error: unknown) => { failures.push(error); throw error; });
    const value = Reflect.get(target, key);
    return typeof value === "function" ? value.bind(target) : value;
  } }) as Pool;

  const enrolled = await enrolDevice(app, { code: (await createEnrolment(app, advik)).code, name: "Advik's Mac mini" });
  const mac = await authenticateWorker(app, `Bearer ${enrolled.accessToken}`);
  const repository = "https://example.com/slack.git";
  const queue = async (objective: string) => {
    const goal = randomUUID();
    const spec = { repository, baseline: "f".repeat(40), objective };
    await queueJob(app, mady, goal, { goal, spec, knowledge: { session: randomUUID() } });
    return goal;
  };
  const propose = async (goal: string, plan: Record<string, unknown>) => {
    const claim = await claimJob(app, mac, repository);
    assert.equal(claim.goal, goal);
    const input = { goal, fence: claim.fence, state: "awaiting_plan_approval", plan, events: [] };
    return noticeFrom("report", input, await report(app, mac, input))!;
  };
  const items: MatchItem[] = [{ id: "module:purchase", names: ["Purchase"] }, { id: "workflow:purchase.orders", names: ["Purchase Orders"] }];
  const tasks: (() => Promise<unknown>)[] = [];
  let next = 0;
  const event = (fields: Record<string, unknown>, eventId = "Ev" + randomBytes(5).toString("hex").toUpperCase()) => ({ type: "event_callback", team_id: config.team,
    event_id: eventId, event: { type: "message", channel: config.channel, channel_type: "channel", user: "U0MADY", ts: String(1766311200 + ++next) + ".000100",
      text: "hello", ...fields } });
  const signed = (db: Pool, body: unknown) => {
    const raw = JSON.stringify(body), timestamp = String(Math.floor(Date.now() / 1000));
    const signature = "v0=" + createHmac("sha256", config.signingSecret).update(`v0:${timestamp}:${raw}`).digest("hex");
    return answerSlackEvent(db, config, raw, { timestamp, signature }, { items: () => items, send: slack, later: task => { tasks.push(task); } });
  };
  const goal = await queue("HQ V5: objective\nGoal: Fix the purchase flow\nPROMPT-BODY-STAYS-IN-HQ");
  const first = await propose(goal, { tasks: ["PLAN-TEXT-STAYS-IN-HQ"] });

  // Before 005: "not set up", nothing posted, events answered 200 so Slack keeps the subscription, and no failed query.
  assert.equal((await admin.query("SELECT to_regclass('threadflo_hq.slack_messages') AS found")).rows[0].found, null);
  assert.deepEqual(await slackView(watched, {}, { config }), { state: "unstored", missing: [],
    channelUrl: "https://slack.com/app_redirect?team=T0THREADFLO&channel=C0HQFOUNDERS", messages: [] });
  assert.deepEqual(await slackView(watched, {}, { config: null, env: {} }), { state: "unset", missing: [...slackVariables], channelUrl: null, messages: [] });
  assert.deepEqual(await deliverNotice(watched, first, { config: null, readers: everyone, slack: channel() }),
    { outcome: "unset", sent: 0, failed: 0, removed: 0, slack: "unstored" });
  assert.equal(posts.length, 0);
  assert.deepEqual(await signed(watched, event({ text: "module:purchase before the table" })), { status: 200, body: { ok: true, outcome: "unstored" } });
  await assert.rejects(fileSlackMessage(watched, mady, { ts: "1766311200.000100", target: "dismiss" }, config), { code: "slack_unstored" });
  assert.deepEqual(failures, []);
  // Without the settings nothing is posted and the notice is not even claimed.
  assert.deepEqual(await deliverNotice(app, first, { config: null, readers: everyone, slack: channel({ config: null }) }),
    { outcome: "unset", sent: 0, failed: 0, removed: 0, slack: "unset" });

  // 005 is additive and can be run again. Only the app's login can use it, and not to rewrite history.
  const migration = await readFile(new URL("../supabase/hq/005_slack.sql", import.meta.url), "utf8");
  const jobs = (await admin.query("SELECT count(*)::int AS jobs FROM threadflo_hq.worker_jobs")).rows[0].jobs;
  await admin.query(migration);
  await admin.query(migration);
  assert.equal((await admin.query("SELECT count(*)::int AS jobs FROM threadflo_hq.worker_jobs")).rows[0].jobs, jobs);
  for (const role of ["anon", "authenticated", "service_role"]) {
    const client = await admin.connect();
    try {
      await client.query(`SET ROLE ${role}`);
      for (const table of ["slack_messages", "slack_events", "slack_posts"]) await assert.rejects(client.query(`SELECT 1 FROM threadflo_hq.${table}`), { code: "42501" });
    } finally { await client.query("RESET ROLE"); client.release(); }
  }

  // Posting: the first plan's notice was already claimed above, so it is never posted. A new plan is posted once.
  assert.equal((await deliverNotice(app, first, { config: null, readers: everyone, slack: channel() })).slack, "skipped");
  const secondGoal = await queue("Goal: Purchase Orders screen\nPROMPT-BODY-STAYS-IN-HQ");
  const second = { goal: secondGoal, notice: await propose(secondGoal, { tasks: ["second"] }) };
  const raced = await Promise.all([1, 2, 3].map(() => deliverNotice(app, second.notice, { config: null, readers: everyone, slack: channel() })));
  assert.deepEqual(raced.map(item => item.slack).sort(), ["posted", "skipped", "skipped"]);
  assert.equal(posts.length, 1);
  assert.deepEqual(posts[0], { channel: config.channel, text: "Plan to approve: Purchase Orders screen", unfurl_links: false, unfurl_media: false,
    blocks: [{ type: "section", text: { type: "mrkdwn", text: `*Plan to approve*\nPurchase Orders screen\n<${origin}/internal/control-room/map?area=work&amp;job=${second.goal}|Open in HQ>` } }] });
  assert.ok(!JSON.stringify(posts).includes("STAYS-IN-HQ") && !JSON.stringify(posts).includes("Mac mini"));
  const { rows: [post] } = await admin.query("SELECT ts, goal, kind FROM threadflo_hq.slack_posts");
  assert.deepEqual({ goal: post.goal, kind: post.kind }, { goal: second.goal, kind: "plan_ready" });
  assert.equal((await deliverNotice(app, second.notice, { config: null, readers: everyone, slack: channel() })).slack, "skipped");
  posts.length = 0;

  // A Slack that refuses or is down costs the post and nothing else. A handoff not every founder can read is not named.
  const third = await queue("Goal: Third job title");
  const thirdNotice = await propose(third, { tasks: ["third"] });
  slackAnswer = "refuse";
  assert.equal((await deliverNotice(app, thirdNotice, { config: null, readers: founders => founders.filter(founder => founder === mady), slack: channel() })).slack, "failed");
  assert.equal((posts.pop() as { text: string }).text, "Plan to approve: An HQ job");
  slackAnswer = "throw";
  const fourth = await queue("Goal: Fourth job");
  assert.equal((await deliverNotice(app, await propose(fourth, { tasks: ["fourth"] }), { config: null, readers: everyone, slack: channel() })).slack, "failed");
  slackAnswer = "ok";
  posts.length = 0;
  assert.equal((await admin.query("SELECT count(*)::int AS n FROM threadflo_hq.slack_posts")).rows[0].n, 1);

  // Reading. A reply in the thread of HQ's post is filed under that job; Slack's retry of the same event changes nothing.
  const reply = event({ thread_ts: post.ts, text: "Approve after lunch?" });
  assert.deepEqual(await signed(app, reply), { status: 200, body: { ok: true, outcome: "stored" } });
  assert.deepEqual(await signed(app, reply), { status: 200, body: { ok: true, outcome: "duplicate" } });
  assert.deepEqual(await signed(app, { ...reply, event_id: "EvRETRYSAMEMSG" }), { status: 200, body: { ok: true, outcome: "duplicate" } });
  assert.equal((await admin.query("SELECT count(*)::int AS n FROM threadflo_hq.slack_messages")).rows[0].n, 1);
  // The author's name is looked up once, after the answer.
  assert.equal(tasks.length, 1);
  await tasks.splice(0)[0]();
  // A link to a job on this HQ; a link to a job that does not exist; an item by id; an item by its full name; nothing.
  await signed(app, event({ text: `see <${origin}/internal/control-room/map?area=work&amp;job=${third}|this>` }));
  await signed(app, event({ text: `see <${origin}/internal/control-room/map?area=work&amp;job=${randomUUID()}|this>` }));
  await signed(app, event({ text: "module:purchase is slow on phones" }));
  await signed(app, event({ user: "U0ADVIK", text: "the purchase orders list needs a filter" }));
  const lunch = event({ user: "U0ADVIK", text: "lunch?" });
  await signed(app, lunch);
  // Mady's name is already known, so her messages need no lookup. Advik's two messages arrived before his was known.
  assert.equal(tasks.length, 2);
  await Promise.all(tasks.splice(0).map(task => task()));
  // Private-looking text is withheld; bots, other channels and direct messages are not kept at all.
  await signed(app, event({ text: "the key is sk-" + "a".repeat(30) }));
  for (const ignored of [event({ bot_id: "B0HQ", text: "module:purchase" }), event({ channel: "C0ELSEWHERE", text: "module:purchase" }),
    event({ channel_type: "im", text: "module:purchase" }), event({ subtype: "channel_join" })]) {
    assert.equal((await signed(app, ignored)).body.ignored !== undefined, true);
  }
  const rows = (await admin.query(`SELECT text, withheld, user_name, goal, component, filed_by, filed_reason FROM threadflo_hq.slack_messages ORDER BY posted_at`)).rows;
  assert.deepEqual(rows, [
    { text: "Approve after lunch?", withheld: false, user_name: "Mady", goal: second.goal, component: null, filed_by: "auto", filed_reason: "is a reply to HQ’s post about this job" },
    { text: `see <${origin}/internal/control-room/map?area=work&amp;job=${third}|this>`, withheld: false, user_name: "Mady", goal: third, component: null, filed_by: "auto", filed_reason: "links to this job" },
    { text: `see <${origin}/internal/control-room/map?area=work&amp;job=${rows[2].text.match(/job=([0-9a-f-]{36})/)![1]}|this>`, withheld: false, user_name: "Mady", goal: null, component: null, filed_by: null, filed_reason: null },
    { text: "module:purchase is slow on phones", withheld: false, user_name: "Mady", goal: null, component: "module:purchase", filed_by: "auto", filed_reason: "names module:purchase" },
    { text: "the purchase orders list needs a filter", withheld: false, user_name: "Advik H", goal: null, component: "workflow:purchase.orders", filed_by: "auto", filed_reason: "names “Purchase Orders”" },
    { text: "lunch?", withheld: false, user_name: "Advik H", goal: null, component: null, filed_by: null, filed_reason: null },
    { text: null, withheld: true, user_name: "Mady", goal: null, component: null, filed_by: null, filed_reason: null },
  ]);
  // A simple edit replaces the words.
  const edited = event({ subtype: "message_changed", user: undefined, message: { user: "U0ADVIK", ts: lunch.event.ts, text: "lunch at 2?", edited: { user: "U0ADVIK", ts: lunch.event.ts } } });
  assert.equal((await signed(app, edited)).body.outcome, "edited");

  // What founders see: per job, per item, and on Today the latest filed and the unfiled.
  const jobView = await slackView(app, { goal: second.goal }, { config });
  assert.deepEqual(jobView.messages.map(item => item.text), ["Approve after lunch?"]);
  assert.equal(jobView.messages[0].permalink, "https://slack.com/archives/C0HQFOUNDERS/p" + reply.event.ts.replace(".", ""));
  assert.deepEqual((await slackView(app, { component: "module:purchase" }, { config })).messages.map(item => item.text), ["module:purchase is slow on phones"]);
  const today = await slackView(app, {}, { config });
  assert.equal(today.messages.length, 7);
  const unfiled = today.messages.filter(item => !item.goal && !item.component);
  assert.deepEqual(unfiled.map(item => item.text), [null, "lunch at 2?", unfiled[2].text]);
  assert.equal(unfiled[0].withheld, true);
  assert.equal(unfiled[1].edited, true);

  // A founder files by hand, hides one, and moves a wrong match back to Unfiled.
  await fileSlackMessage(app, mady, { ts: unfiled[1].ts, target: "attach", component: "module:purchase" }, config);
  await fileSlackMessage(app, mady, { ts: unfiled[0].ts, target: "dismiss" }, config);
  await fileSlackMessage(app, advik, { ts: jobView.messages[0].ts, target: "unfile" }, config);
  const after = await slackView(app, {}, { config });
  assert.deepEqual(after.messages.filter(item => !item.goal && !item.component).map(item => item.text).sort(), [unfiled[2].text, "Approve after lunch?"].sort());
  const purchase = await slackView(app, { component: "module:purchase" }, { config });
  assert.deepEqual(purchase.messages.map(item => [item.text, item.filedBy]), [["lunch at 2?", "founder"], ["module:purchase is slow on phones", "auto"]]);
  await assert.rejects(fileSlackMessage(app, mady, { ts: "1700000000.000001", target: "dismiss" }, config), { code: "unknown_message" });
  await assert.rejects(fileSlackMessage(app, mady, { ts: "bad", target: "dismiss" }, config), { code: "invalid_command" });
  await assert.rejects(fileSlackMessage(app, mady, { ts: unfiled[2].ts, target: "attach" }, config), { code: "invalid_command" });
  await assert.rejects(fileSlackMessage(app, mady, { ts: unfiled[2].ts, target: "dismiss" }, null), { code: "slack_unset" });

  // The app cannot delete a message, move it to another author or channel, or rewrite what was handled or posted.
  await assert.rejects(app.query("DELETE FROM threadflo_hq.slack_messages"), { code: "42501" });
  await assert.rejects(app.query("UPDATE threadflo_hq.slack_messages SET user_id='U0OTHER'"), { code: "42501" });
  await assert.rejects(app.query("UPDATE threadflo_hq.slack_messages SET channel='C0OTHER1'"), { code: "42501" });
  await assert.rejects(app.query("DELETE FROM threadflo_hq.slack_events"), { code: "42501" });
  await assert.rejects(app.query("UPDATE threadflo_hq.slack_posts SET goal=goal"), { code: "42501" });
  // Withheld text cannot come back by accident: the table refuses a withheld row with words in it.
  await assert.rejects(app.query("UPDATE threadflo_hq.slack_messages SET text='x' WHERE withheld"), { code: "23514" });
});

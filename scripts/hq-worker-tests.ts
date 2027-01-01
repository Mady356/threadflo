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
import { answerSlackCommand, answerSlackInteraction, deleteNote, editNote, noteGoals, notePacket, notesView, queueNoteJob, slackFounders,
  type NotesOptions, type NotesSend, type Understand } from "../lib/living-map/hq-slack-notes";
import { deleteEntry, forgetLogisticsStored, logisticsView, saveEntry } from "../lib/living-map/hq-logistics";
import { settingsStatus } from "../lib/living-map/hq-logistics-settings";
import { deleteFile, filesFromChatsStored, filesView, finishUpload, forgetFilesStored, insertSlackFile, openFile, saveFile, slackFileKept, startChatUpload, startUpload, storedFile } from "../lib/living-map/hq-files";
import type { FilesStorage } from "../lib/living-map/hq-files-storage";
import { jobDelivery } from "../lib/living-map/hq-delivery";
import { noticeMessage } from "../lib/living-map/hq-notify";
import { addTodo, backfillNoteTodos, deleteTodo, editTodo, forgetTodosStored, todoFromNote, todosView } from "../lib/living-map/hq-todos";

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
  assert.deepEqual([parked.plan.localModel, parked.plan.limits.localCorrections, parked.plan.limits.maxStarts], ["qwen2.5-coder:32b", "1", "22"]);
  // The server's digest of the stored plan is the Mac's digest of the plan it sent.
  const spec = (await admin.query("SELECT packet FROM threadflo_hq.worker_jobs WHERE goal=$1", [first])).rows[0].packet.spec;
  assert.equal(parked.planSha256, planDigest(spec, parked.plan));
  await founderControl(app, founder, { action: "approve_plan", goal: first, planSha256: parked.planSha256 });
  await later();
  const done = await view(first);
  assert.deepEqual([done.state, done.macApproved, mac.starts], ["awaiting_delivery", true, 1]);
  assert.deepEqual(mac.routings.at(-1), parked.plan.tasks.map((task: { builder: string; reviewer: string; backup?: string }) => ({ builder: task.builder, reviewer: task.reviewer, ...(task.backup ? { backup: task.backup } : {}) })));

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
    [openModel, "1", "10", "22"]);
  // What a founder reads on the job page before approving.
  const shown = readPlan(parked.plan);
  assert.equal(shown?.kind === "plan" && sentTo(shown), "Simple tasks are sent to OpenRouter (qwen/qwen3-coder:free). Free tiers may log prompts.");
  assert.equal(shown?.kind === "plan" && taskAgents(shown.tasks[1], shown), "Open model on OpenRouter (qwen/qwen3-coder:free), then Claude Code if it cannot finish · reviewed by Codex");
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
  assert.deepEqual(mac.routings.at(-1), parked.plan.tasks.map((task: { builder: string; reviewer: string; backup?: string }) => ({ builder: task.builder, reviewer: task.reviewer, ...(task.backup ? { backup: task.backup } : {}) })));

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

  // The limit is reached during a run: the approved plan names who takes over, so the job goes on and records its result.
  const third = await queue();
  await client.tick();
  await founderControl(app, founder, { action: "approve_plan", goal: third, planSha256: (await view(third)).planSha256 });
  const until = mac.clock + 3_600_000;
  mac.during = () => { mac.during = null; client.exhausted({ provider: "cloud", until }); };
  await later();
  const stopped = await workerOverview(app, third);
  const job = stopped.jobs.find(item => item.goal === third)!;
  assert.deepEqual([job.state, job.reason, mac.starts], ["awaiting_delivery", null, 2]);
  assert.deepEqual(stopped.events.filter(event => event.kind === "provider_exhausted").map(event => event.details),
    []);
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

test("Slack notes: /hq and Send to HQ save once, understand once, fall back, stay private, and a job draft still needs both approvals", async t => {
  const host = process.env.THREADFLO_HQ_TEST_SOCKET;
  const options = { host, database: "postgres", port: 56771 };
  const admin = new Pool(options);
  const app = new Pool({ ...options, user: "threadflo_hq_runtime" });
  t.after(async () => { await app.end(); await admin.end(); });
  const origin = "https://hq.example.test";
  // Settings made for this test and thrown away. Slack and the AI Gateway are local fakes: nothing here leaves the machine.
  const config = slackConfig({ THREADFLO_HQ_SLACK_BOT_TOKEN: "xoxb-" + randomBytes(12).toString("hex"), THREADFLO_HQ_SLACK_SIGNING_SECRET: randomBytes(16).toString("hex"),
    THREADFLO_HQ_SLACK_CHANNEL_ID: "C0HQFOUNDERS", THREADFLO_HQ_SLACK_TEAM_ID: "T0THREADFLO" }, origin)!;
  const founders = slackFounders({ THREADFLO_HQ_SLACK_FOUNDERS: "U0MADY:mady,U0ADVIK:advik" })!;
  const items = [{ id: "module:purchase", name: "Purchase" }, { id: "workflow:purchase.receive", name: "Purchase receiving" }];
  const components = new Set(items.map(item => item.id));
  const failures: unknown[] = [];
  const watched = new Proxy(app, { get(target, key) {
    if (key === "query") return (...args: Parameters<Pool["query"]>) => (target.query as (...input: unknown[]) => Promise<unknown>)(...args)
      .catch((error: unknown) => { failures.push(error); throw error; });
    const value = Reflect.get(target, key);
    return typeof value === "function" ? value.bind(target) : value;
  } }) as Pool;

  // Slack: views.open, conversations.replies and chat.postMessage, recorded.
  const calls: [string, Record<string, unknown>][] = [];
  let thread: unknown[] = [];
  let posted = 0;
  const send: NotesSend = async (method, body) => {
    calls.push([method, body]);
    if (method === "conversations.replies") return { ok: true, messages: thread };
    if (method === "chat.postMessage") return { ok: true, ts: String(1766320000 + ++posted) + ".000100" };
    return { ok: true };
  };
  // The model: what it was given, and what it answers.
  const asked: { kind: string; founderText: string | null; lines: { who: string; text: string }[] }[] = [];
  let answer: (kind: string) => unknown = kind => ({ kind, summary: "Receive the indigo lot on Friday", detail: "Agreed in the channel.",
    component: "workflow:purchase.receive", owner: kind === "todo" ? "advik" : null, due: kind === "todo" ? "2026-12-26" : null, confidence: "high" });
  const understand: Understand = async input => { asked.push(input); return answer(input.kind); };
  const tasks: (() => Promise<unknown>)[] = [];
  const opts = (over: Partial<NotesOptions> = {}): NotesOptions => ({ founders, send, understand, items: () => items, later: task => { tasks.push(task); }, ...over });
  const signed = (answerFn: typeof answerSlackCommand, db: Pool, raw: string, over: Partial<NotesOptions> = {}) => {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = "v0=" + createHmac("sha256", config.signingSecret).update(`v0:${timestamp}:${raw}`).digest("hex");
    return answerFn(db, config, raw, { timestamp, signature }, opts(over));
  };
  let triggers = 0;
  const slash = (text: string, fields: Record<string, string> = {}) => new URLSearchParams({ team_id: config.team, channel_id: config.channel, user_id: "U0MADY",
    command: "/hq", text, trigger_id: "1334522460" + ++triggers + ".738474920.8088930838d88f008e0", ...fields }).toString();
  const payload = (value: Record<string, unknown>) => new URLSearchParams({ payload: JSON.stringify({ team: { id: config.team }, user: { id: "U0ADVIK" }, ...value }) }).toString();
  const submission = (viewId: string, kind: string, ts: string, th: string | null, note = "") => payload({ type: "view_submission",
    view: { id: viewId, callback_id: "hq_note", private_metadata: JSON.stringify({ c: config.channel, ts, th }),
      state: { values: { kind: { kind: { selected_option: { value: kind } } }, note: { note: { value: note } } } } } });
  const run = async () => { const pending = tasks.splice(0); for (const task of pending) await task(); return pending.length; };
  const row = async (where = "true") => (await admin.query(`SELECT * FROM threadflo_hq.slack_notes WHERE ${where} ORDER BY created_at DESC LIMIT 1`)).rows[0];

  // Before 006: the command says so, the shortcut's form says so, nothing is kept, and no query fails.
  assert.equal((await admin.query("SELECT to_regclass('threadflo_hq.slack_notes') AS found")).rows[0].found, null);
  assert.deepEqual(await signed(answerSlackCommand, watched, slash("decision ship friday")), { status: 200, body: { response_type: "ephemeral",
    text: "HQ isn’t set up for notes yet: its database is missing the notes table (migration 006)." } });
  const shortcut = payload({ type: "message_action", callback_id: "send_to_hq", trigger_id: "13345224609.738474920.abcdef", channel: { id: config.channel },
    message: { type: "message", user: "U0MADY", ts: "1766311300.000100", text: "receiving friday" } });
  assert.deepEqual(await signed(answerSlackInteraction, watched, shortcut), { status: 200, body: null });
  assert.match(JSON.stringify(calls.pop()), /migration 006/);
  assert.deepEqual(await signed(answerSlackInteraction, watched, submission("V0BEFORE006", "decision", "1766311300.000100", null)), { status: 200,
    body: { response_action: "errors", errors: { kind: "HQ isn’t set up for notes yet: its database is missing the notes table (migration 006)." } } });
  assert.deepEqual(await notesView(watched, {}, { ready: true, founders }), { state: "unstored", founders: ["mady", "advik"], notes: [] });
  assert.deepEqual(await notesView(watched, {}, { ready: false, founders }), { state: "unset", founders: ["mady", "advik"], notes: [] });
  await assert.rejects(editNote(watched, randomUUID(), { id: randomUUID(), summary: "x" }, { components, founders: ["mady"] }), { code: "notes_unstored" });
  assert.equal(tasks.length, 0);
  assert.deepEqual(failures, []);

  // 006 is additive and can be run again; only the app's login can use it, and it cannot delete a note or change who sent it.
  const migration = await readFile(new URL("../supabase/hq/006_slack_notes.sql", import.meta.url), "utf8");
  if (!(await admin.query("SELECT to_regclass('threadflo_hq.slack_messages') AS found")).rows[0].found) {
    await admin.query(await readFile(new URL("../supabase/hq/005_slack.sql", import.meta.url), "utf8"));
  }
  await admin.query(migration);
  await admin.query(migration);
  for (const role of ["anon", "authenticated", "service_role"]) {
    const client = await admin.connect();
    try {
      await client.query(`SET ROLE ${role}`);
      await assert.rejects(client.query("SELECT 1 FROM threadflo_hq.slack_notes"), { code: "42501" });
    } finally { await client.query("RESET ROLE"); client.release(); }
  }

  // /hq: founders only, saved at once with their words, a retry saves nothing new, then one model call and one reply.
  assert.equal((await signed(answerSlackCommand, app, slash("todo receive the lot", { user_id: "U0STRANGER" }))).body?.text, "Only the founders can send to HQ.");
  const todo = slash("todo Advik receives the indigo lot by Friday");
  assert.deepEqual(await signed(answerSlackCommand, app, todo), { status: 200, body: { response_type: "ephemeral",
    text: "Working on it… HQ will reply in the channel as a to-do." } });
  assert.deepEqual(await signed(answerSlackCommand, app, todo), { status: 200, body: { response_type: "ephemeral", text: "Already saved." } });
  assert.equal((await admin.query("SELECT count(*)::int AS n FROM threadflo_hq.slack_notes")).rows[0].n, 1);
  let saved = await row();
  assert.deepEqual([saved.kind, saved.source, saved.summary, saved.founder_text, saved.understood, saved.author_label, saved.ts],
    ["todo", "command", "Advik receives the indigo lot by Friday", "Advik receives the indigo lot by Friday", "pending", "mady", null]);
  assert.equal(await run(), 1);
  assert.deepEqual(asked.pop(), { kind: "todo", founderText: "Advik receives the indigo lot by Friday", lines: [] });
  saved = await row();
  assert.deepEqual([saved.summary, saved.component, saved.owner, saved.due.toISOString().slice(0, 10), saved.confidence, saved.understood],
    ["Receive the indigo lot on Friday", "workflow:purchase.receive", "advik", "2026-12-26", "high", "model"]);
  const [method, reply] = calls.pop()!;
  assert.equal(method, "chat.postMessage");
  assert.deepEqual(Object.keys(reply).sort(), ["channel", "text", "unfurl_links", "unfurl_media"]);
  assert.match(String(reply.text), /^Saved as a to-do on \*Purchase receiving\*: “Receive the indigo lot on Friday” · <https:\/\/hq\.example\.test\/internal\/control-room\/map\?component=workflow%3Apurchase\.receive/);
  assert.ok(!String(reply.text).includes("Agreed in the channel"));
  assert.equal(saved.permalink, "https://slack.com/archives/C0HQFOUNDERS/p" + saved.ack_ts.replace(".", ""));

  // The model unavailable, answering badly, or naming an item that does not exist: the founder's words, unfiled, and the reply says so.
  for (const broken of [() => null, (kind: string) => ({ kind, summary: "x", detail: null, component: "module:made-up", owner: null, due: null, confidence: "high" }),
    () => { throw new Error("gateway down"); }]) {
    answer = broken;
    await signed(answerSlackCommand, app, slash("question who pays for the dye"));
    await run();
    saved = await row();
    assert.deepEqual([saved.kind, saved.summary, saved.component, saved.understood], ["question", "who pays for the dye", null, "fallback"]);
    assert.match(String(calls.pop()![1].text), /^Saved as a question in Unfiled — pick where it belongs in HQ: “who pays for the dye”.*reader wasn’t available/s);
  }
  // No model at all (no key, no OIDC token): the same.
  await signed(answerSlackCommand, app, slash("decision no model today"), { understand: null });
  await run();
  assert.deepEqual([(await row()).understood, (await row()).summary], ["fallback", "no model today"]);
  assert.match(String(calls.pop()![1].text), /“no model today”.*reader wasn’t available/s);
  answer = kind => ({ kind, summary: "Pay the dyer on delivery", detail: null, component: "module:purchase", owner: null, due: null, confidence: "low" });

  // Private-looking words are neither kept nor sent to the model.
  const before = asked.length;
  await signed(answerSlackCommand, app, slash("decision use sk-" + "a".repeat(30) + " for the shop"));
  await run();
  saved = await row();
  assert.deepEqual([saved.founder_text, saved.withheld, saved.summary, saved.understood], [null, true, "A message from Slack", "fallback"]);
  assert.equal(asked.length, before);
  assert.match(String(calls.pop()![1].text), /reader wasn’t available/);

  // Send to HQ: the form, then the note from the message and its thread, bounded, without bots or private text.
  assert.deepEqual(await signed(answerSlackInteraction, app, shortcut), { status: 200, body: null });
  const [opened, form] = calls.pop()!;
  assert.equal(opened, "views.open");
  assert.equal((form.view as { callback_id: string }).callback_id, "hq_note");
  const ts = (n: number) => String(1766311000 + n) + ".000100";
  thread = [...Array.from({ length: 35 }, (_v, n) => ({ type: "message", user: n % 2 ? "U0MADY" : "U0ADVIK", ts: ts(n), text: "thread " + n })),
    { type: "message", bot_id: "B0HQ", user: "U0BOT", ts: ts(40), text: "Saved as a decision" },
    { type: "message", user: "U0ADVIK", ts: ts(41), text: "the token is ghp_" + "e".repeat(36) }];
  const submit = submission("V0SHORTCUT1", "decision", ts(3), ts(0), "pay on delivery");
  assert.deepEqual(await signed(answerSlackInteraction, app, submit), { status: 200, body: null });
  assert.deepEqual(await signed(answerSlackInteraction, app, submit), { status: 200, body: null });
  assert.equal((await admin.query("SELECT count(*)::int AS n FROM threadflo_hq.slack_notes WHERE source='shortcut'")).rows[0].n, 1);
  assert.equal(await run(), 1);
  assert.deepEqual(calls.shift(), ["conversations.replies", { channel: config.channel, ts: ts(0), limit: 200, inclusive: true }]);
  const given = asked.pop()!;
  assert.equal(given.lines.length, 30);
  assert.ok(given.lines.some(line => line.text === "thread 3"));
  assert.ok(!JSON.stringify(given).includes("Saved as") && !JSON.stringify(given).includes("ghp_"));
  assert.equal(given.founderText, "pay on delivery");
  saved = await row("source='shortcut'");
  assert.deepEqual([saved.kind, saved.summary, saved.component, saved.confidence, saved.withheld, saved.permalink],
    ["decision", "Pay the dyer on delivery", "module:purchase", "low", true, "https://slack.com/archives/C0HQFOUNDERS/p" + ts(3).replace(".", "")]);
  const [, threaded] = calls.pop()!;
  assert.equal(threaded.thread_ts, ts(0));
  assert.match(String(threaded.text), /^Saved as a decision on \*Purchase\* \(HQ wasn’t sure — check it in HQ\): “Pay the dyer on delivery”/);
  assert.match(String(threaded.text), /looked like a path or a key/);
  thread = [];

  // Founders in HQ: edit, re-file, close and delete. A late model answer never overwrites a founder's edit.
  const mady = randomUUID();
  const question = (await row("kind='question'")).id;
  await editNote(app, mady, { id: question, summary: "Who pays for the dye?", component: "module:purchase" }, { components, founders: ["mady", "advik"] });
  await editNote(app, mady, { id: question, status: "answered" }, { components, founders: ["mady", "advik"] });
  saved = await row(`id='${question}'`);
  assert.deepEqual([saved.summary, saved.component, saved.confidence, saved.status, saved.edited_by], ["Who pays for the dye?", "module:purchase", "high", "answered", mady]);
  const edit = (input: Record<string, unknown>) => editNote(app, mady, input, { components, founders: ["mady", "advik"] });
  await assert.rejects(edit({ id: question, status: "done" }), { code: "invalid_command" });
  await assert.rejects(edit({ id: question, owner: "mady" }), { code: "invalid_command" });
  await assert.rejects(edit({ id: question, component: "module:made-up" }), { code: "invalid_command" });
  await assert.rejects(edit({ id: question, summary: "see /Users/mady/x" }), { code: "private_text" });
  await assert.rejects(edit({ id: question }), { code: "invalid_command" });
  await assert.rejects(edit({ id: randomUUID(), summary: "x" }), { code: "unknown_note" });
  await signed(answerSlackCommand, app, slash("question late answer"));
  const late = (await row()).id;
  await edit({ id: late, summary: "Founder's own words" });
  await run();
  saved = await row(`id='${late}'`);
  assert.deepEqual([saved.summary, saved.understood], ["Founder's own words", "fallback"]);
  assert.match(String(calls.pop()![1].text), /“Founder's own words”/);
  await deleteNote(app, mady, late);
  await assert.rejects(deleteNote(app, mady, late), { code: "unknown_note" });
  assert.ok((await row(`id='${late}'`)).deleted_at);
  await assert.rejects(app.query("DELETE FROM threadflo_hq.slack_notes"), { code: "42501" });
  await assert.rejects(app.query("UPDATE threadflo_hq.slack_notes SET author_id='U0OTHER'"), { code: "42501" });
  await assert.rejects(app.query("UPDATE threadflo_hq.slack_notes SET founder_text='x'"), { code: "42501" });

  // What founders see: an item's notes, Today's open ones, and nothing deleted.
  const purchase = await notesView(app, { component: "module:purchase" }, { ready: true, founders });
  assert.deepEqual(purchase.notes.map(note => [note.kind, note.summary, note.status]).sort(),
    [["decision", "Pay the dyer on delivery", "open"], ["question", "Who pays for the dye?", "answered"]]);
  const today = await notesView(app, {}, { ready: true, founders });
  assert.ok(today.notes.every(note => note.id !== late));
  assert.ok(today.notes.some(note => note.kind === "todo" && note.owner === "advik" && note.due === "2026-12-26"));

  // A job draft: saved as a draft, queued only by a founder's click, through the normal queue, and it still needs both approvals.
  answer = kind => ({ kind, summary: "Show received counts on the receiving screen", detail: "Mady asked for it.", component: "workflow:purchase.receive",
    owner: null, due: null, confidence: "high" });
  await signed(answerSlackCommand, app, slash("job show received counts on receiving"));
  await run();
  calls.length = 0;
  const draft = (await row("kind='job'")).id;
  assert.equal((await admin.query("SELECT count(*)::int AS n FROM threadflo_hq.worker_jobs WHERE packet->>'kind'='note'")).rows[0].n, 0);
  const repository = "https://example.com/notes.git", baseline = "c".repeat(40);
  const pin = { repository, baseline, components };
  await assert.rejects(queueNoteJob(app, mady, { id: draft, objective: "x", component: "module:made-up" }, pin), { code: "item_required" });
  await assert.rejects(queueNoteJob(app, mady, { id: draft, objective: "use ghp_" + "f".repeat(36), component: "module:purchase" }, pin), { code: "private_text" });
  await assert.rejects(queueNoteJob(app, mady, { id: question, objective: "x", component: "module:purchase" }, pin), { code: "not_a_job" });
  await assert.rejects(queueNoteJob(app, mady, { id: draft, objective: "x", component: "module:purchase" }, { ...pin, baseline: null }), { code: "baseline_configuration_required" });
  const objective = "Show received counts on the receiving screen\n\nEdited by Mady before queueing.";
  // "Keep going until it works": only inside the caps, whatever a browser sends.
  const loop = { rounds: "3", hours: "2", until: ["test:zoho"] };
  for (const bad of [{ ...loop, rounds: "6" }, { ...loop, rounds: 3 }, { ...loop, hours: "24" }, { ...loop, until: ["test:release:runner"] }, { ...loop, approve: true }, [], "5"]) {
    await assert.rejects(queueNoteJob(app, mady, { id: draft, objective, component: "workflow:purchase.receive", loop: bad }, pin), { code: "invalid_loop" });
  }
  const queued = await queueNoteJob(app, mady, { id: draft, objective, component: "workflow:purchase.receive", loop }, pin);
  await assert.rejects(queueNoteJob(app, mady, { id: draft, objective, component: "workflow:purchase.receive" }, pin), { code: "already_queued" });
  const { rows: [job] } = await admin.query("SELECT packet, state, queued_by FROM threadflo_hq.worker_jobs WHERE goal=$1", [queued.goal]);
  assert.deepEqual(job.packet, notePacket(queued.goal, draft, objective, "workflow:purchase.receive", { repository, baseline }, loop));
  assert.ok(!("loop" in notePacket(queued.goal, draft, objective, "workflow:purchase.receive", { repository, baseline })));
  assert.deepEqual([job.state, job.queued_by], ["queued", mady]);
  assert.deepEqual(await noteGoals(app, [queued.goal, randomUUID()]), [queued.goal]);
  assert.equal((await row(`id='${draft}'`)).queued_goal, queued.goal);
  assert.deepEqual((await notesView(app, { goal: queued.goal }, { ready: true, founders })).notes.map(note => note.id), [draft]);
  const listed = (await workerOverview(app, null)).jobs.find(item => item.goal === queued.goal);
  assert.deepEqual([listed.kind, listed.title, listed.loop], ["note", "Show received counts on the receiving screen", loop]);
  // The Mac claims it and plans. Running needs the founder's approval of the exact plan, then a person's on the Mac.
  const enrolled = await enrolDevice(app, { code: (await createEnrolment(app, mady)).code, name: "Notes Mac" });
  const mac = await authenticateWorker(app, `Bearer ${enrolled.accessToken}`);
  const claim = (await claimJob(app, mac, repository))!;
  assert.equal(claim.goal, queued.goal);
  assert.deepEqual(claim.packet, job.packet);
  const held = { goal: queued.goal, fence: claim.fence };
  await assert.rejects(report(app, mac, { ...held, state: "running" }), { code: "approval_required" });
  const plan = { origin: "planned", prose: objective, objective: "HQ V5: objective\nGoal: Show received counts", loop: { ...loop, text: "In rounds." } };
  // A plan may repeat only as far as the founder asked.
  for (const more of [{ ...plan.loop, rounds: "5" }, { ...plan.loop, hours: "4" }, { ...plan.loop, until: [] }, { rounds: "3" }]) {
    await assert.rejects(report(app, mac, { ...held, state: "awaiting_plan_approval", plan: { ...plan, loop: more } }), { code: "invalid_command" });
  }
  const parked = await report(app, mac, { ...held, state: "awaiting_plan_approval", plan });
  await founderControl(app, mady, { action: "approve_plan", goal: queued.goal, planSha256: parked.planSha256 });
  const again = (await claimJob(app, mac, repository))!;
  await assert.rejects(report(app, mac, { goal: queued.goal, fence: again.fence, state: "running" }), { code: "mac_approval_required" });
  // The rounds stay on the page however many progress lines come after them.
  await report(app, mac, { goal: queued.goal, fence: again.fence, events: [{ seq: 1, kind: "round", details: { round: "1", of: "3", outcome: "tests_failed", text: "Tests failed" } }] });
  for (let from = 2; from < 252; from += 50) await report(app, mac, { goal: queued.goal, fence: again.fence,
    events: Array.from({ length: 50 }, (_, k) => ({ seq: from + k, kind: "progress", details: { text: "line" } })) });
  const { events } = await workerOverview(app, queued.goal);
  assert.deepEqual([events.length, events[0].kind, events.at(-1)!.seq], [201, "round", 251]);
  // Nothing in Slack moved the job: no Slack call happened while it was queued, planned and approved.
  assert.deepEqual(calls, []);
});

test("Logistics: nothing breaks before migration 007, then founders add, edit and delete entries, secrets are refused and a stale edit loses", async t => {
  const host = process.env.THREADFLO_HQ_TEST_SOCKET;
  assert.match(host ?? "", /^\/(?:private\/)?tmp\/threadflo-hq-pg\.[a-zA-Z0-9]+$/);
  const options = { host, database: "postgres", port: 56771 };
  const admin = new Pool(options);
  const app = new Pool({ ...options, user: "threadflo_hq_runtime" });
  t.after(async () => { await app.end(); await admin.end(); });
  if (!(await admin.query("SELECT to_regnamespace('threadflo_hq') AS found")).rows[0].found) {
    await admin.query("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE ROLE threadflo_hq_runtime LOGIN");
    await admin.query(await readFile(new URL("../supabase/hq/001_private_ledger.sql", import.meta.url), "utf8"));
    await admin.query("GRANT threadflo_hq_writer TO threadflo_hq_runtime");
  }
  const failures: unknown[] = [];
  const watched = new Proxy(app, { get(target, key) {
    if (key === "query") return (...args: Parameters<Pool["query"]>) => (target.query as (...input: unknown[]) => Promise<unknown>)(...args)
      .catch((error: unknown) => { failures.push(error); throw error; });
    const value = Reflect.get(target, key);
    return typeof value === "function" ? value.bind(target) : value;
  } }) as Pool;
  const people = ["mady", "advik"];
  const settings = settingsStatus({});
  const today = "2026-12-21";
  const mady = randomUUID();
  const advik = randomUUID();
  forgetLogisticsStored();

  // Before 007: the page shows its "not set up" state with the settings, saving says so, and no query fails.
  assert.equal((await admin.query("SELECT to_regclass('threadflo_hq.logistics_accounts') AS found")).rows[0].found, null);
  assert.deepEqual(await logisticsView(watched, { people, settings, today }),
    { state: "unstored", people, today, settings, accounts: [], costs: [], contacts: [], documents: [], rules: [] });
  assert.equal((await logisticsView(null, { people, settings, today })).state, "unavailable");
  await assert.rejects(saveEntry(watched, mady, { kind: "contact", fields: { name: "Ritu Sharma" } }, people), { code: "logistics_unstored" });
  await assert.rejects(deleteEntry(watched, mady, { kind: "contact", id: randomUUID(), since: new Date().toISOString() }), { code: "logistics_unstored" });
  // A secret is refused before HQ even looks at the database.
  await assert.rejects(saveEntry(watched, mady, { kind: "account", fields: { service: "Vercel", owner: "mady", sharedWith: [], loginWhere: "Hunter2024!" } }, people),
    { code: "private_text" });
  assert.deepEqual(failures, []);

  // 007 is additive and can be run again; only the app's login can use it, and it cannot delete a row or change who made it.
  const migration = await readFile(new URL("../supabase/hq/007_logistics.sql", import.meta.url), "utf8");
  await admin.query(migration);
  await admin.query(migration);
  for (const table of ["accounts", "costs", "contacts", "documents", "rules"]) {
    for (const role of ["anon", "authenticated", "service_role"]) {
      const client = await admin.connect();
      try {
        await client.query(`SET ROLE ${role}`);
        await assert.rejects(client.query(`SELECT 1 FROM threadflo_hq.logistics_${table}`), { code: "42501" });
      } finally { await client.query("RESET ROLE"); client.release(); }
    }
    await assert.rejects(app.query(`DELETE FROM threadflo_hq.logistics_${table}`), { code: "42501" });
    await assert.rejects(app.query(`UPDATE threadflo_hq.logistics_${table} SET created_by=$1`, [advik]), { code: "42501" });
  }
  const empty = await logisticsView(app, { people, settings, today });
  assert.equal(empty.state, "ready");
  assert.deepEqual([empty.accounts, empty.costs, empty.contacts, empty.documents, empty.rules], [[], [], [], [], []]);

  // Add: every founder can add anything. Amounts and dates come back exactly as entered.
  const vercel = { service: "Vercel", purpose: "Hosts HQ and the merchant app", owner: "mady", sharedWith: ["advik"], loginWhere: "1Password · Threadflo vault",
    twoFactor: "Mady's phone", plan: "Pro", costAmount: "20", costCurrency: "USD", costCadence: "month", payer: "shared", renewsOn: "2027-01-14", notes: null };
  const { id: account } = await saveEntry(app, mady, { kind: "account", fields: vercel }, people);
  await saveEntry(app, advik, { kind: "account", fields: { ...vercel, service: "Supabase · merchant", owner: "advik", sharedWith: [], loginWhere: null,
    costAmount: "25.00", renewsOn: "2027-01-03" } }, people);
  await saveEntry(app, advik, { kind: "cost", fields: { name: "GoDaddy · threadflo.in", amount: "1,099", currency: "INR", cadence: "year", payer: "mady",
    renewsOn: "2027-01-06", note: "Auto-renew is off · Mady to renew" } }, people);
  const { id: contact } = await saveEntry(app, mady, { kind: "contact", fields: { name: "Ritu Sharma", role: "CA", detail: "GST returns, TDS · WhatsApp first" } }, people);
  await saveEntry(app, mady, { kind: "document", fields: { title: "GST registration", detail: "GSTIN certificate · Karnataka",
    url: "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/view" } }, people);
  await saveEntry(app, advik, { kind: "rule", fields: { text: "Passwords, keys and codes live in the vault.", position: 0 } }, people);
  await saveEntry(app, advik, { kind: "rule", fields: { text: "Every account has two people who can sign in.", position: 1 } }, people);
  let view = await logisticsView(app, { people, settings, today });
  assert.deepEqual(view.accounts.map(item => [item.service, item.costAmount, item.renewsOn, item.sharedWith, item.loginWhere, item.updatedBy]), [
    ["Supabase · merchant", "25.00", "2027-01-03", [], null, advik], ["Vercel", "20.00", "2027-01-14", ["advik"], "1Password · Threadflo vault", mady]]);
  assert.deepEqual(view.costs.map(item => [item.name, item.amount, item.currency, item.cadence, item.payer]), [["GoDaddy · threadflo.in", "1099.00", "INR", "year", "mady"]]);
  assert.deepEqual(view.rules.map(rule => rule.text), ["Passwords, keys and codes live in the vault.", "Every account has two people who can sign in."]);
  assert.equal(view.documents[0].url, "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/view");

  // Edit: the other founder edits; who last edited is recorded. An edit made on an older copy is refused.
  const shown = view.accounts.find(item => item.id === account)!;
  await saveEntry(app, advik, { kind: "account", id: account, since: shown.updatedAt, fields: { ...vercel, plan: "Pro · 2 seats" } }, people);
  await assert.rejects(saveEntry(app, mady, { kind: "account", id: account, since: shown.updatedAt, fields: { ...vercel, plan: "Hobby" } }, people), { code: "entry_changed" });
  view = await logisticsView(app, { people, settings, today });
  const edited = view.accounts.find(item => item.id === account)!;
  assert.deepEqual([edited.plan, edited.updatedBy], ["Pro · 2 seats", advik]);
  const { rows: [made] } = await admin.query("SELECT created_by FROM threadflo_hq.logistics_accounts WHERE id=$1", [account]);
  assert.equal(made.created_by, mady);
  // Secrets and bad input are refused on edit too, and nothing changes.
  await assert.rejects(saveEntry(app, mady, { kind: "account", id: account, since: edited.updatedAt, fields: { ...vercel, notes: "pw: " + "ghp_" + "x".repeat(36) } }, people),
    { code: "private_text" });
  await assert.rejects(saveEntry(app, mady, { kind: "contact", id: contact, since: edited.updatedAt, fields: { name: "Ritu", detail: "P@ssw0rd99" } }, people), { code: "private_text" });
  await assert.rejects(saveEntry(app, mady, { kind: "account", id: account, since: edited.updatedAt, fields: { ...vercel, owner: "stranger" } }, people), { code: "invalid_command" });
  await assert.rejects(saveEntry(app, mady, { kind: "nothing", fields: {} }, people), { code: "invalid_command" });
  await assert.rejects(saveEntry(app, mady, { kind: "account", id: "not-a-uuid", since: edited.updatedAt, fields: vercel }, people), { code: "invalid_command" });
  await assert.rejects(saveEntry(app, mady, { kind: "account", id: randomUUID(), since: edited.updatedAt, fields: vercel }, people), { code: "unknown_entry" });
  assert.equal((await logisticsView(app, { people, settings, today })).accounts.find(item => item.id === account)!.updatedAt, edited.updatedAt);

  // Delete is soft: hidden from HQ, kept in the database with who deleted it. A stale delete loses too.
  const ritu = view.contacts.find(item => item.id === contact)!;
  await assert.rejects(deleteEntry(app, advik, { kind: "contact", id: contact, since: "2020-01-01T00:00:00.000000Z" }), { code: "entry_changed" });
  assert.deepEqual(await deleteEntry(app, advik, { kind: "contact", id: contact, since: ritu.updatedAt }), { ok: true });
  await assert.rejects(deleteEntry(app, advik, { kind: "contact", id: contact, since: ritu.updatedAt }), { code: "unknown_entry" });
  assert.deepEqual((await logisticsView(app, { people, settings, today })).contacts, []);
  const { rows: [gone] } = await admin.query("SELECT name, deleted_by, deleted_at IS NOT NULL AS deleted FROM threadflo_hq.logistics_contacts WHERE id=$1", [contact]);
  assert.deepEqual(gone, { name: "Ritu Sharma", deleted_by: advik, deleted: true });
  // The database refuses what the app would never send.
  await assert.rejects(app.query(`INSERT INTO threadflo_hq.logistics_documents (id, title, url, created_by, updated_by) VALUES ($1, 'x', 'http://x', $2, $2)`,
    [randomUUID(), mady]), { code: "23514" });
  await assert.rejects(app.query(`INSERT INTO threadflo_hq.logistics_accounts (id, service, owner, cost_amount, created_by, updated_by) VALUES ($1, 'x', 'mady', 5, $2, $2)`,
    [randomUUID(), mady]), { code: "23514" });
});

test("Files: nothing breaks before migration 018, then founders add, edit and delete files, a Slack file is kept once and a stale edit loses", async t => {
  const host = process.env.THREADFLO_HQ_TEST_SOCKET;
  assert.match(host ?? "", /^\/(?:private\/)?tmp\/threadflo-hq-pg\.[a-zA-Z0-9]+$/);
  const options = { host, database: "postgres", port: 56771 };
  const admin = new Pool(options);
  const app = new Pool({ ...options, user: "threadflo_hq_runtime" });
  t.after(async () => { await admin.query("DROP SCHEMA IF EXISTS storage CASCADE").catch(() => undefined); await app.end(); await admin.end(); });
  if (!(await admin.query("SELECT to_regnamespace('threadflo_hq') AS found")).rows[0].found) {
    await admin.query("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE ROLE threadflo_hq_runtime LOGIN");
    await admin.query(await readFile(new URL("../supabase/hq/001_private_ledger.sql", import.meta.url), "utf8"));
    await admin.query("GRANT threadflo_hq_writer TO threadflo_hq_runtime");
  }
  const failures: unknown[] = [];
  const watched = new Proxy(app, { get(target, key) {
    if (key === "query") return (...args: Parameters<Pool["query"]>) => (target.query as (...input: unknown[]) => Promise<unknown>)(...args)
      .catch((error: unknown) => { failures.push(error); throw error; });
    const value = Reflect.get(target, key);
    return typeof value === "function" ? value.bind(target) : value;
  } }) as Pool;
  // The bucket is a local fake: this test is about the database. Every name here is made up.
  const objects = new Map<string, number>(), steps: string[] = [];
  const storage: FilesStorage = {
    signUpload: async path => "https://abcdefghijklmnopqrst.supabase.co/storage/v1/object/upload/sign/hq-files/" + path + "?token=made-up",
    info: async path => objects.has(path) ? { bytes: objects.get(path)! } : null,
    signDownload: async (path, name) => "https://abcdefghijklmnopqrst.supabase.co/storage/v1/object/sign/hq-files/" + path + "?token=made-up&download=" + encodeURIComponent(name),
    upload: async (path, bytes) => { objects.set(path, bytes.length); },
    remove: async path => { steps.push("remove"); objects.delete(path); },
  };
  const mady = randomUUID(), advik = randomUUID();
  const bill = { category: "supplier-bills", title: "Meera Textiles bill, November", note: "Cotton, 40 metres", component: null, name: "meera-textiles-nov.pdf", bytes: 48_211, type: "application/pdf" };
  const names = ["THREADFLO_HQ_FILES_URL", "THREADFLO_HQ_FILES_KEY"];
  forgetFilesStored();

  // Before 018: the page says what is missing, nothing can be added, and no query fails.
  assert.equal((await admin.query("SELECT to_regclass('threadflo_hq.files') AS found")).rows[0].found, null);
  const early = await filesView(watched, names);
  assert.deepEqual([early.state, early.files, early.missing], ["unstored", [], names]);
  assert.match(early.problem ?? "", /migration 018/);
  await assert.rejects(startUpload(watched, storage, mady, { fields: bill }), { code: "files_unstored" });
  await assert.rejects(deleteFile(watched, storage, mady, { id: randomUUID(), since: new Date().toISOString() }), { code: "files_unstored" });
  await assert.rejects(startUpload(watched, storage, mady, { fields: { ...bill, title: "Hunter2024!" } }), { code: "private_text" });
  assert.deepEqual(failures, []);

  // 018 is additive and can be run again. Without Supabase file storage it makes no bucket; with it, one private bucket, once.
  const migration = await readFile(new URL("../supabase/hq/018_files.sql", import.meta.url), "utf8");
  await admin.query(migration);
  await admin.query("CREATE SCHEMA storage; CREATE TABLE storage.buckets (id text PRIMARY KEY, name text NOT NULL, public boolean NOT NULL DEFAULT false, file_size_limit bigint)");
  await admin.query(migration);
  await admin.query(migration);
  assert.deepEqual((await admin.query("SELECT id, name, public, file_size_limit::text AS file_size_limit FROM storage.buckets")).rows,
    [{ id: "hq-files", name: "hq-files", public: false, file_size_limit: "52428800" }]);
  // A bucket a founder already made is left as it is.
  await admin.query("UPDATE storage.buckets SET file_size_limit=1");
  await admin.query(migration);
  assert.equal((await admin.query("SELECT file_size_limit::text AS file_size_limit FROM storage.buckets")).rows[0].file_size_limit, "1");
  for (const role of ["anon", "authenticated", "service_role"]) {
    const client = await admin.connect();
    try {
      await client.query(`SET ROLE ${role}`);
      await assert.rejects(client.query("SELECT 1 FROM threadflo_hq.files"), { code: "42501" });
    } finally { await client.query("RESET ROLE"); client.release(); }
  }
  // The app cannot delete a row, nor change who added a file, its name, its size or where its bytes are.
  await assert.rejects(app.query("DELETE FROM threadflo_hq.files"), { code: "42501" });
  for (const column of ["created_by=gen_random_uuid()", "created_at=now()", "name='x'", "bytes=1", "path='x'", "mime='text/html'", "sha256=NULL", "source='hq'", "slack_file=NULL", "id=gen_random_uuid()"]) {
    await assert.rejects(app.query(`UPDATE threadflo_hq.files SET ${column}`), { code: "42501" }, column);
  }
  const empty = await filesView(app, []);
  assert.deepEqual([empty.state, empty.problem, empty.files], ["ready", null, []]);

  // Add: a pending row that is not listed until HQ has seen the bytes arrive at the size it was told.
  const started = await startUpload(app, storage, mady, { fields: { ...bill, path: "company/2020/elsewhere" } });
  const { rows: [made] } = await admin.query("SELECT path, state, source, mime, bytes::text AS bytes, created_by FROM threadflo_hq.files WHERE id=$1", [started.id]);
  assert.match(made.path, new RegExp(`^supplier-bills/\\d{4}/${started.id}-meera-textiles-nov\\.pdf$`));
  assert.deepEqual([made.state, made.source, made.mime, made.bytes, made.created_by], ["pending", "hq", "application/pdf", "48211", mady]);
  assert.deepEqual((await filesView(app, [])).files, []);
  await assert.rejects(finishUpload(app, storage, mady, { id: started.id }), { code: "upload_missing" });
  await assert.rejects(finishUpload(app, storage, advik, { id: started.id }), { code: "unknown_file" });
  objects.set(made.path, 48_211);
  assert.deepEqual(await finishUpload(app, storage, mady, { id: started.id }), { ok: true, id: started.id });
  let view = await filesView(app, []);
  assert.deepEqual(view.files.map(file => [file.id, file.category, file.title, file.note, file.name, file.mime, file.bytes, file.source, file.createdBy]),
    [[started.id, "supplier-bills", "Meera Textiles bill, November", "Cotton, 40 metres", "meera-textiles-nov.pdf", "application/pdf", 48_211, "hq", mady]]);
  assert.match((await openFile(app, storage, { id: started.id })).url, /download=meera-textiles-nov\.pdf$/);
  // Something else arrived for a second upload: its bytes are removed and it is never listed.
  const wrong = await startUpload(app, storage, advik, { fields: { ...bill, title: "Second bill" } });
  const wrongPath = (await admin.query("SELECT path FROM threadflo_hq.files WHERE id=$1", [wrong.id])).rows[0].path;
  objects.set(wrongPath, 7);
  await assert.rejects(finishUpload(app, storage, advik, { id: wrong.id }), { code: "size_mismatch" });
  assert.equal(objects.has(wrongPath), false);
  assert.equal((await filesView(app, [])).files.length, 1);

  // Edit: the other founder edits; who last edited is recorded. An edit made on an older copy is refused.
  const shown = view.files[0], fields = { category: "company", title: "GST certificate", note: null, component: "module:purchase" };
  await saveFile(app, advik, { id: started.id, since: shown.updatedAt, fields }, new Set(["module:purchase"]));
  await assert.rejects(saveFile(app, mady, { id: started.id, since: shown.updatedAt, fields: { ...fields, title: "Mine" } }), { code: "file_changed" });
  view = await filesView(app, []);
  const edited = view.files[0];
  assert.deepEqual([edited.category, edited.title, edited.note, edited.component, edited.updatedBy, edited.createdBy], ["company", "GST certificate", null, "module:purchase", advik, mady]);
  await assert.rejects(saveFile(app, mady, { id: started.id, since: edited.updatedAt, fields: { ...fields, note: "PIN: 4821" } }), { code: "private_text" });
  await assert.rejects(saveFile(app, mady, { id: randomUUID(), since: edited.updatedAt, fields }), { code: "unknown_file" });
  assert.equal((await filesView(app, [])).files[0].updatedAt, edited.updatedAt);

  // From Slack: one row for one Slack file, however often it is tried; a deleted one may be stored again.
  const slack = (id: string) => ({ id, category: "job-work" as const, title: "Karigar slip", component: null, name: "slip.jpg", mime: "image/jpeg", bytes: 900,
    sha256: "a".repeat(64), path: `job-work/2026/${id}-slip.jpg`, slackFile: "F0SLIP00002", permalink: "https://slack.com/archives/C0HQFOUNDERS/p1766311200000100", founder: advik });
  const first = randomUUID();
  assert.equal(await slackFileKept(app, "F0SLIP00002"), false);
  assert.equal(await insertSlackFile(app, slack(first)), true);
  assert.equal(await insertSlackFile(app, slack(randomUUID())), false);
  assert.equal(await slackFileKept(app, "F0SLIP00002"), true);
  view = await filesView(app, []);
  assert.deepEqual(view.files.map(file => [file.title, file.source, file.slackPermalink, file.createdBy]), [["Karigar slip", "slack", "https://slack.com/archives/C0HQFOUNDERS/p1766311200000100", advik],
    ["GST certificate", "hq", null, mady]]);

  // Delete: the bytes first, then the row is hidden and kept with who deleted it. A stale delete loses.
  objects.set(slack(first).path, 900);
  await assert.rejects(deleteFile(app, storage, mady, { id: started.id, since: shown.updatedAt }), { code: "file_changed" });
  steps.length = 0;
  assert.deepEqual(await deleteFile(app, storage, mady, { id: started.id, since: edited.updatedAt }), { ok: true });
  assert.deepEqual([steps, objects.has(made.path)], [["remove"], false]);
  await assert.rejects(deleteFile(app, storage, mady, { id: started.id, since: edited.updatedAt }), { code: "unknown_file" });
  await assert.rejects(openFile(app, storage, { id: started.id }), { code: "unknown_file" });
  const { rows: [gone] } = await admin.query("SELECT title, deleted_by, deleted_at IS NOT NULL AS deleted FROM threadflo_hq.files WHERE id=$1", [started.id]);
  assert.deepEqual(gone, { title: "GST certificate", deleted_by: mady, deleted: true });
  await deleteFile(app, storage, advik, { id: first, since: view.files[0].updatedAt });
  assert.equal(await slackFileKept(app, "F0SLIP00002"), false);
  assert.equal(await insertSlackFile(app, slack(randomUUID())), true);
  assert.equal((await filesView(app, [])).files.length, 1);

  // The database refuses what the app would never send.
  const row = (over: Record<string, unknown>) => { const id = randomUUID(); const value = { id, category: "other", title: "x", name: "x.pdf", mime: "application/pdf", bytes: 1, path: `other/2026/${id}-x.pdf`, source: "hq", slack_file: null, ...over };
    return app.query(`INSERT INTO threadflo_hq.files (id, category, title, name, mime, bytes, path, source, slack_file, created_by, updated_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10)`,
      [value.id, value.category, value.title, value.name, value.mime, value.bytes, value.path, value.source, value.slack_file, mady]); };
  for (const bad of [{ category: "bills" }, { title: "" }, { title: "two\nlines" }, { bytes: 0 }, { bytes: 52_428_801 }, { path: "../x" }, { path: "other/2026/x.pdf" }, { name: "a/b.pdf" }, { mime: "text/html; charset=utf-8" },
    { source: "mail" }, { source: "slack" }, { slack_file: "F0SLIP00009" }]) await assert.rejects(row(bad), { code: "23514" }, JSON.stringify(bad));
  await assert.rejects(row({ path: made.path }), { code: "23505" });
  assert.deepEqual(failures, []);

  // ---------------------------------------------------------------- Files from chats (migration 019)
  // Before 019, with 018 applied and files in the table: a chat is told it is not set up, and no query fails or names the column.
  assert.equal(await filesFromChatsStored(watched), false);
  await assert.rejects(startChatUpload(watched, storage, mady, "chat-key-0001", { fields: bill }), { code: "chats_unstored" });
  assert.ok((await filesView(watched, [])).files.length > 0);
  assert.deepEqual(failures, []);
  await assert.rejects(row({ source: "chat" }), { code: "23514" });
  const snapshot = async () => (await admin.query("SELECT id, source, slack_file, state, title, deleted_at IS NULL AS live FROM threadflo_hq.files ORDER BY id")).rows;
  const held = await snapshot();
  assert.ok(held.some(item => item.source === "slack") && held.some(item => item.source === "hq") && held.some(item => !item.live));

  // 019 runs on that table, twice, and leaves every row as it was.
  const fromChats = await readFile(new URL("../supabase/hq/019_files_from_chats.sql", import.meta.url), "utf8");
  await admin.query(fromChats);
  await admin.query(fromChats);
  assert.deepEqual(await snapshot(), held);
  const checks = async () => (await admin.query(`SELECT conname FROM pg_constraint WHERE conrelid='threadflo_hq.files'::regclass AND contype='c' ORDER BY conname`)).rows.map(item => item.conname as string);
  const named = await checks();
  for (const name of ["files_source_check", "files_chat_key_check", "files_chat_source_check", "files_check"]) assert.ok(named.includes(name), name);
  await admin.query(fromChats);
  assert.deepEqual(await checks(), named);
  assert.equal(new Set(named).size, named.length);
  // 018's rules still hold: a Slack file, and only a Slack file, has Slack's id; and only the three sources exist.
  for (const bad of [{ source: "slack" }, { slack_file: "F0SLIP00009" }, { source: "mail" }, { source: "chat" }, { source: "chat", slack_file: "F0SLIP00009" }]) await assert.rejects(row(bad), { code: "23514" }, JSON.stringify(bad));
  const keyed = (over: Record<string, unknown>) => { const id = randomUUID(); const value = { id, source: "chat", chat_key: "chat-key-" + id.slice(0, 8), by: mady, ...over };
    return admin.query(`INSERT INTO threadflo_hq.files (id, category, title, name, mime, bytes, path, source, chat_key, created_by, updated_by) VALUES ($1, 'other', 'x', 'x.pdf', 'application/pdf', 1, $2, $3, $4, $5, $5)`,
      [value.id, `other/2026/${id}-x.pdf`, value.source, value.chat_key, value.by]); };
  for (const bad of [{ source: "hq" }, { chat_key: "short" }, { chat_key: "has a space in it" }, { chat_key: "k".repeat(101) }]) await assert.rejects(keyed(bad), { code: "23514" }, JSON.stringify(bad));
  await keyed({ chat_key: "one-key-0001" });
  await assert.rejects(keyed({ chat_key: "one-key-0001" }), { code: "23505" });
  await keyed({ chat_key: "one-key-0001", by: advik });
  // Grants are 018's: the app cannot change a row's key or source, cannot delete, and the public roles see nothing.
  for (const column of ["chat_key=NULL", "chat_key='another-key-1'", "source='hq'", "source='chat'"]) await assert.rejects(app.query(`UPDATE threadflo_hq.files SET ${column}`), { code: "42501" }, column);
  await assert.rejects(app.query("DELETE FROM threadflo_hq.files"), { code: "42501" });
  for (const role of ["anon", "authenticated", "service_role"]) {
    const client = await admin.connect();
    try { await client.query(`SET ROLE ${role}`); await assert.rejects(client.query("SELECT chat_key FROM threadflo_hq.files"), { code: "42501" }); } finally { await client.query("RESET ROLE"); client.release(); }
  }

  // A chat starts an upload: one pending row from a chat, however often the same call arrives.
  const slip = { category: "job-work", title: "Karigar slip, lot 14", note: null, component: null, name: "slip-lot-14.pdf", bytes: 20_480, type: "application/pdf" };
  const [one, twin] = await Promise.all([startChatUpload(watched, storage, mady, "drive-file-0001", { fields: slip }), startChatUpload(watched, storage, mady, "drive-file-0001", { fields: slip })]);
  assert.equal(one.id, twin.id);
  assert.deepEqual([one.again, twin.again].sort(), [false, true]);
  const retry = await startChatUpload(watched, storage, mady, "drive-file-0001", { fields: slip });
  assert.deepEqual([retry.id, retry.again, retry.state], [one.id, true, "pending"]);
  const { rows: chatRows } = await admin.query("SELECT id, source, chat_key, state, created_by, path FROM threadflo_hq.files WHERE chat_key='drive-file-0001'");
  assert.deepEqual(chatRows.map(item => [item.id, item.source, item.state, item.created_by]), [[one.id, "chat", "pending", mady]]);
  await assert.rejects(startChatUpload(watched, storage, mady, "drive-file-0001", { fields: { ...slip, title: "Another file" } }), { code: "key_used" });
  // The other founder's chat may use the same key for its own file.
  const theirs = await startChatUpload(watched, storage, advik, "drive-file-0001", { fields: slip });
  assert.notEqual(theirs.id, one.id);
  // Listed only after HQ saw the bytes; then the same call says it is stored.
  assert.equal(await storedFile(watched, one.id), null);
  await assert.rejects(finishUpload(app, storage, mady, { id: one.id }), { code: "upload_missing" });
  objects.set(chatRows[0].path, 20_480);
  assert.equal((await startChatUpload(watched, storage, mady, "drive-file-0001", { fields: slip })).state, "arrived");
  assert.deepEqual(await finishUpload(watched, storage, mady, { id: one.id }), { ok: true, id: one.id });
  assert.deepEqual(await storedFile(watched, one.id), { category: "job-work", title: "Karigar slip, lot 14" });
  assert.equal((await startChatUpload(watched, storage, mady, "drive-file-0001", { fields: slip })).state, "stored");
  const listed = (await filesView(watched, [])).files.find(file => file.id === one.id)!;
  assert.deepEqual([listed.source, listed.createdBy, listed.bytes], ["chat", mady, 20_480]);
  // A wrong size is removed and its key is spent.
  const { rows: [{ path: theirPath }] } = await admin.query("SELECT path FROM threadflo_hq.files WHERE id=$1", [theirs.id]);
  objects.set(theirPath, 9);
  await assert.rejects(finishUpload(app, storage, advik, { id: theirs.id }), { code: "size_mismatch" });
  await assert.rejects(startChatUpload(watched, storage, advik, "drive-file-0001", { fields: slip }), { code: "key_used" });
  // After 019 the page and Slack still work, and their rows have no key.
  const paged = await startUpload(watched, storage, advik, { fields: { ...bill, title: "After 019" } });
  assert.equal(await insertSlackFile(watched, { ...slack(randomUUID()), slackFile: "F0SLIP00019" }), true);
  assert.deepEqual((await admin.query("SELECT source, chat_key FROM threadflo_hq.files WHERE id=$1 OR slack_file='F0SLIP00019' ORDER BY source", [paged.id])).rows,
    [{ source: "hq", chat_key: null }, { source: "slack", chat_key: null }]);
  // A founder edits and deletes a file from a chat like any other.
  await saveFile(watched, advik, { id: one.id, since: listed.updatedAt, fields: { category: "company", title: "Slip, refiled", note: null, component: null } });
  const refiled = (await filesView(watched, [])).files.find(file => file.id === one.id)!;
  assert.deepEqual(await deleteFile(watched, storage, advik, { id: one.id, since: refiled.updatedAt }), { ok: true });
  assert.deepEqual(failures, []);
});

test("To-dos: nothing breaks before migration 008, then one list whatever the source, Slack and jobs once each, both founders edit either list and a stale change loses", async t => {
  const host = process.env.THREADFLO_HQ_TEST_SOCKET;
  assert.match(host ?? "", /^\/(?:private\/)?tmp\/threadflo-hq-pg\.[a-zA-Z0-9]+$/);
  const options = { host, database: "postgres", port: 56771 };
  const admin = new Pool(options);
  const app = new Pool({ ...options, user: "threadflo_hq_runtime" });
  t.after(async () => { await app.end(); await admin.end(); });
  const sql = async (name: string) => admin.query(await readFile(new URL("../supabase/hq/" + name, import.meta.url), "utf8"));
  if (!(await admin.query("SELECT to_regnamespace('threadflo_hq') AS found")).rows[0].found) {
    await admin.query("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE ROLE threadflo_hq_runtime LOGIN");
    await sql("001_private_ledger.sql");
    await admin.query("GRANT threadflo_hq_writer TO threadflo_hq_runtime");
  }
  if (!(await admin.query("SELECT to_regclass('threadflo_hq.worker_jobs') AS found")).rows[0].found) await sql("003_worker.sql");
  if (!(await admin.query("SELECT to_regclass('threadflo_hq.slack_messages') AS found")).rows[0].found) await sql("005_slack.sql");
  if (!(await admin.query("SELECT to_regclass('threadflo_hq.slack_notes') AS found")).rows[0].found) await sql("006_slack_notes.sql");
  const failures: unknown[] = [];
  const watched = new Proxy(app, { get(target, key) {
    if (key === "query") return (...args: Parameters<Pool["query"]>) => (target.query as (...input: unknown[]) => Promise<unknown>)(...args)
      .catch((error: unknown) => { failures.push(error); throw error; });
    const value = Reflect.get(target, key);
    return typeof value === "function" ? value.bind(target) : value;
  } }) as Pool;
  const people = ["mady", "advik"];
  const today = "2026-12-21";
  const mady = { id: randomUUID(), label: "mady" }, advik = { id: randomUUID(), label: "advik" };
  const view = (who = mady, db: Pool = app) => todosView(db, { people, viewer: who, today, jobTitle: workerJobTitle });
  // Notes already sent from Slack before 008: three to-dos (one names Advik, one names nobody, one is done), a deleted one and a decision.
  let ack = 0;
  // Notes an earlier test left behind are copied too; this test looks only at its own.
  const ours: string[] = [];
  const slackNote = async (over: Record<string, unknown>) => {
    const id = randomUUID();
    const row = { kind: "todo", author_label: "mady", summary: "A to-do from Slack", owner: null, due: null, status: "open", deleted_at: null, ...over };
    await admin.query(`INSERT INTO threadflo_hq.slack_notes(id, source_key, kind, source, channel, author_id, author_label, summary, owner, due, status, understood,
        permalink, deleted_at) VALUES ($1, $2, $3, 'command', 'C0HQFOUNDERS', 'U0MADY', $4, $5, $6, $7::date, $8, 'model', $9, $10)`,
      [id, "cmd:todo" + Date.now() + ++ack, row.kind, row.author_label, row.summary, row.owner, row.due, row.status,
        "https://slack.com/archives/C0HQFOUNDERS/p17663" + String(ack).padStart(8, "0"), row.deleted_at]);
    ours.push(id);
    return id;
  };
  const named = await slackNote({ summary: "Ask Meena ji for photos of the December GRNs", owner: "advik", due: "2026-12-26" });
  const unnamed = await slackNote({ summary: "Send Pooja the November Razorpay settlement report" });
  await slackNote({ summary: "Already done in Slack", status: "done" });
  await slackNote({ summary: "Deleted in HQ", deleted_at: new Date() });
  await slackNote({ kind: "decision", summary: "Not a to-do" });
  forgetTodosStored();

  // Before 008: Today says "not set up", every change says so, a note is not copied, and no query fails.
  assert.equal((await admin.query("SELECT to_regclass('threadflo_hq.todos') AS found")).rows[0].found, null);
  assert.deepEqual(await view(mady, watched), { state: "unstored", people, viewer: mady, today, todos: [], steps: false, suggests: false, groups: false });
  assert.equal((await todosView(null, { people, viewer: mady, today, jobTitle: workerJobTitle })).state, "unavailable");
  await assert.rejects(addTodo(watched, mady, { text: "Renew the domain", owner: "mady" }, people), { code: "todos_unstored" });
  await assert.rejects(editTodo(watched, mady, { id: randomUUID(), since: new Date().toISOString(), fields: { status: "done" } }, people), { code: "todos_unstored" });
  await assert.rejects(deleteTodo(watched, mady, { id: randomUUID(), since: new Date().toISOString() }), { code: "todos_unstored" });
  assert.equal(await todoFromNote(watched, named), false);
  // A secret is refused before HQ looks at the database, with the same code Logistics uses.
  await assert.rejects(addTodo(watched, mady, { text: "the login is Hunter2024!", owner: "mady" }, people), { code: "private_text" });
  assert.deepEqual(failures, []);

  // 008 is additive and can be run again; only the app's login can use it, and it cannot delete a row or change where a to-do came from.
  await sql("008_todos.sql");
  await sql("008_todos.sql");
  for (const table of ["todos", "todo_founders"]) {
    for (const role of ["anon", "authenticated", "service_role"]) {
      const client = await admin.connect();
      try {
        await client.query(`SET ROLE ${role}`);
        await assert.rejects(client.query(`SELECT 1 FROM threadflo_hq.${table}`), { code: "42501" });
      } finally { await client.query("RESET ROLE"); client.release(); }
    }
    await assert.rejects(app.query(`DELETE FROM threadflo_hq.${table}`), { code: "42501" });
  }
  for (const column of ["source", "source_ref", "created_by", "created_label", "created_at"]) {
    await assert.rejects(app.query(`UPDATE threadflo_hq.todos SET ${column}=NULL`), { code: "42501" }, column);
  }

  // The first look copies the to-do notes once: the owner it names, else whoever sent it; a done note is a done to-do.
  let shown = await view();
  assert.equal(shown.state, "ready");
  const bySlack = (id: string) => shown.todos.find(item => item.sourceRef === id)!;
  assert.deepEqual(shown.todos.filter(item => ours.includes(item.sourceRef ?? "")).map(item => [item.owner, item.text, item.status, item.source]).sort(), [
    ["advik", "Ask Meena ji for photos of the December GRNs", "open", "slack"], ["mady", "Already done in Slack", "done", "slack"],
    ["mady", "Send Pooja the November Razorpay settlement report", "open", "slack"]]);
  assert.equal(bySlack(named).due, "2026-12-26");
  assert.match(bySlack(named).permalink ?? "", /^https:\/\/slack\.com\/archives\//);
  assert.equal(bySlack(unnamed).createdLabel, "mady");
  assert.equal(await backfillNoteTodos(app), 0);
  assert.equal(await todoFromNote(app, named), true);
  assert.equal((await admin.query("SELECT count(*)::int AS n FROM threadflo_hq.todos WHERE source='slack' AND source_ref=ANY($1)", [ours])).rows[0].n, 3);
  // A note read again rewrites its to-do only while no founder has touched it.
  await admin.query("UPDATE threadflo_hq.slack_notes SET summary='Ask Meena ji for the GRN photos' WHERE id=$1", [named]);
  await todoFromNote(app, named);
  shown = await view();
  assert.equal(bySlack(named).text, "Ask Meena ji for the GRN photos");

  // Adding in HQ: on any founder's list, at the bottom, screened. Owners must be founders.
  const { id: added } = await addTodo(app, mady, { text: "Renew the GoDaddy card before threadflo.in renews", owner: "mady", due: "2026-12-17" }, people);
  await assert.rejects(addTodo(app, mady, { text: "x", owner: "stranger" }, people), { code: "invalid_command" });
  await assert.rejects(addTodo(app, mady, { text: "pw: " + "ghp_" + "x".repeat(36), owner: "mady" }, people), { code: "private_text" });
  const { id: forAdvik } = await addTodo(app, mady, { text: "Call Meena ji about the Diwali returns", owner: "advik", due: null }, people);
  shown = await view();
  const row = (id: string) => shown.todos.find(item => item.id === id)!;
  assert.deepEqual([row(added).source, row(added).createdBy, row(added).createdLabel, row(added).updatedBy], ["hq", mady.id, "mady", null]);
  assert.ok(row(forAdvik).position > bySlack(named).position);

  // Advik changes Mady's to-do: the row says who and what. Mady's edit on the older copy is refused and changes nothing.
  const before = row(added);
  await editTodo(app, advik, { id: added, since: before.updatedAt, fields: { due: "2026-12-23" } }, people);
  await assert.rejects(editTodo(app, mady, { id: added, since: before.updatedAt, fields: { text: "Something else" } }, people), { code: "entry_changed" });
  shown = await view();
  assert.deepEqual([row(added).due, row(added).text, row(added).updatedBy, row(added).updatedLabel, row(added).lastChange],
    ["2026-12-23", "Renew the GoDaddy card before threadflo.in renews", advik.id, "advik", "due"]);
  // Clearing a date, a secret, a stranger and a bad id are refused or applied exactly.
  await assert.rejects(editTodo(app, mady, { id: added, since: row(added).updatedAt, fields: { text: "Hunter2024!" } }, people), { code: "private_text" });
  await assert.rejects(editTodo(app, mady, { id: added, since: row(added).updatedAt, fields: { owner: "stranger" } }, people), { code: "invalid_command" });
  await assert.rejects(editTodo(app, mady, { id: randomUUID(), since: row(added).updatedAt, fields: { due: null } }, people), { code: "unknown_entry" });
  await editTodo(app, mady, { id: added, since: row(added).updatedAt, fields: { due: null } }, people);
  shown = await view();
  assert.equal(row(added).due, null);

  // Reassign: moved to Advik's list goes to its bottom; a drag puts it exactly where it was dropped. Reorder within a list.
  await editTodo(app, mady, { id: added, since: row(added).updatedAt, fields: { owner: "advik" } }, people);
  shown = await view();
  assert.deepEqual([row(added).owner, row(added).lastChange], ["advik", "owner"]);
  assert.ok(row(added).position > row(forAdvik).position);
  await editTodo(app, advik, { id: added, since: row(added).updatedAt, fields: { position: row(forAdvik).position - 0.5 } }, people);
  shown = await view(advik);
  const advikOpen = shown.todos.filter(item => item.owner === "advik" && item.status === "open").sort((a, b) => a.position - b.position).map(item => item.id);
  assert.ok(advikOpen.indexOf(added) < advikOpen.indexOf(forAdvik));
  assert.equal(row(added).lastChange, "position");

  // Done and back: the time it was finished is kept while it is done.
  await editTodo(app, advik, { id: forAdvik, since: row(forAdvik).updatedAt, fields: { status: "done" } }, people);
  shown = await view();
  assert.deepEqual([row(forAdvik).status, Boolean(row(forAdvik).doneAt), row(forAdvik).lastChange], ["done", true, "done"]);
  await editTodo(app, mady, { id: forAdvik, since: row(forAdvik).updatedAt, fields: { status: "open" } }, people);
  shown = await view();
  assert.deepEqual([row(forAdvik).status, row(forAdvik).doneAt, row(forAdvik).lastChange], ["open", null, "reopened"]);
  // Done more than seven days ago: off Today, still stored.
  await admin.query("UPDATE threadflo_hq.todos SET done_at=clock_timestamp() - interval '8 days' WHERE status='done'");
  shown = await view();
  assert.equal(shown.todos.some(item => item.status === "done"), false);
  assert.equal((await admin.query("SELECT count(*)::int AS n FROM threadflo_hq.todos WHERE status='done' AND source_ref=ANY($1)", [ours])).rows[0].n, 1);
  // Editing a to-do in HQ never rewrites the Slack note, and reading the note again does not undo the founder's change.
  await editTodo(app, advik, { id: bySlack(named).id, since: bySlack(named).updatedAt, fields: { text: "Ask Meena ji for GRN photos today" } }, people);
  await todoFromNote(app, named);
  shown = await view();
  assert.equal(bySlack(named).text, "Ask Meena ji for GRN photos today");
  assert.equal((await admin.query("SELECT summary FROM threadflo_hq.slack_notes WHERE id=$1", [named])).rows[0].summary, "Ask Meena ji for the GRN photos");

  // Delete is soft, and a stale delete loses.
  const gone = row(forAdvik);
  await assert.rejects(deleteTodo(app, mady, { id: forAdvik, since: "2020-01-01T00:00:00.000000Z" }), { code: "entry_changed" });
  assert.deepEqual(await deleteTodo(app, mady, { id: forAdvik, since: gone.updatedAt }), { ok: true });
  await assert.rejects(deleteTodo(app, mady, { id: forAdvik, since: gone.updatedAt }), { code: "unknown_entry" });
  shown = await view();
  assert.equal(shown.todos.some(item => item.id === forAdvik), false);
  const { rows: [kept] } = await admin.query("SELECT text, deleted_by, deleted_at IS NOT NULL AS deleted FROM threadflo_hq.todos WHERE id=$1", [forAdvik]);
  assert.deepEqual(kept, { text: "Call Meena ji about the Diwali returns", deleted_by: mady.id, deleted: true });

  // Jobs: "Review the result of …" for the founder who queued it, once, when its result is ready. A handoff is not named.
  const finished = async (kind: string, by: string, objective: string, age = "1 hour") => {
    const goal = randomUUID();
    await admin.query(`INSERT INTO threadflo_hq.worker_jobs(goal, packet, repository, state, queued_by, updated_at, candidate)
      VALUES ($1, $2::json, 'Mady356/threadflo', 'awaiting_delivery', $3, clock_timestamp() - $4::interval, '{}'::json)`,
      [goal, JSON.stringify({ kind, spec: { objective, repository: "Mady356/threadflo" } }), by, age]);
    return goal;
  };
  const check = await finished("steward", mady.id, "Stock counts match Tally for the Jaipur shop");
  const session = await finished("handoff", mady.id, "Goal: private session work");
  const old = await finished("steward", mady.id, "Finished long ago", "20 days");
  // Queued by a founder HQ has not seen since 008 (Advik signed in with a second account, say).
  const unseen = { id: randomUUID(), label: "advik" };
  const advikJob = await finished("note", unseen.id, "Receive 28 of 30 caps");
  await admin.query(`INSERT INTO threadflo_hq.worker_jobs(goal, packet, repository, state, queued_by) VALUES ($1, '{"kind":"steward","spec":{}}'::json, 'Mady356/threadflo', 'queued', $2)`,
    [randomUUID(), mady.id]);
  shown = await view();
  const fromJob = (goal: string) => shown.todos.filter(item => item.source === "job" && item.sourceRef === goal);
  assert.deepEqual(fromJob(check).map(item => [item.owner, item.text]), [["mady", "Review the result of “Stock counts match Tally for the Jaipur shop”"]]);
  assert.deepEqual(fromJob(session).map(item => item.text), ["Review the result of a session job"]);
  assert.deepEqual(fromJob(old), []);
  // That job waits until HQ knows which founder its queuer is: the first time they open HQ.
  assert.deepEqual(fromJob(advikJob), []);
  shown = await view(unseen);
  assert.deepEqual(fromJob(advikJob).map(item => [item.owner, item.text]), [["advik", "Review the result of “Receive 28 of 30 caps”"]]);
  await view(); await view(unseen);
  assert.equal((await admin.query("SELECT count(*)::int AS n FROM threadflo_hq.todos WHERE source='job'")).rows[0].n, 3);
  // Deleting a job's to-do keeps it deleted: seeing the job again never makes a second one.
  const review = fromJob(check)[0];
  await deleteTodo(app, mady, { id: review.id, since: review.updatedAt });
  shown = await view();
  assert.deepEqual(fromJob(check), []);
  const key = (row: { founder: string; label: string }) => row.label + ":" + row.founder;
  assert.deepEqual((await admin.query("SELECT founder::text, label FROM threadflo_hq.todo_founders")).rows.map(key).sort(),
    [{ founder: advik.id, label: "advik" }, { founder: unseen.id, label: "advik" }, { founder: mady.id, label: "mady" }].map(key).sort());
  // The database refuses what the app would never send.
  await assert.rejects(app.query(`INSERT INTO threadflo_hq.todos(id, owner, text, source) VALUES ($1, 'mady', 'x', 'slack')`, [randomUUID()]), { code: "23514" });
  await assert.rejects(app.query(`INSERT INTO threadflo_hq.todos(id, owner, text, source) VALUES ($1, 'mady', 'two\nlines', 'hq')`, [randomUUID()]), { code: "23514" });
  await assert.rejects(app.query(`INSERT INTO threadflo_hq.todos(id, owner, text, source, source_ref) VALUES ($1, 'mady', 'x', 'job', $2)`, [randomUUID(), check]), { code: "23505" });
});

// The draft pull request of a finished build job, through the real queue and roles. No migration: 003 already has the states.
test("a finished build job is handed back to its own Mac to open the draft pull request, once", async t => {
  const options = { host: process.env.THREADFLO_HQ_TEST_SOCKET, database: "postgres", port: 56771 };
  const admin = new Pool(options);
  const app = new Pool({ ...options, user: "threadflo_hq_runtime" });
  t.after(async () => { await app.end(); await admin.end(); });
  const founder = randomUUID();
  const enrol = async (name: string) => authenticateWorker(app, "Bearer " + (await enrolDevice(app, { code: (await createEnrolment(app, founder)).code, name })).accessToken);
  const mac = await enrol("Delivery Mac"), other = await enrol("Other Mac");
  const repository = "https://github.com/Mady356/threadflo.git#" + randomUUID();
  const pull = (goal: string, number = 41) => ({ state: "opened", url: "https://github.com/Mady356/threadflo/pull/" + number, branch: "hq/job-" + goal.slice(0, 8), commit: "c".repeat(40) });
  const opens = { mode: "draft_pull_request", repository: "Mady356/threadflo", base: "main", branch: "hq/job-00000000" };
  const candidate = { artifactSha256: "a".repeat(64), verificationKey: "b".repeat(64), verdict: "ready", receipt: { objective: randomUUID() } };
  const finish = async (delivery: unknown, kind = "note") => {
    const goal = randomUUID(), spec = { repository, baseline: "f".repeat(40), objective: "Receive 28 of 30 caps" };
    const plan = { tasks: [], ...(delivery ? { delivery } : {}) }, planSha256 = contractDigest(spec, plan);
    await queueJob(app, founder, goal, { goal, kind, spec });
    const first = (await claimJob(app, mac, repository, true))!;
    assert.equal(first.goal, goal);
    await report(app, mac, { goal, fence: 1, state: "awaiting_plan_approval", plan });
    await founderControl(app, founder, { action: "approve_plan", goal, planSha256 });
    await claimJob(app, mac, repository, true);
    await report(app, mac, { goal, fence: 2, state: "running", events: [{ seq: 1, kind: "mac_approved", details: { planSha256 } }] });
    return { goal, answer: await recordResult(app, mac, { goal, fence: 2, candidate }) };
  };
  const view = async (goal: string) => (await workerOverview(app, goal)).jobs.find(job => job.goal === goal);
  const lapse = (goal: string) => admin.query("UPDATE threadflo_hq.worker_jobs SET lease_expires_at=clock_timestamp() - interval '1 second' WHERE goal=$1", [goal]);
  const ask = (goal: string) => founderControl(app, founder, { action: "open_pull_request", goal });

  // The approved plan says so: the result is safe first, then the same Mac gets the job back. An older app never does.
  const { goal, answer } = await finish(opens);
  assert.deepEqual(answer, { state: "awaiting_delivery", delivery: "planned" });
  assert.equal(noticeFrom("result", { goal, fence: 2 }, answer), null);
  assert.equal(await claimJob(app, mac, repository), null);
  assert.equal(await claimJob(app, other, repository, true), null);
  await assert.rejects(ask(goal), code("invalid_transition"));
  const held = (await claimJob(app, mac, repository, true))!;
  assert.deepEqual([held.goal, held.fence, held.state, held.candidate.artifactSha256, held.candidate.delivery], [goal, 3, "candidate_ready", candidate.artifactSha256, { state: "opening", attempt: 1 }]);
  assert.equal(contractDigest(held.packet.spec, held.plan), held.approvedPlanSha256);
  assert.equal(await claimJob(app, mac, repository, true), null);
  assert.equal((await heartbeat(app, mac, { goal, fence: 3 })).state, "candidate_ready");
  // Nothing about delivery can fail, pause, cancel or replace the finished result.
  for (const state of ["failed", "paused", "cancelled", "running"]) await assert.rejects(report(app, mac, { goal, fence: 3, state, reason: "x" }), code("invalid_transition"));
  for (const action of ["pause", "cancel"]) await assert.rejects(founderControl(app, founder, { action, goal }), code("delivery_in_progress"));
  await assert.rejects(recordResult(app, mac, { goal, fence: 3, candidate }), code("invalid_transition"));
  // The Mac dies: the job keeps its result and the same Mac is asked again, under a new fence.
  await lapse(goal);
  assert.deepEqual([(await view(goal)).state, (await view(goal)).stalledAt, (await view(goal)).candidate.receipt], ["awaiting_delivery", null, candidate.receipt]);
  assert.equal((await claimJob(app, mac, repository, true))!.fence, 4);
  await assert.rejects(recordResult(app, mac, { goal, fence: 3, delivery: pull(goal) }), code("stale_claim"));
  await assert.rejects(recordResult(app, other, { goal, fence: 4, delivery: pull(goal) }), code("stale_claim"));
  for (const bad of [{ ...pull(goal), url: "https://github.com/evil/threadflo/pull/41" }, { ...pull(goal), branch: "main" }, pull(randomUUID()), { state: "merged" }, null]) {
    await assert.rejects(recordResult(app, mac, { goal, fence: 4, delivery: bad }), code("invalid_command", 400));
  }
  await assert.rejects(recordResult(app, mac, { goal, fence: 4, delivery: { state: "kept", reason: "x", detail: "/Users/me" } }), code("invalid_command", 400));
  const opened = await recordResult(app, mac, { goal, fence: 4, delivery: pull(goal) });
  assert.deepEqual(opened, { state: "awaiting_delivery", delivery: "opened" });
  const done = await view(goal);
  assert.deepEqual([done.state, done.leaseExpiresAt, jobDelivery(done)!.url, done.candidate.artifactSha256], ["awaiting_delivery", null, "https://github.com/Mady356/threadflo/pull/41", candidate.artifactSha256]);
  assert.equal(JSON.stringify(done.candidate).includes("https://"), false);
  assert.equal(await claimJob(app, mac, repository, true), null);
  await assert.rejects(ask(goal), code("invalid_transition"));
  const notice = noticeFrom("result", { goal, fence: 4 }, opened)!;
  assert.deepEqual([notice.kind, notice.key, noticeMessage(notice, { goal, kind: "note", title: "Receive 28 of 30 caps", mac: null, macOwner: null, anyDevice: false }).title], ["result", "4", "Draft pull request ready"]);

  // A plan that kept its patches: a founder asks, only the Mac that built it answers, and may be asked again.
  const { goal: later } = await finish({ mode: "keep", reason: "gh_missing" });
  assert.equal(await claimJob(app, mac, repository, true), null);
  await ask(later);
  await assert.rejects(ask(later), code("invalid_transition"));
  assert.equal(await claimJob(app, other, repository, true), null);
  assert.equal((await claimJob(app, mac, repository, true))!.candidate.delivery.by, founder);
  const kept = await recordResult(app, mac, { goal: later, fence: 3, delivery: { state: "kept", reason: "push_failed" } });
  assert.match(noticeMessage(noticeFrom("result", { goal: later, fence: 3 }, kept)!, { goal: later, kind: "note", title: "Caps", mac: null, macOwner: null, anyDevice: false }).body, /not opened/);
  await ask(later);
  // Three tries with no answer, then it waits for a founder.
  for (let attempt = 1; attempt <= 3; attempt++) { assert.equal((await claimJob(app, mac, repository, true))!.candidate.delivery.attempt, attempt); await lapse(later); }
  assert.equal(await claimJob(app, mac, repository, true), null);
  assert.equal(jobDelivery(await view(later))!.reason, "delivery_interrupted");

  // To-dos: the pull request by name once it is open; a job whose pull request is still due waits for it.
  forgetTodosStored();
  const who = { id: founder, label: "mady" };
  const texts = async (ref: string) => (await todosView(app, { people: ["mady", "advik"], viewer: who, today: "2026-12-22", jobTitle: workerJobTitle })).todos.filter(item => item.sourceRef === ref).map(item => item.text);
  assert.deepEqual(await texts(goal), ["Review the draft pull request for “Receive 28 of 30 caps”"]);
  const { goal: old } = await finish(null);
  assert.deepEqual(await texts(old), ["Review the result of “Receive 28 of 30 caps”"]);
  const { goal: due } = await finish(opens);
  assert.deepEqual(await texts(due), []);
  await ask(old);
  for (let job = await claimJob(app, mac, repository, true); job; job = await claimJob(app, mac, repository, true)) await recordResult(app, mac, { goal: job.goal, fence: job.fence, delivery: pull(job.goal, 42) });
  assert.deepEqual([await texts(due), await texts(old), await texts(old)], Array(3).fill(["Review the draft pull request for “Receive 28 of 30 caps”"]));

  // Judge jobs and checks never deliver, whatever their plan says, and a revoked Mac cannot be asked.
  for (const kind of ["assess", "steward"]) {
    const { goal: read, answer: plain } = await finish(opens, kind);
    assert.deepEqual(plain, { state: "awaiting_delivery" });
    await assert.rejects(ask(read), code("invalid_transition"));
    assert.equal(await claimJob(app, mac, repository, true), null);
  }
  await revokeDevice(app, mac.id);
  await assert.rejects(ask(later), code("mac_unavailable"));
});

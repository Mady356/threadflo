import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { Pool } from "pg";
import { authenticateWorker, claimJob, createEnrolment, enrolDevice, exchangeDeviceSecret, founderControl, heartbeat,
  issueWorkerToken, queueJob, recordResult, report, revokeDevice, verifyWorkerToken, workerOverview,
  type WorkerDevice } from "../lib/living-map/hq-worker";
import { contractDigest } from "./engineering-control-plane/phase4/contracts.mjs";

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

  // Nothing runs until a founder approves the exact plan.
  await assert.rejects(report(app, holder, { ...held, state: "running" }), code("approval_required"));
  await assert.rejects(report(app, holder, { ...held, state: "candidate_ready" }), code("invalid_transition"));
  await assert.rejects(report(app, holder, { ...held, state: "paused" }), code("invalid_transition"));
  await assert.rejects(report(app, holder, held), code("invalid_command", 400));
  assert.deepEqual(await report(app, holder, { ...held, state: "discovery" }), { state: "discovery", recorded: 0 });
  const plan = { interpretation: "Synthetic plan.", tasks: [{ id: "one", writes: ["lib/living-map/example.ts"] }] };
  await assert.rejects(report(app, holder, { ...held, state: "awaiting_plan_approval", plan: { note: "/Users/someone/private" } }), code("invalid_command", 400));
  await report(app, holder, { ...held, state: "awaiting_plan_approval", plan });
  const digest = contractDigest(spec, plan);
  assert.equal((await heartbeat(app, holder, held)).planSha256, digest);
  await assert.rejects(report(app, holder, { ...held, state: "running" }), code("approval_required"));
  await assert.rejects(founderControl(app, cofounder, { action: "approve_plan", goal, planSha256: "0".repeat(64) }), code("stale_plan"));
  await assert.rejects(founderControl(app, cofounder, { action: "approve_plan", goal: randomUUID(), planSha256: digest }), code("unknown_goal", 404));
  await founderControl(app, cofounder, { action: "approve_plan", goal, planSha256: digest });
  assert.equal((await heartbeat(app, holder, held)).approvedPlanSha256, digest);
  await report(app, holder, { ...held, state: "running" });

  // Events append once, even when a batch is retried.
  const events = [{ seq: 0, kind: "task.started", details: { task: "one" } }, { seq: 1, kind: "check.passed", details: { check: "types" } }];
  assert.equal((await report(app, holder, { ...held, events })).recorded, 2);
  assert.equal((await report(app, holder, { ...held, events: [...events, { seq: 2, kind: "model.usage" }] })).recorded, 1);
  await assert.rejects(report(app, holder, { ...held, events: [{ seq: 3, kind: "leak", details: { token: `sk-${"a".repeat(30)}` } }] }), code("invalid_command", 400));
  await assert.rejects(report(app, bystander, { ...held, events }), code("stale_claim"));
  assert.deepEqual((await workerOverview(app, goal)).events.map(event => [event.seq, event.kind, event.worker]),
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

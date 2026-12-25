import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import { Pool } from "pg";
import { NoteError, queueNewJob, retryJob } from "../lib/living-map/hq-slack-notes";
import { founderControl, WorkerError, workerOverview } from "../lib/living-map/hq-worker";

process.env.THREADFLO_HQ_WORKER_TOKEN_SECRET ??= randomBytes(32).toString("hex");

test("Work: a founder starts a job in HQ, starts a stopped one again and puts one away", async t => {
  const host = process.env.THREADFLO_HQ_TEST_SOCKET;
  assert.match(host ?? "", /^\/(?:private\/)?tmp\/threadflo-hq-pg\.[a-zA-Z0-9]+$/);
  const options = { host, database: "postgres", port: 56771 };
  const admin = new Pool(options), app = new Pool({ ...options, user: "threadflo_hq_runtime", max: 4 });
  t.after(async () => { await app.end(); await admin.end(); });
  if (!(await admin.query("SELECT to_regnamespace('threadflo_hq') AS found")).rows[0].found) {
    await admin.query("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE ROLE threadflo_hq_runtime LOGIN");
    for (const name of (await readdir(new URL("../supabase/hq/", import.meta.url))).filter(file => /^\d{3}_.*\.sql$/.test(file)).sort()) {
      await admin.query(await readFile(new URL("../supabase/hq/" + name, import.meta.url), "utf8"));
      if (name.startsWith("001")) await admin.query("GRANT threadflo_hq_writer TO threadflo_hq_runtime");
    }
  }
  const founder = randomUUID(), other = randomUUID();
  const pin = { repository: "https://example.com/work.git", baseline: "d".repeat(40), components: new Set(["module:purchase", "module:sales"]) };
  const row = async (goal: string) => (await admin.query("SELECT state, reason, control_by, queued_by, packet FROM threadflo_hq.worker_jobs WHERE goal=$1", [goal])).rows[0];
  const count = async () => (await admin.query("SELECT count(*)::int AS n FROM threadflo_hq.worker_jobs")).rows[0].n as number;
  const refused = (run: Promise<unknown>, code: string) => assert.rejects(run, (error: Error & { code?: string }) => {
    assert.ok(error instanceof NoteError || error instanceof WorkerError, String(error)); assert.equal(error.code, code); return true; });

  // ---------------------------------------------------------------- New work
  const key = randomUUID();
  const words = "On Purchase home, show how many pieces are still to arrive.";
  const queued = await queueNewJob(app, founder, { key, objective: "  " + words + "  ", component: "module:purchase" }, pin);
  assert.deepEqual([queued.goal, queued.state], [key, "queued"]);
  const first = await row(key);
  assert.deepEqual([first.state, first.queued_by, first.packet.kind, first.packet.spec.objective, first.packet.spec.baseline, first.packet.knowledge.pinned.components, first.packet.runner, first.packet.loop],
    ["queued", founder, "note", words, pin.baseline, ["module:purchase"], undefined, undefined]);
  // It is an ordinary job about a map item: both founders see it, with its title.
  assert.equal((await workerOverview(app, null)).jobs.find(job => job.goal === key)?.title, words);
  // The same press again queues nothing new.
  const before = await count();
  assert.deepEqual(await queueNewJob(app, founder, { key, objective: words, component: "module:purchase" }, pin), { goal: key, state: "queued", control: null, again: true });
  assert.equal(await count(), before);
  // A loop is kept; leaving HQ's notes out is recorded as such.
  const looped = await queueNewJob(app, founder, { key: randomUUID(), objective: words, component: "module:sales", loop: { rounds: "2", hours: "1", until: [] }, context: false }, pin);
  assert.deepEqual([(await row(looped.goal)).packet.loop, (await row(looped.goal)).packet.context], [{ rounds: "2", hours: "1", until: [] }, null]);
  // Refused, and nothing is queued: no key, no words, an item HQ does not know, something that looks like a secret, the cloud when it is not set up.
  const mark = await count();
  await refused(queueNewJob(app, founder, { objective: words, component: "module:purchase" }, pin), "invalid_command");
  await refused(queueNewJob(app, founder, { key: "not-a-uuid", objective: words, component: "module:purchase" }, pin), "invalid_command");
  await refused(queueNewJob(app, founder, { key: randomUUID(), objective: "   ", component: "module:purchase" }, pin), "invalid_command");
  await refused(queueNewJob(app, founder, { key: randomUUID(), objective: words, component: "module:nowhere" }, pin), "item_required");
  await refused(queueNewJob(app, founder, { key: randomUUID(), objective: words }, pin), "item_required");
  await refused(queueNewJob(app, founder, { key: randomUUID(), objective: "Use the key sk-ant-" + "a".repeat(40), component: "module:purchase" }, pin), "private_text");
  await refused(queueNewJob(app, founder, { key: randomUUID(), objective: words, component: "module:purchase", runner: "cloud" }, pin), "cloud_unset");
  await refused(queueNewJob(app, founder, { key: randomUUID(), objective: words, component: "module:purchase", runner: "moon" }, pin), "invalid_command");
  await refused(queueNewJob(app, founder, { key: randomUUID(), objective: words, component: "module:purchase", loop: { rounds: "99" } }, pin), "invalid_loop");
  assert.equal(await count(), mark);

  // ---------------------------------------------------------------- Dismiss
  // Only a stopped job can be put away. It keeps why it stopped.
  await refused(founderControl(app, founder, { action: "dismiss", goal: key }), "invalid_transition");
  await admin.query("UPDATE threadflo_hq.worker_jobs SET state='failed', reason='run_failed' WHERE goal=$1", [key]);
  assert.deepEqual(await founderControl(app, other, { action: "dismiss", goal: key }), { state: "cancelled", control: null });
  assert.deepEqual([(await row(key)).state, (await row(key)).reason, (await row(key)).control_by], ["cancelled", "run_failed", other]);
  await refused(founderControl(app, other, { action: "dismiss", goal: key }), "invalid_transition");
  await refused(founderControl(app, other, { action: "dismiss", goal: randomUUID() }), "unknown_goal");

  // ---------------------------------------------------------------- Start again
  await admin.query("UPDATE threadflo_hq.worker_jobs SET state='failed', reason='plan_rejected' WHERE goal=$1", [looped.goal]);
  const press = randomUUID();
  const again = await retryJob(app, other, { goal: looped.goal, key: press }, pin);
  assert.deepEqual([again.goal, again.state, again.from], [press, "queued", looped.goal]);
  const fresh = await row(press), old = await row(looped.goal);
  // The same words, item, loop and choice about HQ's notes, as a new job in the other founder's name. The stopped one is put away.
  assert.deepEqual([fresh.state, fresh.queued_by, fresh.packet.spec.objective, fresh.packet.knowledge.pinned.components, fresh.packet.loop, fresh.packet.context],
    ["queued", other, words, ["module:sales"], { rounds: "2", hours: "1", until: [] }, null]);
  assert.notEqual(fresh.packet.spec.note, old.packet.spec.note);
  assert.deepEqual([old.state, old.reason, old.control_by], ["cancelled", "plan_rejected", other]);
  // Pressing it twice starts it once. A job put away earlier can still be started again.
  const total = await count();
  assert.equal((await retryJob(app, other, { goal: looped.goal, key: press }, pin)).again, true);
  assert.equal(await count(), total);
  assert.equal((await retryJob(app, founder, { goal: key, key: randomUUID() }, pin)).state, "queued");
  // Not a job that is still going, not one HQ does not know, not a rating check, and not for an item that has left the map.
  await refused(retryJob(app, founder, { goal: press, key: randomUUID() }, pin), "not_a_job");
  await refused(retryJob(app, founder, { goal: randomUUID(), key: randomUUID() }, pin), "unknown_note");
  await refused(retryJob(app, founder, { goal: looped.goal }, pin), "invalid_command");
  const check = randomUUID();
  await admin.query("INSERT INTO threadflo_hq.worker_jobs(goal, packet, repository, queued_by, state, reason) VALUES ($1, $2, $3, $4, 'failed', 'run_failed')",
    [check, JSON.stringify({ goal: check, kind: "assess", spec: { repository: pin.repository, objective: "Judge" } }), pin.repository, founder]);
  await refused(retryJob(app, founder, { goal: check, key: randomUUID() }, pin), "not_a_job");
  await refused(retryJob(app, founder, { goal: looped.goal, key: randomUUID() }, { ...pin, components: new Set(["module:purchase"]) }), "item_required");
});

import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { Pool } from "pg";
import { partGoals, queuePart } from "../lib/living-map/hq-parts";
import { jobDelivery } from "../lib/living-map/hq-delivery";
import { readPlan } from "../lib/living-map/hq-work";
import { authenticateWorker, claimJob, createEnrolment, enrolDevice, founderControl, recordResult, report, workerOverview } from "../lib/living-map/hq-worker";
// @ts-ignore The Mac app is plain JavaScript with no type declarations, and is outside tsconfig.
import { partPlan } from "../hq-mac/parts.mjs";
// @ts-ignore
import { planDigest } from "../hq-mac/digest.mjs";

process.env.THREADFLO_HQ_WORKER_TOKEN_SECRET ??= randomBytes(32).toString("hex");
const code = (name: string) => ({ code: name });

/** The Mac's own plan for the real HQ Sales plan, through the real queue and roles. parts.test.mjs has the building. */
test("a part goes only to an app that builds parts, needs both approvals, opens a draft, and is never merged by the Mac", async t => {
  const host = process.env.THREADFLO_HQ_TEST_SOCKET;
  assert.match(host ?? "", /^\/(?:private\/)?tmp\/threadflo-hq-pg\.[a-zA-Z0-9]+$/);
  const options = { host, database: "postgres", port: 56771 };
  const admin = new Pool(options), app = new Pool({ ...options, user: "threadflo_hq_runtime", max: 4 });
  t.after(async () => { await app.end(); await admin.end(); });
  const sql = async (name: string) => admin.query(await readFile(new URL("../supabase/hq/" + name, import.meta.url), "utf8"));
  if (!(await admin.query("SELECT to_regnamespace('threadflo_hq') AS found")).rows[0].found) {
    await admin.query("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE ROLE threadflo_hq_runtime LOGIN");
    await sql("001_private_ledger.sql");
    await admin.query("GRANT threadflo_hq_writer TO threadflo_hq_runtime");
  }
  if (!(await admin.query("SELECT to_regclass('threadflo_hq.worker_jobs') AS found")).rows[0].found) await sql("003_worker.sql");

  const founder = randomUUID(), repository = "https://example.com/" + randomUUID(), pin = { repository, baseline: "e".repeat(40) };
  const mac = await authenticateWorker(app, "Bearer " + (await enrolDevice(app, { code: (await createEnrolment(app, founder)).code, name: "Part Mac" })).accessToken);
  await assert.rejects(queuePart(app, founder, "nope", pin), code("invalid_command"));
  const { goal } = await queuePart(app, founder, "hq-sales", pin);
  await assert.rejects(queuePart(app, founder, "hq-sales", pin), code("already_queued"));
  assert.deepEqual(await partGoals(app, [goal, randomUUID()]), [goal]);

  // An older app never gets it.
  assert.equal(await claimJob(app, mac, repository, true, true, true), null);
  const take = () => claimJob(app, mac, repository, true, true, true, true);
  const job = (await take())!;
  const { plan, error } = partPlan({ ...job.packet.spec, goal }, { text: await readFile("docs/plans/hq-sales.md", "utf8"), team: { builders: ["cursor", "claude"] }, delivery: "" });
  assert.equal(error, undefined);
  const planSha256 = planDigest(job.packet.spec, plan);
  assert.equal((await report(app, mac, { goal, fence: job.fence, state: "awaiting_plan_approval", plan }) as { planSha256: string }).planSha256, planSha256);
  const row = async () => (await workerOverview(app, goal)).jobs.find(item => item.goal === goal) as any;
  const shown = await row();
  assert.deepEqual([shown.kind, shown.part.plan, shown.small, shown.title], ["part", "docs/plans/hq-sales.md", false, "Build the next part of HQ Sales"]);
  const read = readPlan(shown.plan);
  assert.ok(read?.kind === "plan" && read.delivery?.opens && read.tasks.length === plan.tasks.length);
  assert.equal(await take(), null);

  await founderControl(app, founder, { action: "approve_plan", goal, planSha256 });
  const again = (await take())!, held = { goal, fence: again.fence };
  await assert.rejects(report(app, mac, { ...held, state: "running" }), code("mac_approval_required"));
  await report(app, mac, { ...held, events: [{ seq: 1, kind: "mac_approved", details: { planSha256 } }] });
  await report(app, mac, { ...held, state: "running" });
  await recordResult(app, mac, { ...held, candidate: { artifactSha256: "1".repeat(64), verificationKey: "2".repeat(64), verdict: "human_review", receipt: { objective: randomUUID() } } });
  const delivery = (await take())!;
  assert.equal(delivery.state, "candidate_ready");
  await recordResult(app, mac, { goal, fence: delivery.fence, delivery: { state: "opened", url: "https://github.com/Mady356/threadflo/pull/7", branch: "hq/job-" + goal.slice(0, 8), commit: "3".repeat(40) } });
  assert.equal(jobDelivery(await row())?.number, 7);
  // Merged on GitHub, by a person. The Mac is never asked to check or merge it.
  for (const action of ["check_pull_request", "merge_pull_request"]) await assert.rejects(founderControl(app, founder, { action, goal }), code("invalid_transition"));
  assert.equal(await take(), null);

  // The same part is not built twice from one commit. After a merge, HQ runs a new one.
  await assert.rejects(queuePart(app, founder, "hq-sales", pin), code("part_not_merged"));
  assert.ok((await queuePart(app, founder, "hq-sales", { ...pin, baseline: "f".repeat(40) })).goal);
});

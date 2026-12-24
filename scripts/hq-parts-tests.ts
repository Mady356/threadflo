import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { jobSize } from "../lib/living-map/hq-job-size";
import { partPacket } from "../lib/living-map/hq-parts";
import { findRepoPlan, partConfirms, partJob, repoPlans } from "../lib/living-map/hq-parts-view";
import { errorText, jobKindLabel, readPlan, reasonText } from "../lib/living-map/hq-work";

test("every plan HQ offers is a file on main that names its steps, files and checks", () => {
  assert.equal(new Set(repoPlans.map(plan => plan.id)).size, repoPlans.length);
  for (const plan of repoPlans) {
    assert.match(plan.file, /^docs\/plans\/[a-z0-9-]+\.md$/);
    assert.ok(existsSync(plan.file), plan.file);
    const text = readFileSync(plan.file, "utf8");
    assert.match(text, /^```paths$/m); assert.match(text, /^```mac-checks$/m);
  }
  for (const id of ["", "docs/plans/hq-sales.md", "constructor", 3, undefined]) assert.equal(findRepoPlan(id), null);
});
test("the packet names only the plan and the commit", () => {
  const packet = partPacket(randomUUID(), repoPlans[0], { repository: "https://example.com/r.git", baseline: "a".repeat(40) });
  assert.deepEqual([packet.kind, packet.spec.plan, packet.spec.policy, packet.spec.baseline], ["part", repoPlans[0].file, "repo-part-v1", "a".repeat(40)]);
  assert.throws(() => partPacket(randomUUID(), repoPlans[0], { repository: "r", baseline: "" }), { code: "baseline_configuration_required" });
});
test("what a founder sees: the open job, the plan's own words, big, and plain reasons", () => {
  const job = (state: string, goal: string, plan = repoPlans[0].file, kind = "part") => ({ kind, part: { plan }, state, goal });
  const jobs = [job("queued", "x", "docs/plans/other.md"), job("awaiting_delivery", "b"), job("running", "a"), job("running", "c", repoPlans[0].file, "note")];
  assert.deepEqual([partJob(jobs, repoPlans[0]).open?.goal, partJob(jobs, repoPlans[0]).last?.goal], ["a", "b"]);
  const plan = { format: "threadflo-hq-mac/part/1", kind: "part", confirms: "M1: merged", goal: "Demo", tasks: [{ files: ["lib/hq-demo/"], instructions: "1.1 A" }], limits: {} };
  assert.equal(partConfirms(plan), "M1: merged"); assert.equal(partConfirms({ ...plan, confirms: "" }), null); assert.equal(partConfirms({ ...plan, format: "x" }), null);
  assert.equal(readPlan(plan)?.kind, "plan"); assert.equal(jobSize(plan).size, "big"); assert.match(jobSize(plan).reason, /part of a plan/);
  assert.equal(jobKindLabel({ kind: "part" }), "Plan part"); assert.match(reasonText("part_nothing_passed"), /did not pass/); assert.match(errorText("part_not_merged"), /Merge/);
});

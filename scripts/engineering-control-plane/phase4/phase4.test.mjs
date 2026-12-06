import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { hash } from "../contract.mjs";
import { approvedPlan } from "./contracts.mjs";
import { appServerArgs } from "./app-server.mjs";
import { deliverLocal } from "./delivery.mjs";
import { WorkspaceStore } from "./state.mjs";
import { canRead, canWrite, toolsFor } from "./workspace.mjs";

const source = "lib/living-map/engineering-coordination.ts";
const fixture = "scripts/engineering-workspace-fixtures/coordination.test.ts";
const proposal = {
  interpretation: "Make blocked dependencies clear", systems: ["Living Map"], reads: [source], checks: ["living-map"],
  acceptance: ["The report lists unresolved dependencies"], risks: [], requirements: "Two scoped edits",
  tasks: [{ id: "regression", title: "Exercise fallback cases", depends: ["source"], writes: [fixture] },
    { id: "source", title: "Refine coordination reporting", depends: [], writes: [source] }],
};
const parse = change => approvedPlan(JSON.stringify({ ...proposal, ...change }), () => true);
const command = (store, id, action, other = {}) => {
  const goal = store.get(id);
  return store.dispatch("founder", { action, id, digest: goal.digest, fence: goal.fence, key: randomUUID(), ...other });
};
const create = (store, text = "Review engineering coordination") =>
  store.dispatch("founder", { action: "submit", key: randomUUID(), objective: text, priority: "normal" });

function discovery(store, id, plan = parse({})) {
  const goal = store.claim(id);
  const attempt = store.begin(id, goal.fence, goal.spec.budget);
  store.verifying(id, goal.fence, attempt.id, 1000);
  assert(store.discoveredWorkspace(id, goal.fence, attempt.id, plan));
  return store.workspace(id).plan_hash;
}

test("discovery has read-only capabilities and the plan cannot remove mandatory checks", () => {
  assert(canRead("lib/living-map"));
  assert(!canRead("app/internal/control-room/goals/private.ts"));
  assert(!canWrite("lib/living-map/control-room-sources.ts"));
  assert(!canWrite(".github/workflows/deploy.yml"));
  assert(!canWrite("app/internal/control-room/../../package.json"));
  assert(toolsFor("read").every(tool => !/check|edit/.test(tool.name)));
  const nativeDisabled = appServerArgs();
  for (const feature of ["shell_tool", "apps", "plugins", "browser_use", "computer_use", "hooks", "multi_agent_v2"]) assert(nativeDisabled.includes(feature));
  const plan = parse({ checks: [] });
  assert.deepEqual(plan.checks, ["types", "lint", "control-room"]);
  assert.deepEqual(plan.tasks.map(task => task.id), ["source", "regression"]);
  assert.throws(() => parse({ tasks: proposal.tasks.map(task => ({ ...task, depends: [task.id === "source" ? "regression" : "source"] })) }), /task_dependency_invalid/);
  assert.throws(() => parse({ checks: ["npm publish"] }), /invalid_plan/);
  assert.throws(() => parse({ tasks: [{ ...proposal.tasks[1], writes: ["scripts/control-room-tests.ts"] }] }), /invalid_task/);
});

test("two independent goals share an exclusive write scope and a durable dependency fence", t => {
  const store = new WorkspaceStore(":memory:");
  t.after(() => store.close());
  const first = create(store);
  const second = create(store, "A separate regression goal");
  const firstPlan = discovery(store, first);
  const secondPlan = discovery(store, second);
  assert.throws(() => command(store, first, "approve", { planDigest: secondPlan + "!" }), /stale_goal/);
  command(store, first, "approve", { planDigest: firstPlan });
  command(store, second, "approve", { planDigest: secondPlan });
  const claimed = store.claim(first);
  assert.equal(store.viewWorkspace(second).status, "blocked");
  assert.throws(() => store.claim(second), /owned by active goal/);
  const [edit, regression] = store.workspace(first).plan.tasks;
  const attempt = store.begin(first, claimed.fence, claimed.spec.budget);
  assert.throws(() => store.taskStart(first, claimed.fence, attempt.id, regression), /dependencies_unresolved/);
  store.taskStart(first, claimed.fence, attempt.id, edit);
  store.verifying(first, claimed.fence, attempt.id, 1200);
  assert(store.handoff(first, claimed.fence, attempt.id, edit, { [source]: "synthetic fixture" }));
  const next = store.begin(first, claimed.fence, claimed.spec.budget);
  store.taskStart(first, claimed.fence, next.id, regression);
  command(store, first, "cancel");
  store.verifying(first, claimed.fence, next.id, 1500);
  assert(!store.handoff(first, claimed.fence, next.id, regression, { [fixture]: "cancelled" }));
  store.stop(first, claimed.fence, "failed", "control");
  assert.equal(store.viewWorkspace(first).status, "cancelled");
  assert.equal(store.claim(second).status, "planning");
});

test("shared reads coexist while an ancestor write and a third concurrent attempt are blocked", t => {
  const store = new WorkspaceStore(":memory:");
  t.after(() => store.close());
  const a = create(store);
  const b = create(store);
  const c = create(store);
  store.write("INSERT INTO execution_reads VALUES(?,?)", a, source);
  store.write("INSERT INTO execution_reads VALUES(?,?)", b, source);
  store.write("INSERT INTO execution_paths VALUES(?,?)", c, "lib/Living-map");
  store.claim(a, process.pid, Date.now(), 2);
  store.claim(b, process.pid, Date.now(), 2);
  assert.equal(store.scopeConflict(c).path, source);
  assert.throws(() => store.claim(c, process.pid, Date.now(), 2), /execution_slot_unavailable/);
});

test("revision invalidates the proposed approval and local delivery is separately authorized", t => {
  const store = new WorkspaceStore(":memory:");
  t.after(() => store.close());
  const id = create(store);
  const digest = discovery(store, id);
  const old = store.get(id);
  command(store, id, "revise", { objective: "Revised founder decision" });
  assert.throws(() => store.dispatch("founder", { action: "approve", id, digest: old.digest, fence: old.fence,
    planDigest: digest, key: randomUUID() }), /stale_goal/);
  assert.throws(() => deliverLocal(store, "/unused", "/unused", id), /delivery_not_authorized/);
});

test("evidence recovered from an unavailable reviewer cannot authorize delivery on its own", t => {
  const store = new WorkspaceStore(":memory:");
  t.after(() => store.close());
  const id = create(store);
  command(store, id, "approve", { planDigest: discovery(store, id) });
  const goal = store.claim(id);
  const patch = "declarative fixture patch bytes";
  const artifact = { patch, sha256: hash(patch), name: "candidate.patch" };
  const verdict = { source: goal.spec.baseline, artifact: artifact.sha256, passed: true,
    checks: [{ check: "types", candidate: artifact.sha256, passed: true }] };
  assert.throws(() => store.holdForHuman(id, goal.fence, { ...verdict, source: "other" }, artifact), /artifact_integrity_failed/);
  assert(store.holdForHuman(id, goal.fence, verdict, artifact));
  assert.equal(store.workspaceArtifact(id).verified, false);
  assert.throws(() => command(store, id, "authorize_delivery", { patch: artifact.sha256 }), /invalid_transition/);
  assert.throws(() => command(store, id, "resolve", { decision: "accept", patch: "other" }), /invalid_transition/);
  command(store, id, "resolve", { decision: "accept", patch: artifact.sha256 });
  assert.equal(store.workspaceArtifact(id).verified, true);
  assert.equal(store.viewWorkspace(id).deliveryApproved, false);
  command(store, id, "authorize_delivery", { patch: artifact.sha256 });
  assert.equal(store.viewWorkspace(id).deliveryApproved, true);
});

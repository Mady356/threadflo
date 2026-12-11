import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { test } from "node:test";
import { hash, json } from "../contract.mjs";
import { approvedPlan, readReview, verifierIdentity } from "./contracts.mjs";
import { appServerArgs } from "./app-server.mjs";
import { deliverLocal } from "./delivery.mjs";
import { checkedPolicy, destinationOf, observeCandidateCI, publishDraft } from "./github-delivery.mjs";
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
  assert.deepEqual(plan.checks, ["types", "lint", "control-room", "living-map", "engineering-context", "coordination-witness"]);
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
    verification: verifierIdentity(goal.spec, artifact.sha256, { recipe: "fixture" }),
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

test("verifier inputs and exact candidate bind a reviewer verdict", () => {
  const spec = { repository: "fixture", baseline: "base" };
  const subject = verifierIdentity(spec, "candidate", { image: "one", recipe: "trusted" });
  const review = { result: "ready", source: subject.source, artifact: subject.artifact, verification: subject.key,
    finding: "Approved scope and all required checks.", limitations: ["Fixture execution only."], paths: [] };
  assert.deepEqual(readReview(json(review), subject, []), review);
  for (const changed of [
    verifierIdentity(spec, "different", subject.inputs),
    verifierIdentity({ ...spec, baseline: "advanced" }, "candidate", subject.inputs),
    verifierIdentity(spec, "candidate", { ...subject.inputs, image: "other" }),
    verifierIdentity(spec, "candidate", { ...subject.inputs, recipe: "other" }),
  ]) assert.throws(() => readReview(json(review), changed, []), /invalid_review/);
  assert.throws(() => readReview(json({ ...review, result: "changes_requested", paths: ["other.ts"] }), subject, [source]), /invalid_review/);
});

test("request changes retains authority and observed usage while revoking old delivery", t => {
  const store = new WorkspaceStore(":memory:");
  t.after(() => store.close());
  const id = create(store);
  command(store, id, "approve", { planDigest: discovery(store, id) });
  const goal = store.claim(id);
  const attempt = store.begin(id, goal.fence, goal.spec.budget);
  store.progress(id, goal.fence, attempt.id, "model.usage", { input: 700, output: 300 });
  store.verifying(id, goal.fence, attempt.id, 1000);
  const patch = "first fixture patch";
  const first = { patch, sha256: hash(patch), name: "candidate.patch" };
  const verification = verifierIdentity(goal.spec, first.sha256, { recipe: "fixture" });
  assert(store.settle(id, goal.fence, attempt.id, { passed: true, source: goal.spec.baseline, artifact: first.sha256, verification },
    { result: "ready", finding: "First candidate reviewed." }, first));
  command(store, id, "authorize_delivery", { patch: first.sha256 });
  assert.throws(() => command(store, id, "request_changes", { patch: "other", text: "Reconsider the bounded fixture." }), /invalid_transition/);
  command(store, id, "request_changes", { patch: first.sha256, text: "Reconsider the bounded fixture." });
  const view = store.viewWorkspace(id);
  assert.equal(view.approved, store.workspace(id).plan_hash);
  assert.equal(view.stage, "correction");
  assert.equal(view.artifact, null);
  assert.equal(view.deliveryApproved, false);
  assert.equal(view.candidates[0].digest, first.sha256);
  assert.deepEqual(view.accounting.observed, { input: 700, output: 300 });
  assert.equal(store.pendingCorrection(id).artifact, first.sha256);
  assert.throws(() => command(store, id, "authorize_delivery", { patch: first.sha256 }), /invalid_transition/);
  const retry = store.claim(id);
  store.stop(id, retry.fence, "failed", "model_token_budget");
  assert.equal(store.viewWorkspace(id).correctionRetry, true);
  command(store, id, "resume");
  assert.equal(store.get(id).status, "queued");
  assert.equal(store.workspace(id).stage, "correction");
  assert.equal(store.pendingCorrection(id).artifact, first.sha256);
  assert.deepEqual(store.viewWorkspace(id).accounting.observed, { input: 700, output: 300 });
  const resumed = store.claim(id);
  const repair = store.begin(id, resumed.fence, resumed.spec.budget);
  store.verifying(id, resumed.fence, repair.id, 500);
  assert.equal(store.correctionHandoff(id, resumed.fence, repair.id, { [source]: "corrected source" }, [source], hash("corrected artifact")), true);
  assert.equal(store.workspace(id).stage, "implementation");
  assert.deepEqual(store.viewWorkspace(id).tasks[0].handoff.paths, [source]);
});

test("changed integration base invalidates approval and selectively requires replanning", t => {
  const store = new WorkspaceStore(":memory:");
  t.after(() => store.close());
  const id = create(store);
  const approved = discovery(store, id);
  const goal = store.get(id);
  const selection = { baseline: "e".repeat(40), repository: goal.spec.repository, ref: "refs/heads/codex/engineering-v1-integration" };
  const request = (action, extra) => store.dispatch("founder", { action, id, digest: goal.digest, fence: goal.fence, key: randomUUID(), ...extra }, selection);
  assert.equal(store.viewWorkspace(id, selection).baselineUpdate.current, selection.baseline);
  assert.throws(() => request("approve", { planDigest: approved }), /baseline_advanced/);
  request("replan");
  const next = store.viewWorkspace(id, selection);
  assert.equal(next.source, selection.baseline);
  assert.equal(next.approved, null);
  assert.equal(next.baselineUpdate, null);
  assert.equal(next.attempts, 1);
});

test("publication requires a signed current policy, checks destination before push and validates CI head", async () => {
  const target = destinationOf("github:reviewer/threadflo#codex/engineering-v1-integration");
  const source = "a".repeat(40), candidate = "b".repeat(40), file = "engineering-control-plane.yml", content = Buffer.from("trusted workflow");
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const policy = { repository: target.name, repositoryId: 12, base: target.branch, source,
    headPrefix: "codex/engineering-review/", deploymentActions: "none", externalDeployIntegrations: "none",
    observedAt: Date.now(), workflows: [{ file, sha256: hash(content) }] };
  const packet = { policy, signature: sign(null, Buffer.from(json(policy)), privateKey).toString("base64") };
  const key = publicKey.export({ format: "pem", type: "spki" });
  assert.throws(() => checkedPolicy({ ...packet, policy: { ...policy, repositoryId: 13 } }, key, target, source), /deployment_policy_unproven/);
  assert.throws(() => checkedPolicy(packet, key, target, source, policy.observedAt + 16 * 60_000), /deployment_policy_unproven/);
  const trusted = checkedPolicy(packet, key, target, source);
  const delivery = { source, candidate, branch: "codex/engineering-review/" + randomUUID() + "-123456789abc", sha256: "c".repeat(64) };
  const prefix = "/repos/" + target.name;
  let hooks = [{}], pushed = 0, draft = null;
  const api = async (path, options) => {
    if (path === prefix) return { id: 12, full_name: target.name, private: true };
    if (path === prefix + "/git/ref/heads/" + target.branch) return { object: { sha: source } };
    if (path === prefix + "/git/ref/heads/" + delivery.branch) return pushed ? { object: { sha: candidate } } : null;
    if (path === prefix + "/hooks?per_page=1") return hooks;
    if (path.includes("/contents/.github/workflows?")) return [{ name: file, type: "file" }];
    if (path.includes("/contents/.github/workflows/")) return { encoding: "base64", content: content.toString("base64") };
    if (path.includes("/pulls?")) return draft ? [draft] : [];
    if (path === prefix + "/pulls" && options?.method === "POST") {
      assert(options.body.draft);
      draft = { draft: true, state: "open", head: { sha: candidate }, base: { sha: source }, number: 8 };
      return draft;
    }
    throw new Error("fixture API request not expected");
  };
  await assert.rejects(() => publishDraft(api, () => pushed++, target, delivery, trusted), /deployment_policy_unproven/);
  assert.equal(pushed, 0);
  hooks = [];
  assert.equal((await publishDraft(api, () => pushed++, target, delivery, trusted)).number, 8);
  assert.equal((await publishDraft(api, () => pushed++, target, delivery, trusted)).number, 8);
  assert.equal(pushed, 1);
  const ci = await observeCandidateCI(async path => path.endsWith("/jobs")
    ? { jobs: [{ head_sha: candidate, steps: [{ name: "Engineering Context", conclusion: "failure" }] }] }
    : { workflow_runs: [{ head_sha: source }, { id: 45, head_sha: candidate, path: ".github/workflows/engineering-control-plane.yml",
      event: "pull_request", status: "completed", conclusion: "failure" }] }, target, delivery);
  assert.deepEqual(ci.failures, ["Engineering Context"]);
  assert.equal(ci.candidate, candidate);
  const otherRun = { id: 46, head_sha: source, path: ".github/workflows/engineering-control-plane.yml",
    event: "pull_request", status: "completed", conclusion: "success" };
  assert.equal((await observeCandidateCI(async () => ({ workflow_runs: [otherRun] }), target, delivery)).state, "pending");
  await assert.rejects(() => observeCandidateCI(async path => path.endsWith("/jobs")
    ? { jobs: [{ head_sha: source }] }
    : { workflow_runs: [{ ...otherRun, head_sha: candidate }] }, target, delivery), /ci_candidate_mismatch/);
});

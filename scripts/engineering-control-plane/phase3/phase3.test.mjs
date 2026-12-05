import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { hash } from "../contract.mjs";
import { draftSpec } from "../phase2/profiles.mjs";
import { goalSpec, readChange, readPlan } from "./policies.mjs";
import { PlanStore } from "./state.mjs";
import { architecture, patchFor } from "./verify.mjs";
import { recoverPlan } from "./worker.mjs";

const file = "app/internal/control-room/control-room-model.ts";
const added = "app/internal/control-room/release-evidence-state.ts";
const actor = "local-founder";
const input = {
  policy: "internal", objective: "Check release evidence", paths: [file, added], instructions: [],
  checks: [{ file, name: "status", args: [], expected: "valid" }],
};
const proposal = { summary: "Inspect scope", files: [file, added], risks: [], verification: "Run fixture" };
const source = 'export function status() { return "invalid"; }\n';
const repaired = 'export function status() { return "valid"; }\n';
const command = (store, id, action, extra = {}) => {
  const { digest, fence } = store.get(id);
  return store.send(actor, { id, action, digest, fence, key: randomUUID(), ...extra });
};

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), "threadflo-policy-test-"));
  const store = new PlanStore(join(root, "goal.sqlite"));
  t.after(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
  return { root, store };
}

function plan(store, id) {
  const goal = store.claim(id);
  const attempt = store.begin(id, goal.fence, goal.spec.budget);
  store.verifying(id, goal.fence, attempt.id, 1000);
  store.discovered(id, goal.fence, attempt.id, proposal, "snapshot", 22);
  return store.phase(id).plan_hash;
}

test("a plan cannot enlarge source authority, run external code, or change acceptance", t => {
  const spec = goalSpec(input);
  assert.throws(() => goalSpec({ ...input, paths: [file, "../../.env"] }), /invalid_goal/);
  assert.throws(() => readPlan(JSON.stringify(proposal), goalSpec({ ...input, policy: "investigation" })), /plan_scope_denied/);
  assert.throws(() => readPlan(JSON.stringify({ ...proposal, files: ["app/internal/control-room/goals/secret.ts"] }), spec), /plan_scope_denied/);
  assert.throws(() => readChange(JSON.stringify({ changes: [{ path: added, source }] }), [file]), /patch_scope_denied/);
  assert.throws(() => readChange(JSON.stringify({ changes: [{ path: file, source }], checks: [] }), [file]), /invalid_proposal/);
  for (const code of ['import x from "node:fs";', 'export * from "node:child_process";', 'export function status() { return import("./secret"); }']) {
    assert.throws(() => architecture({ [file]: code }, { [file]: code }), /candidate_capability_denied/);
  }
  const { root } = setup(t);
  const patch = patchFor(root, { [file]: source, [added]: null }, { [file]: repaired, [added]: repaired }, [file, added]);
  assert.deepEqual(patch.paths, [file, added]);
  assert.equal(patch.sha256, hash(patch.patch));
  assert.match(patch.patch, /new file mode 100644/);
  assert.throws(() => patchFor(root, { [file]: source }, { [file]: source }, [file]), /no_progress/);
});

test("scope approval is exact; advisory instructions preserve checks and path ownership", t => {
  const { store } = setup(t);
  const send = { action: "create", key: randomUUID(), spec: input };
  const id = store.send(actor, send);
  assert.equal(store.send(actor, send), id);
  assert.throws(() => store.send(actor, { ...send, spec: { ...input, objective: "Different" } }), /idempotency_conflict/);
  const first = plan(store, id);
  assert.throws(() => command(store, id, "approve", { planDigest: "old" }), /stale_goal/);
  command(store, id, "note", { note: "Preserve existing callers." });
  assert.equal(store.phase(id).plan_hash, first);
  assert.deepEqual(store.get(id).spec.checks, input.checks);
  command(store, id, "approve", { planDigest: first });
  const goal = store.claim(id);
  assert.deepEqual(store.phase(id).notes, ["Preserve existing callers."]);
  const attempt = store.begin(id, goal.fence, goal.spec.budget);

  const restricted = draftSpec({ profile: "evidence-time", objective: "Check date", requirements: [] });
  // Cross-phase contention is tested on a shared ledger with an existing tasks path.
  const other = randomUUID();
  store.write("INSERT INTO goals(id,spec,digest,status) VALUES(?,?,?,'queued')", other, "{}", "legacy");
  store.write("INSERT INTO approvals VALUES(?,?,?,?)", other, "legacy", "legacy profile fixture", Date.now());
  store.write("INSERT INTO tasks VALUES(?,?,?,?)", other, restricted.repository.origin, file, "legacy ownership");
  assert.throws(() => store.claim(other), /owned by active goal/);

  command(store, id, "cancel");
  store.verifying(id, goal.fence, attempt.id, 150);
  assert.equal(store.verified(id, goal.fence, attempt.id, "fixture", { passed: true },
    { name: "candidate.patch", patch: repaired, sha256: hash(repaired) }), false);
  store.stop(id, goal.fence, "paused", "shutdown");
  assert.equal(store.get(id).status, "cancelled");
  assert.throws(() => store.viewedArtifact(id), /artifact_unavailable/);
});

test("dead-owner recovery fences stale progress and retains unsettled token reservation", async t => {
  const { store } = setup(t);
  const id = store.send(actor, { action: "create", key: randomUUID(), spec: input });
  const goal = store.claim(id, 2147483000);
  const attempt = store.begin(id, goal.fence, goal.spec.budget);
  store.progress(id, goal.fence, attempt.id, "turn.completed", { input: 50_000, output: 2000 });
  const removed = [];
  assert.equal(await recoverPlan(store, { remove: name => removed.push(name) }, id), true);
  assert.deepEqual(removed, ["tf-eng-" + id.replaceAll("-", "") + "-1-c"]);
  assert.equal(store.get(id).status, "paused");
  assert.equal(store.details(id).budgetTokens, 52_000);
  assert.throws(() => store.progress(id, goal.fence, attempt.id, "turn.started"), /lost ownership/);
  command(store, id, "resume");
  assert.equal(store.claim(id).fence, goal.fence + 2);
});

test("artifact readback enforces the exact verified bytes", t => {
  const { store } = setup(t);
  const id = store.send(actor, { action: "create", key: randomUUID(), spec: input });
  command(store, id, "approve", { planDigest: plan(store, id) });
  const goal = store.claim(id);
  const attempt = store.begin(id, goal.fence, goal.spec.budget);
  store.verifying(id, goal.fence, attempt.id, 1300);
  const artifact = { name: "candidate.patch", patch: repaired, sha256: hash(repaired) };
  store.verified(id, goal.fence, attempt.id, "independent_fixture", { passed: true }, artifact);
  assert.equal(store.viewedArtifact(id).patch, repaired);
  store.write("UPDATE v2_artifacts SET patch='changed' WHERE attempt=?", attempt.id);
  assert.throws(() => store.viewedArtifact(id), /artifact_integrity_failed/);
});

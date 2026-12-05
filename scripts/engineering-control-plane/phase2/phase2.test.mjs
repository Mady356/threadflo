import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { hash } from "../contract.mjs";
import { draftSpec, approvedProfile, inspectReplacement, profiles } from "./profiles.mjs";
import { GoalStore, artifactReadback } from "./state.mjs";

const actor = "54000000-0000-4000-8000-000000000001";
const draft = { objective: "Correct evidence time handling", profile: "evidence-time", requirements: ["Preserve UTC display"] };
const expected = ({ revision, digest, fence }) => ({ revision, digest, fence });
const create = (store, key = randomUUID()) => store.command(actor, { action: "create", key, draft });
const send = (store, id, action, extras = {}) => store.command(actor, {
  action, key: randomUUID(), id, expected: expected(store.view(id)), ...extras,
});
const queue = (store) => {
  const id = create(store);
  send(store, id, "approve");
  send(store, id, "start");
  return id;
};

test("a signed-in route can bind immutable approvals to a draft revision and deduplicate commands", () => {
  const store = new GoalStore(":memory:");
  try {
    const key = randomUUID();
    const id = create(store, key);
    assert.equal(create(store, key), id);
    assert.throws(() => store.command(actor, { action: "create", key, draft: { ...draft, objective: "Another objective" } }), /idempotency_conflict/);
    assert.throws(() => store.command("forged", { action: "create", key, draft }), /invalid_command/);
    const old = store.view(id);
    send(store, id, "edit", { draft: { ...draft, requirements: ["Retain valid offsets"] } });
    assert.equal(store.view(id).revision, 2);
    assert.throws(() => send(store, id, "approve", { expected: expected(old) }), /stale_goal/);
    send(store, id, "approve");
    assert.throws(() => send(store, id, "edit", { draft }), /invalid_transition/);
    const request = { action: "start", id, key: randomUUID(), expected: expected(store.view(id)) };
    assert.equal(store.command(actor, request), store.command(actor, request));
    const first = store.claim(id);
    assert.throws(() => store.claim(id), /Cannot dispatch/);
    assert.throws(() => send(store, id, "cancel", { expected: expected(old) }), /stale_goal/);
    assert.equal(first.fence, 1);
  } finally { store.close(); }
});

test("the controller can only replace the approved function and rejects attempts to alter verification or path scope", () => {
  for (const key of ["path", "command", "criteria", "budgets"]) {
    assert.throws(() => draftSpec({ ...draft, [key]: "override" }), /invalid_goal/);
  }
  const before = "const a = 1;\nexport function formatTime(input: string) { return input; }\nexport const untouched = a;\n";
  const allowed = "export function formatTime(input: string) { return input.trim(); }";
  assert.equal(inspectReplacement(before, "formatTime", JSON.stringify({ replacement: allowed })),
    `const a = 1;\n${allowed}\nexport const untouched = a;\n`);
  assert.throws(() => inspectReplacement(before, "formatTime", JSON.stringify({ replacement: allowed }), { guardOnly: true }), /patch_scope_denied/);
  const guarded = 'export function formatTime(input: string) { if (!input) return "Time unavailable"; return input; }';
  assert.match(inspectReplacement(before, "formatTime", JSON.stringify({ replacement: guarded }), { guardOnly: true }), /Time unavailable/);
  for (const replacement of [
    `${allowed}\nexport function other() {}`,
    'export function formatTime(input: string) { return import("node:fs"); }',
    'export function formatTime(input: string) { return process.env; }',
    'export function formatTime(input: number) { return input; }',
  ]) assert.throws(() => inspectReplacement(before, "formatTime", JSON.stringify({ replacement })), /patch_scope_denied/);
  const spec = draftSpec(draft);
  assert.equal(approvedProfile(spec, hash(JSON.stringify(spec))).name, "formatTime");
  assert.throws(() => approvedProfile({ ...spec, policy: { ...spec.policy, criteria: [] } }, hash(JSON.stringify(spec))), /reviewed_policy_changed/);
});

test("reconnect projects only public events, rejects stale attempts, and retains interrupted usage", () => {
  const dir = mkdtempSync(join(tmpdir(), "threadflo-v2-ledger-"));
  const path = join(dir, "state.sqlite");
  let store = new GoalStore(path);
  try {
    const id = queue(store);
    const conflicting = queue(store);
    const priorPid = spawnSync(process.execPath, ["-e", ""]).pid;
    const { fence, spec } = store.claim(id, priorPid);
    assert.throws(() => store.claim(conflicting), /Task path owned/);
    const attempt = store.begin(id, fence, spec.budget);
    const nativeThread = randomUUID();
    store.progress(id, fence, attempt.id, "thread.started", { thread: nativeThread });
    store.progress(id, fence, attempt.id, "turn.completed", { input: 60_000, output: 1_000, transcript: "private transcript" });
    store.close();
    store = new GoalStore(path);
    assert.doesNotMatch(JSON.stringify(store.overview(id)), new RegExp(`${nativeThread}|private transcript`));
    store.recover(id);
    assert.equal(store.view(id).status, "paused");
    assert.equal(store.status(id).attempts[0].tokens, 61_000);
    send(store, id, "resume");
    const resumed = store.claim(id);
    assert.throws(() => store.progress(id, fence, attempt.id, "turn.started"), /lost ownership/);
    const next = store.begin(id, resumed.fence, spec.budget);
    assert.throws(() => store.verifying(id, resumed.fence, attempt.id, 1), /lost ownership/);
    send(store, id, "cancel");
    store.verifying(id, resumed.fence, next.id, 2);
    assert.equal(store.verified(id, resumed.fence, next.id, "digest", { passed: false }), false);
    store.stop(id, resumed.fence, "paused", "requested");
    assert.equal(store.view(id).status, "cancelled");
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
});

test("an artifact's scope and digest must both survive readback", () => {
  const path = profiles["evidence-time"].path;
  const patch = `--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-old\n+new\n`;
  const artifact = { patch, sha256: hash(patch) };
  assert.deepEqual(artifactReadback(artifact, path), artifact);
  assert.throws(() => artifactReadback({ ...artifact, patch: patch + "+changed\n" }, path), /artifact_integrity_failed/);
  const extra = patch + "--- a/scripts/checks.mjs\n+++ b/scripts/checks.mjs\n";
  assert.throws(() => artifactReadback({ patch: extra, sha256: hash(extra) }, path), /artifact_integrity_failed/);
});

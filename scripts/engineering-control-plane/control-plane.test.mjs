import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { assertRecovery } from "../recovery-conformance.ts";
import { alive, Store } from "./store.mjs";
import { demo, fixtureDigest, normalizeCases, parseProposal, validateGoal, verifyFixture } from "./contract.mjs";
import { codexArgs, codexTurn, localEnvironment } from "./codex.mjs";
import { newPatch } from "./run.mjs";

const fixture = normalizeCases(JSON.parse(readFileSync(new URL("../fixtures/recovery-conformance-cases.json", import.meta.url), "utf8")));
const session = "00000000-0000-4000-8000-000000000020";

function approved(store, id = demo.id) {
  const input = { ...demo, id };
  const digest = store.submit(input);
  store.approve(id, digest, "Isolated test");
  return digest;
}

test("reviewed profile, proposal schema and fixed Codex credentials boundary reject expansion", () => {
  assert.throws(() => validateGoal({ ...demo, repository: { ...demo.repository, writePath: "../../.codex/auth.json" } }), /reviewed Phase 1/);
  assert.throws(() => validateGoal({ ...demo, authority: { ...demo.authority, modelTools: ["shell"] } }), /reviewed Phase 1/);
  assert.throws(() => parseProposal(JSON.stringify({ plan: ["case"], cases: [{ ...fixture[0], command: "anything" }] })), /Invalid fixture fields/);
  assert.throws(() => parseProposal(JSON.stringify({ plan: ["case"], cases: fixture, status: "completed" })), /Invalid implementation plan/);
  assert.throws(() => codexArgs("/fixture", "/schema", "--last"), /Invalid saved/);
  const args = codexArgs("/fixture", "/schema", session);
  for (const flag of ["read-only", "never", "shell_tool", "apps", "plugins", "skill_search", "mcp_servers={}", 'web_search="disabled"', "project_doc_max_bytes=0", "--ignore-user-config"]) assert(args.includes(flag));
  assert(args.includes("resume") && args.includes(session));
  assert(!Object.keys(localEnvironment).some(key => /TOKEN|KEY|DATABASE|SUPABASE|PROXY|NODE_OPTIONS/.test(key)));
});

test("reviewable recovery fixture catches both wrong disposition and duplicate effects", () => {
  assert.deepEqual(verifyFixture(fixture, assertRecovery), { passed: true, missing: [], wrong: [], checked: 4 });
  assert.equal(verifyFixture(fixture.slice(1), assertRecovery).passed, false);
  assert.equal(verifyFixture([...fixture.slice(1), fixture[1]], assertRecovery).passed, false);
  const inverted = fixture.map(row => ({ ...row, expected: row.expected === "accept" ? "reject" : "accept" }));
  assert.equal(verifyFixture(inverted, assertRecovery).wrong.length, 4);
  assert.equal(fixtureDigest(fixture), fixtureDigest([...fixture].reverse()));
  assert.match(newPatch(demo.repository.writePath, fixture), /^diff --git a\/scripts\/fixtures\/recovery-conformance-cases\.json b\//);
});

test("approval, idempotency, conflicting ownership, recovery and fenced writes survive reopening", () => {
  const temp = mkdtempSync(join(tmpdir(), "threadflo-plane-test-"));
  const database = join(temp, "state.sqlite");
  let first = new Store(database);
  const other = new Store(database);
  try {
    const id = demo.id;
    const digest = first.submit(demo);
    assert.throws(() => other.claim(id), /awaiting_approval/);
    assert.throws(() => first.approve(id, "incorrect", "test"), /exact goal digest/);
    assert.equal(other.submit(demo), digest);
    first.approve(id, digest, "test");
    approved(other, "conflicting-objective");
    const deadPid = spawnSync(process.execPath, ["-e", ""]).pid;
    const claim = first.claim(id, deadPid);
    assert.throws(() => other.claim(id), /planning/);
    assert.throws(() => other.claim("conflicting-objective"), /Task path owned/);
    const attempt = first.begin(id, claim.fence, demo.budget);
    first.progress(id, claim.fence, attempt.id, "process.started", { pid: deadPid });
    first.progress(id, claim.fence, attempt.id, "thread.started", { thread: session });
    first.close();
    first = new Store(database);
    first.recover(id);
    assert.equal(first.get(id).status, "paused");
    assert.equal(first.status(id).attempts[0].tokens, demo.budget.reservePerTurn);
    assert.equal(first.status(id).attempts[0].status, "interrupted");
    const resumed = first.claim(id);
    assert(resumed.fence > claim.fence);
    assert.equal(first.status(id).session.thread, session);
    assert.throws(() => other.progress(id, claim.fence, attempt.id, "late"), /lost ownership/);
    assert.throws(() => other.recover(id), /still owns/);
    assert.equal(first.begin(id, resumed.fence, demo.budget, resumed.deadline), null);
    const next = first.begin(id, resumed.fence, demo.budget);
    first.verifying(id, resumed.fence, next.id, 10);
    assert.throws(() => first.verified(id, resumed.fence, next.id, "digest", { passed: true }), /passing evidence/);
    other.control(id, "cancel");
    assert.equal(first.verified(id, resumed.fence, next.id, "digest", { passed: true }, { name: "candidate", sha256: "hash" }), false);
    first.stop(id, resumed.fence, "paused", "test");
    assert.equal(first.get(id).status, "cancelled");
    assert.deepEqual(first.status(id).artifacts, []);
  } finally {
    first.close();
    other.close();
    rmSync(temp, { recursive: true, force: true });
  }
});

test("pause and cancellation kill a live child; forbidden tool events also halt execution", async () => {
  for (const action of ["pause", "cancel", "unexpected_tool_event"]) {
    let child;
    let visible = false;
    const script = action === "unexpected_tool_event"
      ? `console.log(JSON.stringify({type:"item.started",item:{type:"command_execution"}})); setInterval(()=>{},1000)`
      : "setInterval(()=>{},1000)";
    const expected = new RegExp(action);
    await assert.rejects(codexTurn({
      directory: tmpdir(), schema: "/synthetic", prompt: "synthetic fixture", timeout: 3_000,
      poll: () => visible && action !== "unexpected_tool_event" ? action : null,
      progress: kind => { if (kind === "process.started") visible = true; },
    }, () => {
      child = spawn(process.execPath, ["-e", script], { detached: true, stdio: ["pipe", "pipe", "ignore"] });
      return child;
    }), expected);
    assert.equal(alive(child.pid), false);
  }
});

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { containerName, dockerClient, evaluateModules, proveIsolation } from "../phase2/sandbox.mjs";
import { PlanStore } from "./state.mjs";
import { snapshot, verify } from "./verify.mjs";
import { runPlan } from "./worker.mjs";

process.umask(0o077);
const root = mkdtempSync(join(tmpdir(), "threadflo-policy-isolation-"));
const node = "app/internal/control-room/fixture.mjs";
const name = containerName(randomUUID(), 1);
const probe = `
let calls = 0;
export function check(value) {
  calls++;
  let globalsFrozen = false;
  try { JSON.parse = () => "fake"; } catch { globalsFrozen = true; }
  let constructorDenied = false;
  try { []["constructor"]["constructor"]("return 1")(); } catch { constructorDenied = true; }
  return [calls, value, globalsFrozen, constructorDenied, typeof process, typeof require, typeof fetch];
}
`;
let docker;
try {
  docker = dockerClient(root);
  const proof = await proveIsolation(docker, root, name);
  const inputs = ["first", "second"].map(value => ({ file: node, name: "check", args: [value] }));
  const results = await evaluateModules({ docker, root, name, files: { [node]: probe }, calls: inputs });
  assert.deepEqual(results.map(result => result.value), inputs.map(({ args }) => [1, args[0], true, true, "undefined", "undefined", "undefined"]));
  const denied = await evaluateModules({ docker, root, name, files: { [node]: 'import "node:fs"; export function check() { return true; }' }, calls: inputs });
  assert.deepEqual(denied, [{ ok: false }, { ok: false }]);
  const forged = await verify({ docker, root, name, files: { [node]: 'export function check() { return { ok: true, value: "forged" }; }' },
    checks: [{ file: node, name: "check", args: [], expected: "authoritative" }] });
  assert.equal(forged.passed, false);
  // This deterministic correction fixture is separate from the live Codex demonstrations.
  const store = new PlanStore(join(root, "correction.sqlite"));
  try {
    const demonstrations = JSON.parse(readFileSync(new URL("../../../docs/release/engineering-control-plane-phase3/goals.json", import.meta.url)));
    const file = demonstrations.defect.paths[0];
    const actor = "correction-fixture";
    const id = store.send(actor, { action: "create", key: randomUUID(), spec: demonstrations.defect });
    const original = snapshot(process.cwd(), store.get(id).spec).files[file];
    const thread = randomUUID();
    let implementationTurns = 0;
    const invoke = async options => {
      options.progress("thread.started", { thread });
      options.progress("turn.completed", { input: 11, output: 7 });
      const input = JSON.parse(options.prompt.split("\n\n").at(-1));
      if (input.stage === "discovery") return { usage: 18, finalText: JSON.stringify({
        summary: "Local correction fixture", files: [file], risks: [], verification: "Validate the frozen defect cases",
      }) };
      implementationTurns++;
      if (implementationTurns === 2) {
        assert.equal(input.feedback.passed, false);
        assert.equal(input.feedback.cases.filter(row => !row.passed).length, 1);
        assert.equal(options.thread, thread);
      }
      const guard = implementationTurns === 1 ? "value < 0" : "value < 0 || value > 1";
      const source = original.replace("  if (value > 0", '  if (' + guard + ') return "Rate unavailable";\n  if (value > 0');
      return { usage: 18, finalText: JSON.stringify({ changes: [{ path: file, source }] }) };
    };
    await runPlan(store, root, id, process.cwd(), docker, { invoke });
    const plan = store.details(id);
    assert.equal(plan.status, "planned");
    store.send(actor, { id, key: randomUUID(), action: "approve", digest: plan.digest, fence: plan.fence, planDigest: plan.planDigest });
    await runPlan(store, root, id, process.cwd(), docker, { invoke });
    const settled = store.details(id);
    assert.equal(settled.status, "completed");
    assert.deepEqual(settled.evidence.map(item => item.passed), [false, true]);
    assert.equal(implementationTurns, 2);
  } finally { store.close(); }
  console.log(JSON.stringify({ ...proof, frozenVerifierGlobals: true, freshCaseState: true, externalImportDenied: true, forgedResultRejected: true, correctionFixtureVerified: true }));
} finally {
  docker?.close();
  rmSync(root, { recursive: true, force: true });
}

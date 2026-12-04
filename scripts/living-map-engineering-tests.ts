import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  assessFreshness, buildEngineeringContext, validateEngineeringHandoff,
  validateEngineeringRegistry, type EngineeringCapability, type EngineeringEvidence,
} from "../lib/living-map/engineering";
import {
  ENGINEERING_CAPABILITIES, ENGINEERING_FINDINGS, ENGINEERING_RELEASE_EVIDENCE, ENGINEERING_TASKS, INVESTIGATION_HANDOFF,
} from "../lib/living-map/engineering-registry";
import { boundaryViolations, repositoryAt } from "./living-map-context";

const paths = (path: string) => path !== "missing.ts";
const scriptNames = new Set(["test:living-map", "test:living-map-db", "test:observability", "test:observability-db", "test:smart-capture"]);
assert.deepEqual(validateEngineeringRegistry(ENGINEERING_CAPABILITIES, ENGINEERING_TASKS, ENGINEERING_FINDINGS, paths, scriptNames), []);
const base = ENGINEERING_CAPABILITIES[0];
const broken: EngineeringCapability = {
  ...base, id: "bad-fixture", owner: "", invariants: [], source: ["missing.ts"], nodeIds: ["module:missing"], tests: [], findings: ["TF-99"],
};
const changedContract = validateEngineeringRegistry(
  [...ENGINEERING_CAPABILITIES, base, broken], ENGINEERING_TASKS, ENGINEERING_FINDINGS, paths, scriptNames,
);
for (const code of ["duplicate_or_invalid_capability", "missing_owner", "missing_contract", "unknown_capability_node", "missing_path", "critical_capability_without_tests", "unknown_finding"]) {
  assert(changedContract.some(problem => problem.code === code), code);
}
console.log("PASS existing Living Map graph and focused contract validation, including negative controls");

const fixture = mkdtempSync(join(tmpdir(), "living-map-evidence-"));
try {
  const git = (...args: string[]) => execFileSync("git", ["-C", fixture, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git("init", "-q");
  writeFileSync(join(fixture, "watched.ts"), "before");
  writeFileSync(join(fixture, "unrelated.ts"), "before");
  git("add", ".");
  git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", "commit", "-qm", "fixture");

  const repo = repositoryAt(fixture);
  const record = {
    id: "fixture-test", layer: "verified", method: "independent_fixture", result: "pass", revision: repo.revision,
    scope: "One source path", reference: "watched.ts", watches: ["watched.ts"],
  } satisfies EngineeringEvidence;
  assert.equal(repo.hasPath("watched.ts"), true);
  assert.equal(repo.hasPath("../not-a-repo-file"), false);
  writeFileSync(join(fixture, "not-tracked.ts"), "data");
  assert.equal(repo.hasPath("not-tracked.ts"), false);
  writeFileSync(join(fixture, "unrelated.ts"), "after");
  assert.deepEqual(assessFreshness(record, repo.changedSince), { state: "current" });
  writeFileSync(join(fixture, "watched.ts"), "dirty");
  assert.deepEqual(assessFreshness(record, repo.changedSince), { state: "stale", changedPaths: ["watched.ts"] });
  git("add", "watched.ts");
  assert.deepEqual(assessFreshness(record, repo.changedSince), { state: "stale", changedPaths: ["watched.ts"] });
  git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", "commit", "-qm", "relevant change");
  assert.equal(assessFreshness(record, repositoryAt(fixture).changedSince).state, "stale");
  assert.deepEqual(assessFreshness({ ...record, revision: "a".repeat(40) }, repo.changedSince), {
    state: "unavailable", reason: "revision_unavailable",
  });
} finally { rmSync(fixture, { recursive: true, force: true }); }
console.log("PASS evidence scoped to source revision, including dirty, staged, committed and missing history");

assert.deepEqual(boundaryViolations('import "./graph";', ["./graph"]), []);
assert.deepEqual(boundaryViolations('import unsafe from "../server/workspace"; export { write } from "../db";', ["./graph"]), ["../server/workspace", "../db"]);
assert.deepEqual(boundaryViolations('const p = require("../db"); import("../auth");', ["./graph"]), ["../db", "../auth"]);
console.log("PASS reviewed static boundary rejects backend imports, re-exports and literal runtime loads");

const contextInputs = {
  revision: "a".repeat(40), graphDirty: false, capabilities: ENGINEERING_CAPABILITIES, tasks: ENGINEERING_TASKS,
  release: ENGINEERING_RELEASE_EVIDENCE,
  findings: ENGINEERING_FINDINGS.map(finding => ({ ...finding, issueText: "private fixture text" })),
  freshness: () => ({ state: "current" as const }),
};
const investigation = buildEngineeringContext({ ...contextInputs, subject: "ENG-001" });
assert(investigation);
assert.equal(investigation.coverage, "registered");
assert.equal(investigation.evidence.observed.revision, contextInputs.revision);
assert.notEqual(investigation.release.revision, investigation.evidence.observed.revision);
assert.equal(investigation.release.method, "github_actions");
assert(investigation.evidence.verified.records.some(record => record.result === "fail"));
assert.deepEqual(investigation.findings.map(item => item.id).sort(), ["TF-13", "TF-C01", "TF-C02"]);
assert.equal(investigation.trustedInstructions, null);
assert.deepEqual(investigation.permissions, {
  interface: "read_only_repository_context", reference: "AGENTS.md", deploy: false, mutateBusiness: false, readTenantRecords: false, invokeTools: false,
});
assert.doesNotMatch(JSON.stringify(investigation), /private fixture text|issueText/);
const graphOnly = buildEngineeringContext({ ...contextInputs, subject: "entity:proposal" });
assert(graphOnly);
assert.equal(graphOnly.coverage, "graph_only");
assert.equal(graphOnly.evidence.verified.state, "not_verified");
assert.equal(graphOnly.evidence.deployed.state, "not_verified");
assert.equal(buildEngineeringContext({ ...contextInputs, subject: "../../secrets" }), null);
console.log("PASS context separates evidence lanes, denies permissions and exports no input issue contents");

assert.deepEqual(validateEngineeringHandoff(INVESTIGATION_HANDOFF, ENGINEERING_TASKS[0], paths), []);
assert(validateEngineeringHandoff({
  ...INVESTIGATION_HANDOFF, ownedPaths: ["lib/unknown.ts"], evidence: ["https://example.invalid/unreviewed"], remainingRisks: [],
}, ENGINEERING_TASKS[0], paths).length >= 3);
console.log("PASS standardized handoff and invalid ownership/evidence controls");

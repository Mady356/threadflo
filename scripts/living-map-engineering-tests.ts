import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import packageJson from "../package.json";
import {
  assessFreshness, buildEngineeringContext, diagnosticDenials, validateDiagnosticTask, validateEngineeringHandoff,
  validateEngineeringRegistry, type EngineeringCapability, type EngineeringEvidence,
} from "../lib/living-map/engineering";
import {
  ENGINEERING_CAPABILITIES, ENGINEERING_DIAGNOSTICS, ENGINEERING_FINDINGS, ENGINEERING_HANDOFFS,
  ENGINEERING_RELEASE_EVIDENCE, ENGINEERING_TASKS, INVESTIGATION_HANDOFF,
} from "../lib/living-map/engineering-registry";
import { affectedEngineering, analyzeCoordination, pathsOverlap, taskCycles } from "../lib/living-map/engineering-coordination";
import { boundaryViolations, repositoryAt } from "./living-map-context";

const paths = (path: string) => path !== "missing.ts";
const scriptNames = new Set(Object.keys(packageJson.scripts));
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
  writeFileSync(join(fixture, "fixture-test.ts"), "test");
  writeFileSync(join(fixture, "package-lock.json"), "{}");
  git("add", ".");
  git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", "commit", "-qm", "fixture");

  const repo = repositoryAt(fixture);
  const record = {
    id: "fixture-test", layer: "verified", method: "independent_fixture", result: "pass", revision: repo.revision,
    scope: "One source path", reference: "watched.ts", watches: ["watched.ts"], testPaths: ["fixture-test.ts"],
  } satisfies EngineeringEvidence;
  assert.equal(repo.hasPath("watched.ts"), true);
  assert.equal(repo.hasPath("../not-a-repo-file"), false);
  writeFileSync(join(fixture, "not-tracked.ts"), "data");
  assert.equal(repo.hasPath("not-tracked.ts"), false);
  writeFileSync(join(fixture, "unrelated.ts"), "after");
  assert.deepEqual(assessFreshness(record, repo.changedSince), { state: "current" });
  writeFileSync(join(fixture, "fixture-test.ts"), "changed test");
  assert.deepEqual(assessFreshness(record, repo.changedSince), { state: "stale", changedPaths: ["fixture-test.ts"] });
  writeFileSync(join(fixture, "fixture-test.ts"), "test");
  writeFileSync(join(fixture, "package-lock.json"), "{ }");
  assert.deepEqual(assessFreshness(record, repo.changedSince), { state: "stale", changedPaths: ["package-lock.json"] });
  writeFileSync(join(fixture, "package-lock.json"), "{}");
  assert.equal(assessFreshness({ ...record, testPaths: ["not-tracked.ts"] }, repo.changedSince).state, "unavailable");
  writeFileSync(join(fixture, "watched.ts"), "dirty");
  assert.deepEqual(assessFreshness(record, repo.changedSince), { state: "stale", changedPaths: ["watched.ts"] });
  git("add", "watched.ts");
  writeFileSync(join(fixture, "watched.ts"), "before");
  assert.deepEqual(assessFreshness(record, repo.changedSince), { state: "stale", changedPaths: ["watched.ts"] });
  git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", "commit", "-qm", "relevant change");
  assert.equal(assessFreshness(record, repositoryAt(fixture).changedSince).state, "stale");
  assert.deepEqual(assessFreshness({ ...record, revision: "a".repeat(40) }, repo.changedSince), {
    state: "unavailable", reason: "revision_or_footprint_unavailable",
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

const partiallyMapped = buildEngineeringContext({ ...contextInputs, subject: "inventory-integrity" });
assert.equal(partiallyMapped?.coverage, "partial");
assert.equal(buildEngineeringContext({ ...contextInputs, subject: "connect-canonical" })?.coverage, "unmapped");
assert.equal(buildEngineeringContext({
  ...contextInputs, subject: "ENG-001", freshness: () => ({ state: "stale" as const, changedPaths: ["lib/living-map/sources.ts"] }),
})?.evidence.verified.state, "historical_only");

const [first, second, third] = ENGINEERING_TASKS;
const [firstHandoff, secondHandoff, thirdHandoff] = ENGINEERING_HANDOFFS;
const contradictions = validateEngineeringHandoff({
  ...thirdHandoff, baseCommit: "a".repeat(40), owner: "wrong owner", scope: "wide scope", exclusions: [],
  assumptions: {}, dependencies: [], status: "accepted",
}, third, paths);
assert.equal(contradictions.length, 5);
const invalidDependency = validateEngineeringRegistry(
  ENGINEERING_CAPABILITIES, [{ ...first, dependencies: [first.id, "ENG-999", "ENG-999"] }],
  ENGINEERING_FINDINGS, paths, scriptNames,
);
assert(invalidDependency.some(problem => problem.code === "invalid_task_dependency"));
assert(taskCycles([{ ...first, dependencies: [second.id] }, { ...second, dependencies: [first.id] }]).length);
assert.deepEqual(taskCycles(ENGINEERING_TASKS), []);

assert.equal(pathsOverlap("lib/bridge", "lib/bridge/service.ts"), true);
assert.equal(pathsOverlap("lib/bridge", "lib/bridged"), false);
const coordination = analyzeCoordination(
  [{ ...first, ownedPaths: ["lib/bridge"] },
   { ...second, ownedPaths: ["lib/bridge/service.ts"], assumptions: { "evidence-environment": "hosted" } }, third],
  ENGINEERING_HANDOFFS, [first.id, second.id, third.id],
);
assert.deepEqual(coordination.overlaps, [{ tasks: [first.id, second.id], paths: ["lib/bridge", "lib/bridge/service.ts"] }]);
assert.equal(coordination.conflictingAssumptions[0]?.key, "evidence-environment");
assert.deepEqual(coordination.unresolvedDependencies, [{ task: third.id, dependency: second.id }]);
assert.equal(analyzeCoordination(ENGINEERING_TASKS,
  [firstHandoff, { ...secondHandoff, status: "accepted" }, thirdHandoff], [third.id]).unresolvedDependencies.length, 1);
assert.equal(analyzeCoordination(ENGINEERING_TASKS,
  [firstHandoff, { ...secondHandoff, status: "accepted", reviewEvidence: "docs/approved.md" }, thirdHandoff], [third.id])
  .unresolvedDependencies.length, 0);

const impact = affectedEngineering(ENGINEERING_CAPABILITIES, ["scripts/inventory-integrity-tests.ts"]);
const inventory = impact.capabilities.find(item => item.id === "inventory-integrity");
assert(inventory?.invalidatedEvidence.includes("inventory-integrity-witness"));
assert(inventory?.findings.includes("TF-05"));
assert(inventory?.tests.some(test => "script" in test && test.script === "test:inventory"));
assert(impact.capabilities.some(item => item.id === "operational-transactions" && item.match === "declared_dependant"));
for (const [i, diagnostic] of ENGINEERING_DIAGNOSTICS.entries()) {
  assert(validateDiagnosticTask(diagnostic, ENGINEERING_TASKS[i], paths));
}
assert.equal(validateDiagnosticTask({ ...ENGINEERING_DIAGNOSTICS[0],
  permittedSources: [{ kind: "repository", reference: "../credentials" }],
}, first, paths), false);
assert.equal(validateDiagnosticTask({ ...ENGINEERING_DIAGNOSTICS[0],
  permittedSources: [{ kind: "synthetic_artifact", reference: "https://github.com/Mady356/threadflo/issues/1" }],
}, first, paths), false);
assert(validateDiagnosticTask({ ...ENGINEERING_DIAGNOSTICS[0],
  review: { status: "accepted", evidence: "docs/reviewed.md" },
}, first, paths));
assert.equal(validateDiagnosticTask({ ...ENGINEERING_DIAGNOSTICS[0],
  review: { status: "accepted", evidence: "../unreviewed" },
}, first, paths), false);
assert(Object.values(diagnosticDenials).every(value => value === false));
console.log("PASS partial and unmapped coverage, stale-only evidence, dependency cycles, overlap and contradictory assumptions, evidence impact and diagnostic denials");

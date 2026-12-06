import assert from "node:assert/strict";
import { test } from "node:test";
import { analyzeCoordination } from "@/lib/living-map/engineering-coordination";
import type { EngineeringHandoff, EngineeringTask } from "@/lib/living-map/engineering";

const shared = {
  baseCommit: "0000000000000000000000000000000000000000",
  owner: "Fixture owner",
  scope: "Synthetic readiness witness",
  ownedPaths: [],
  exclusions: [],
  findings: [],
  assumptions: {},
};

const task = (id: string, dependencies: string[]): EngineeringTask => ({
  ...shared, id, dependencies, capabilityId: "fixture-capability",
});

const reviewed = (taskId: string, reviewEvidence: string): EngineeringHandoff => ({
  ...shared, taskId, status: "accepted", reviewEvidence, dependencies: [], tests: [], evidence: [], remainingRisks: [],
});

type Blocker = { reason: string; dependency?: string };
type Readiness = { task: string; status: string; blockers: Blocker[] }[];

test("an unselected cycle member does not hide a cycle, and acceptance needs review evidence", () => {
  const tasks = [task("self", ["self"]), task("a", ["b"]), task("b", ["a"]),
    task("ready", []), task("blocked", ["ready"]), task("clear", ["a"])];
  const selected = ["clear", "blocked", "ready", "a", "self"];
  const handoffs = [reviewed("a", "witness"), reviewed("b", "witness"), reviewed("ready", "")];
  const report = analyzeCoordination(tasks, handoffs, selected) as ReturnType<typeof analyzeCoordination> & { readiness: Readiness };
  assert.deepEqual(report.readiness, [
    { task: "self", status: "blocked", blockers: [{ reason: "dependency_cycle" }, { reason: "missing_reviewed_handoff", dependency: "self" }] },
    { task: "a", status: "blocked", blockers: [{ reason: "dependency_cycle" }] },
    { task: "ready", status: "ready", blockers: [] },
    { task: "blocked", status: "blocked", blockers: [{ reason: "missing_reviewed_handoff", dependency: "ready" }] },
    { task: "clear", status: "ready", blockers: [] },
  ]);
  assert.deepEqual(report.unresolvedDependencies, [{ task: "self", dependency: "self" }, { task: "blocked", dependency: "ready" }]);
  assert.deepEqual(report, analyzeCoordination(tasks, handoffs, [...selected].reverse()));
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { analyzeCoordination } from "@/lib/living-map/engineering-coordination";
import type { EngineeringHandoff, EngineeringTask } from "@/lib/living-map/engineering";

const shared = {
  baseCommit: "0".repeat(40), owner: "Independent validation", scope: "Living Map coordination",
  ownedPaths: [], exclusions: [], dependencies: [], findings: [], assumptions: {},
};
const task = (id: string, dependencies: string[] = []): EngineeringTask => ({ ...shared, id, dependencies, capabilityId: "coordination" });
const handoff = (taskId: string, reviewEvidence: string): EngineeringHandoff => ({
  ...shared, taskId, status: "accepted", reviewEvidence, tests: [], evidence: [], remainingRisks: [],
});
test("accepted handoffs require both a registry entry and review evidence", () => {
  const tasks = [task("a", ["ghost"]), task("b", ["live"]), task("c", ["incomplete"]), task("live"), task("incomplete")];
  const handoffs = [handoff("live", "review-record"), handoff("ghost", "retired-review-record"), handoff("incomplete", "")];
  const selection = ["c", "a", "b"];
  const report = analyzeCoordination(tasks, handoffs, selection);
  assert.deepEqual(report.unresolvedDependencies, [
    { task: "a", dependency: "ghost" },
    { task: "c", dependency: "incomplete" },
  ]);
  assert.deepEqual(report.readiness, [
    { task: "a", status: "blocked", blockers: [{ reason: "missing_reviewed_handoff", dependency: "ghost" }] },
    { task: "b", status: "ready", blockers: [] },
    { task: "c", status: "blocked", blockers: [{ reason: "missing_reviewed_handoff", dependency: "incomplete" }] },
  ]);
  assert.deepEqual(analyzeCoordination(tasks, [...handoffs].reverse(), [...selection].reverse()), report);
});

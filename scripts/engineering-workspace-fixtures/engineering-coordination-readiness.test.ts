import assert from "node:assert/strict";
import { test } from "node:test";
import type { EngineeringHandoff, EngineeringTask } from "../../lib/living-map/engineering";
import { analyzeCoordination } from "../../lib/living-map/engineering-coordination";

// These synthetic records supply the fields used by coordination.
function task(
  id: string,
  dependencies: EngineeringTask["dependencies"] = [],
  details: Pick<EngineeringTask, "ownedPaths" | "assumptions"> = { ownedPaths: [], assumptions: {} },
): EngineeringTask {
  return { id, dependencies, ...details } as EngineeringTask;
}

function handoff(taskId: string, status = "accepted", evidenced = true): EngineeringHandoff {
  const reviewEvidence: unknown = evidenced ? "synthetic review evidence" : undefined;
  return { taskId, status, reviewEvidence } as EngineeringHandoff;
}

test("reports cycle membership across the full graph in registry order", () => {
  const tasks = [
    task("cycle-a", ["cycle-b"], { ownedPaths: ["lib/living-map"], assumptions: { mode: "snapshot" } }),
    task("cycle-b", ["cycle-a"]),
    task("independent", [], {
      ownedPaths: ["lib/living-map/engineering-coordination.ts"],
      assumptions: { mode: "runtime" },
    }),
  ];
  const handoffs = [handoff("cycle-a"), handoff("cycle-b")];
  const report = analyzeCoordination(tasks, handoffs, ["independent", "cycle-a"]);

  assert.deepEqual(report, analyzeCoordination(tasks, handoffs, ["cycle-a", "independent"]));
  assert.deepEqual(report.tasks, ["cycle-a", "independent"]);
  assert.deepEqual(report.unresolvedDependencies, []);
  assert.deepEqual(report.overlaps, [{
    tasks: ["cycle-a", "independent"],
    paths: ["lib/living-map", "lib/living-map/engineering-coordination.ts"],
  }]);
  assert.deepEqual(report.conflictingAssumptions, [{
    tasks: ["cycle-a", "independent"],
    key: "mode",
    values: ["snapshot", "runtime"],
  }]);
  assert.deepEqual(report.readiness, [
    { task: "cycle-a", status: "blocked", blockers: [{ reason: "dependency_cycle" }] },
    { task: "independent", status: "ready", blockers: [] },
  ]);

  assert.deepEqual(analyzeCoordination(tasks, [handoff("cycle-a")], ["cycle-a"]).readiness, [{
    task: "cycle-a",
    status: "blocked",
    blockers: [
      { reason: "dependency_cycle" },
      { reason: "missing_reviewed_handoff", dependency: "cycle-b" },
    ],
  }]);
});

test("requires an accepted handoff with review evidence for each direct prerequisite", () => {
  const dependencies = ["absent", "rejected", "unevidenced", "reviewed"];
  const tasks = [task("dependent", dependencies), ...dependencies.map(id => task(id))];
  const report = analyzeCoordination(tasks, [
    handoff("rejected", "rejected"),
    handoff("unevidenced", "accepted", false),
    handoff("reviewed"),
  ], ["dependent"]);

  assert.deepEqual(report.unresolvedDependencies, [
    { task: "dependent", dependency: "absent" },
    { task: "dependent", dependency: "rejected" },
    { task: "dependent", dependency: "unevidenced" },
  ]);
  assert.deepEqual(report.readiness, [{
    task: "dependent",
    status: "blocked",
    blockers: [
      { reason: "missing_reviewed_handoff", dependency: "absent" },
      { reason: "missing_reviewed_handoff", dependency: "rejected" },
      { reason: "missing_reviewed_handoff", dependency: "unevidenced" },
    ],
  }]);

  const ready = analyzeCoordination(tasks, dependencies.map(id => handoff(id)), ["dependent"]);
  assert.deepEqual(ready.unresolvedDependencies, []);
  assert.deepEqual(ready.readiness, [{ task: "dependent", status: "ready", blockers: [] }]);
});

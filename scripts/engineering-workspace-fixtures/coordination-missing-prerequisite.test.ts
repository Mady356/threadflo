import assert from "node:assert/strict";
import { test } from "node:test";

import { analyzeCoordination } from "../../lib/living-map/engineering-coordination";
import type { EngineeringHandoff, EngineeringTask } from "../../lib/living-map/engineering";

const fixtureFields = {
  baseCommit: "0".repeat(40),
  owner: "Engineering fixture",
  scope: "Synthetic coordination readiness",
  ownedPaths: [],
  exclusions: [],
  dependencies: [],
  findings: [],
  assumptions: {},
};

function acceptedHandoff(taskId: string): EngineeringHandoff {
  return {
    ...fixtureFields,
    taskId,
    status: "accepted",
    tests: [],
    evidence: [],
    remainingRisks: [],
  };
}

test("prerequisites resolve only when registered and backed by a reviewed accepted handoff", () => {
  const missingPrerequisite = "ENG-003";
  const reviewedPrerequisite = "ENG-004";
  const unreviewedPrerequisite = "ENG-006";
  const tasks: EngineeringTask[] = [
    { ...fixtureFields, id: "ENG-001", capabilityId: "coordination", dependencies: [missingPrerequisite] },
    { ...fixtureFields, id: "ENG-002", capabilityId: "coordination", dependencies: [reviewedPrerequisite] },
    { ...fixtureFields, id: reviewedPrerequisite, capabilityId: "coordination" },
    { ...fixtureFields, id: "ENG-005", capabilityId: "coordination", dependencies: [unreviewedPrerequisite] },
    { ...fixtureFields, id: unreviewedPrerequisite, capabilityId: "coordination" },
  ];
  const reviewEvidence = "Synthetic review evidence";
  const handoffs = [
    { ...acceptedHandoff(missingPrerequisite), reviewEvidence },
    { ...acceptedHandoff(reviewedPrerequisite), reviewEvidence },
    acceptedHandoff(unreviewedPrerequisite),
  ];

  const report = analyzeCoordination(tasks, handoffs, ["ENG-001", "ENG-002", "ENG-005"]);

  assert.deepEqual(report.unresolvedDependencies, [
    { task: "ENG-001", dependency: missingPrerequisite },
    { task: "ENG-005", dependency: unreviewedPrerequisite },
  ]);
  assert.deepEqual(report.readiness, [
    {
      task: "ENG-001",
      status: "blocked",
      blockers: [{ reason: "missing_reviewed_handoff", dependency: missingPrerequisite }],
    },
    { task: "ENG-002", status: "ready", blockers: [] },
    {
      task: "ENG-005",
      status: "blocked",
      blockers: [{ reason: "missing_reviewed_handoff", dependency: unreviewedPrerequisite }],
    },
  ]);
});

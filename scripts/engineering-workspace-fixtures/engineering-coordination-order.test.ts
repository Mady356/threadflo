import { deepStrictEqual } from "node:assert/strict";
import { test } from "node:test";
import type { EngineeringHandoff, EngineeringTask } from "../../lib/living-map/engineering";
import { analyzeCoordination } from "../../lib/living-map/engineering-coordination";

function makeTask(
  id: string,
  ownedPaths: string[],
  dependencies: string[] = [],
  assumptions: EngineeringTask["assumptions"] = {},
): EngineeringTask {
  return {
    id,
    baseCommit: "0000000000000000000000000000000000000000",
    capabilityId: "fixture-capability",
    owner: "Fixture owner",
    scope: "Synthetic coordination fixture",
    ownedPaths,
    exclusions: [],
    dependencies,
    findings: [],
    assumptions,
  };
}

test("coordination reports the same owned-path overlaps in either task order", () => {
  const alpha = makeTask(
    "fixture-alpha", ["src/shared/item.ts", "src/shared", "src/cart", "src/shared"],
    ["fixture-missing"], { contract: "alpha" },
  );
  const bravo = makeTask(
    "fixture-bravo", ["src/shared/item.ts", "src/cartography"],
    ["fixture-pending"], { contract: "bravo" },
  );
  const charlie = makeTask("fixture-charlie", ["src/shared/item.ts", "src/shared/folder"]);
  const omitted = makeTask("fixture-omitted", ["src"]);
  const pending = makeTask("fixture-pending", []);
  const handoffs: EngineeringHandoff[] = [{
    taskId: pending.id,
    baseCommit: pending.baseCommit,
    owner: pending.owner,
    scope: pending.scope,
    ownedPaths: pending.ownedPaths,
    exclusions: pending.exclusions,
    dependencies: pending.dependencies,
    findings: pending.findings,
    assumptions: pending.assumptions,
    tests: [],
    evidence: [],
    remainingRisks: [],
    status: "ready_for_review",
  }];
  const selected = [bravo.id, charlie.id, alpha.id];

  const forward = analyzeCoordination([alpha, bravo, charlie, omitted], handoffs, selected);
  const reversed = analyzeCoordination([omitted, charlie, bravo, alpha], handoffs, selected);

  deepStrictEqual(reversed.overlaps, forward.overlaps);
  deepStrictEqual(forward.overlaps, [
    { tasks: [alpha.id, bravo.id], paths: ["src/shared", "src/shared/item.ts"] },
    { tasks: [alpha.id, bravo.id], paths: ["src/shared", "src/shared/item.ts"] },
    { tasks: [alpha.id, bravo.id], paths: ["src/shared/item.ts", "src/shared/item.ts"] },
    { tasks: [alpha.id, charlie.id], paths: ["src/shared", "src/shared/folder"] },
    { tasks: [alpha.id, charlie.id], paths: ["src/shared", "src/shared/folder"] },
    { tasks: [alpha.id, charlie.id], paths: ["src/shared", "src/shared/item.ts"] },
    { tasks: [alpha.id, charlie.id], paths: ["src/shared", "src/shared/item.ts"] },
    { tasks: [alpha.id, charlie.id], paths: ["src/shared/item.ts", "src/shared/item.ts"] },
    { tasks: [bravo.id, charlie.id], paths: ["src/shared/item.ts", "src/shared/item.ts"] },
  ]);

  const missingDependency = { task: alpha.id, dependency: "fixture-missing" };
  const pendingDependency = { task: bravo.id, dependency: pending.id };
  deepStrictEqual(forward.unresolvedDependencies, [missingDependency, pendingDependency]);
  deepStrictEqual(reversed.unresolvedDependencies, [pendingDependency, missingDependency]);

  deepStrictEqual(forward.tasks, [alpha.id, bravo.id, charlie.id]);
  deepStrictEqual(reversed.tasks, [charlie.id, bravo.id, alpha.id]);
  deepStrictEqual(forward.conflictingAssumptions, [
    { tasks: [alpha.id, bravo.id], key: "contract", values: ["alpha", "bravo"] },
  ]);
  deepStrictEqual(reversed.conflictingAssumptions, [
    { tasks: [bravo.id, alpha.id], key: "contract", values: ["bravo", "alpha"] },
  ]);
});

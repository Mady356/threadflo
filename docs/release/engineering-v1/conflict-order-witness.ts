import assert from "node:assert/strict";
import { test } from "node:test";
import { analyzeCoordination } from "@/lib/living-map/engineering-coordination";
import type { EngineeringTask } from "@/lib/living-map/engineering";

const task = (id: string, ownedPaths: string[]): EngineeringTask => ({
  id, ownedPaths, baseCommit: "0".repeat(40), capabilityId: "fixture", owner: "Fixture", scope: "Independent synthetic witness",
  exclusions: [], dependencies: [], findings: [], assumptions: {},
});

test("canonical overlap ordering keeps task ownership paired with its original path", () => {
  const input = [
    task("zebra", ["lib/alpha/item.ts", "lib/beta"]),
    task("alpha", ["lib/alpha", "lib/beta/file.ts"]),
    task("middle", ["lib/alphabet", "lib/alpha/item.ts"]),
  ];
  const expected = [
    { tasks: ["alpha", "middle"], paths: ["lib/alpha", "lib/alpha/item.ts"] },
    { tasks: ["alpha", "zebra"], paths: ["lib/alpha", "lib/alpha/item.ts"] },
    { tasks: ["alpha", "zebra"], paths: ["lib/beta/file.ts", "lib/beta"] },
    { tasks: ["middle", "zebra"], paths: ["lib/alpha/item.ts", "lib/alpha/item.ts"] },
  ];
  const selected = input.map(row => row.id);
  assert.deepEqual(analyzeCoordination(input, [], selected).overlaps, expected);
  assert.deepEqual(analyzeCoordination([input[1], input[2], input[0]], [], [...selected].reverse()).overlaps, expected);
});

import assert from "node:assert/strict";
import { nextMaterialItem } from "../lib/production/material-item-selection";
import { blankJob } from "../lib/production/workspace";
import type { ProductionOrder } from "../lib/production/orders";

const job = blankJob("job", "entity", "2026-11-24T00:00:00Z");
const plan = {
  items: [{ id: "item-a" }, { id: "item-b" }],
} as ProductionOrder;
job.orderGroups = [
  { id: "group", orderId: "plan", orderRevision: 1, snapshot: plan },
];
assert.deepEqual(nextMaterialItem(job, "group", "lot", true), {
  orderItemId: "item-a",
});
const first = {
  id: "first",
  stockId: "lot",
  productId: "product",
  orderGroupId: "group",
  orderItemId: "item-a",
  name: "Material",
  code: "ACTUAL-1",
  unit: "m",
  quantity: 2,
  used: 0,
  unused: 0,
  scrap: 0,
  loss: 0,
};
job.inputs = [first];
assert.deepEqual(nextMaterialItem(job, "group", "lot", true), {
  orderItemId: "item-b",
});
assert.deepEqual(nextMaterialItem(job, "group", "lot", false), {
  existingId: "first",
});
job.inputs.push({ ...first, id: "second", orderItemId: "item-b" });
assert.deepEqual(nextMaterialItem(job, "group", "lot", true), {
  existingId: "first",
});
job.orderGroups[0].snapshot.items = [
  { id: "item-a" },
] as ProductionOrder["items"];
assert.deepEqual(nextMaterialItem(job, "group", "lot", true), {
  existingId: "first",
});
assert.deepEqual(nextMaterialItem(job, "another", "lot", true), {});
assert.deepEqual(nextMaterialItem(job, "group", "another-lot", true), {});
assert.equal(job.inputs.length, 2, "Selection never mutates allocations");
console.log(
  "PASS V2 same-lot selection: only distinct saved PRD items; repeat, one-item and historical groups preserve existing row; no inferred IDs or mutation.",
);

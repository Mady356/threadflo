import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  applyProduction,
  blankJob,
  type Context,
  type Job,
} from "../lib/production/workspace";
const entity = randomUUID(),
  location = randomUUID(),
  worker = randomUUID(),
  raw = randomUUID(),
  stockId = randomUUID(),
  planId = randomUUID(),
  groupId = randomUUID();
const source = {
  id: stockId,
  product_id: raw,
  company_entity_id: entity,
  location_id: location,
  quantity: 20,
  status: "in_stock",
  sku: "FICTIONAL-RAW",
  cost_price: 100,
  metadata: { unit: "m" },
};
const context: Context = {
  now: "2026-11-24T10:00:00Z",
  actor: randomUUID(),
  role: "owner",
  stocks: [source],
  products: [{ id: raw, title: "Fictional cotton" }],
  locations: [location],
  locationEntities: { [location]: entity },
  workers: [worker],
};
const job = blankJob(randomUUID(), entity, context.now),
  items = [2, 3].map((quantity) => ({
    id: randomUUID(),
    description: "Fictional sourced item",
    quantity,
    unit: "pcs",
    instructions: {
      text: "Original separate source",
      version: 1,
      attachmentIds: [],
    },
  }));
Object.assign(job, {
  worker,
  process: "Stitching",
  source: location,
  mode: "different",
  status: "draft",
  receiptMode: "grouped",
  receiptReconciliation: "incremental",
  receiptWorkflowVersion: 2,
  orderGroups: [
    {
      id: groupId,
      orderId: planId,
      orderRevision: 1,
      snapshot: {
        id: planId,
        entity,
        reference: "PRD/FICTIONAL",
        name: "Two-source batch",
        workType: "Stitching",
        due: "",
        revision: 1,
        status: "planned",
        items,
      },
    },
  ],
  inputs: items.map((item) => ({
    id: randomUUID(),
    stockId,
    productId: raw,
    name: "Fictional cotton",
    code: "RAW",
    unit: "m",
    quantity: item.quantity,
    used: 0,
    unused: 0,
    scrap: 0,
    loss: 0,
    orderGroupId: groupId,
    orderItemId: item.id,
  })),
});
function issue(value: Job) {
  return applyProduction(
    value,
    {
      id: value.id,
      revision: value.revision,
      operationId: randomUUID(),
      action: "issue",
      payload: {},
    },
    context,
    randomUUID,
  );
}
const issued = issue(job);
assert.equal(issued.job?.status, "active");
assert.equal(
  issued.stocks
    .filter((row) => row.after.status === "in_production")
    .reduce((sum, row) => sum + row.after.quantity, 0),
  5,
);
assert.equal(
  issued.stocks.find((row) => row.after.id === stockId)?.after.quantity,
  15,
);
const duplicate = structuredClone(job);
duplicate.inputs[1].orderItemId = duplicate.inputs[0].orderItemId;
assert.throws(() => issue(duplicate), /Duplicate stock/);
const over = structuredClone(job);
over.inputs[1].quantity = 21;
assert.throws(
  () => issue(over),
  /Combined production orders exceed available stock/,
);
const missing = structuredClone(job);
delete missing.inputs[1].orderItemId;
assert.throws(() => issue(missing), /exact original planned item/);
const historic = structuredClone(job);
delete historic.receiptWorkflowVersion;
historic.receiptReconciliation = "closed";
assert.throws(() => issue(historic), /Duplicate stock/);
assert.throws(() => issue(issued.job!), /already been recorded/);
console.log(
  "PASS V2 two-source batch shares one real material lot across distinct exact planned items; total conservation, same-item duplicate, aggregate overdraw, missing attribution, immutable issued replay and unchanged historical restriction.",
);

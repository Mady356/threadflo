import assert from "node:assert/strict";
import {
  demandPresentationGroups,
  sameDemandTotal,
  createdDemandGroups,
} from "../lib/production/demand-presentation";
import {
  demandLineKey,
  selectedDemand,
  type UnplannedOrder,
} from "../lib/production/demand-planning";
const orders: UnplannedOrder[] = [2, 3].map((quantity, index) => ({
  id: "source" + index,
  sourceKind: "order",
  reference: "SO-" + index,
  revision: 1,
  customer: "Customer" + index,
  lines: [
    {
      id: "line" + index,
      kind: "custom",
      fulfilment: "Make",
      name: "Cotton kurta",
      code: "REF-CK18",
      colour: "Navy",
      size: "M",
      quantity,
      unit: "pcs",
      estimatedRate: 1050,
      instructions: "Identical embroidery specifications",
      instructionVersion: 1,
      invoiced: 0,
      cancelled: 0,
      referenceAssets: [],
      attachments: [],
    },
  ],
}));
const selected = Object.fromEntries(
  orders.map((order) => [
    demandLineKey(order.id, order.lines[0].id),
    order.lines[0].quantity,
  ]),
);
const rows = selectedDemand(orders, selected),
  before = JSON.stringify(rows);
const grouped = demandPresentationGroups(rows, {});
assert.equal(grouped.length, 1);
assert.equal(grouped[0].quantity, 5);
assert.equal(grouped[0].rows.length, 2);
assert.equal(JSON.stringify(rows), before);
assert.equal(sameDemandTotal(grouped[0].rows, 5), true);
assert.equal(sameDemandTotal(grouped[0].rows, 4), false);
for (const field of [
  "colour",
  "size",
  "code",
  "unit",
  "instructions",
  "instructionVersion",
  "referenceAssets",
  "attachments",
] as const) {
  const copy = structuredClone(rows);
  switch (field) {
    case "instructionVersion":
      copy[1].line[field] = 2;
      break;
    case "referenceAssets":
      copy[1].line[field] = ["actual-other-asset"];
      break;
    case "attachments":
      copy[1].line[field] = [
        {
          id: "75000000-0000-4000-8000-000000000900",
          kind: "measurement",
          name: "Measured separately",
          mime: "application/pdf",
          size: 100,
        },
      ];
      break;
    default:
      copy[1].line[field] = "Different";
  }
  assert.equal(
    demandPresentationGroups(copy, {}).length,
    2,
    field + " differences must stay separate",
  );
}
assert.equal(
  demandPresentationGroups(rows, {
    [demandLineKey(rows[1].order.id, rows[1].line.id)]: {
      description: "Different output",
      instructions: "Different execution",
    },
  }).length,
  2,
);
assert.equal(
  demandPresentationGroups(rows, {
    [demandLineKey(rows[1].order.id, rows[1].line.id)]: {
      description: rows[1].line.name,
      instructions: rows[1].line.instructions,
      executionAttachments: [
        {
          id: "75000000-0000-4000-8000-000000009999",
          kind: "photo",
          mime: "image/png",
          name: "Execution only",
          size: 10,
        },
      ],
    },
  }).length,
  2,
  "Execution media cannot merge across distinct source authority",
);
const items = rows.map((row, index) => ({
  id: `item-${index}`,
  description: "Cotton kurta",
  quantity: row.quantity,
  unit: row.line.unit,
  instructions: {
    text: row.line.instructions,
    version: 1,
    attachmentIds: [],
    sourceSnapshot: { ...row.line, sourceOrderId: row.order.id },
    sourceLineId: row.line.id,
    sourceRevision: 1,
  },
}));
const itemSnapshot = JSON.stringify(items),
  created = createdDemandGroups(items);
assert.equal(created.length, 1);
assert.equal(created[0].quantity, 5);
assert.equal(created[0].items.length, 2);
assert.equal(JSON.stringify(items), itemSnapshot);
assert.equal(
  createdDemandGroups(
    items.map((item, index) =>
      index
        ? {
            ...item,
            instructions: {
              ...item.instructions,
              text: "Different issued instructions",
            },
          }
        : item,
    ),
  ).length,
  2,
);
assert.equal(
  createdDemandGroups(
    items.map((item) => ({
      ...item,
      instructions: { ...item.instructions, sourceSnapshot: undefined },
    })),
  ).length,
  2,
  "Absent immutable snapshots cannot prove identical sources",
);
console.log(
  "PASS identical-spec planning presentation: exact immutable identity/spec/media/execution equality only; 2+3 displays5 without merging allocations, quantities or sources; separate instructions remain separate.",
);

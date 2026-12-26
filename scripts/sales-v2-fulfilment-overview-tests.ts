import assert from "node:assert/strict";
import {
  fulfilmentOverview,
  fulfilmentQuantityText,
  fulfilmentHeldBarcodes,
} from "../lib/threadflo/sales-fulfilment-overview";
import type { SalesOrderFulfilmentState } from "../lib/threadflo/sales-fulfilment";
import { id } from "./retail-test-fixture";
const base: SalesOrderFulfilmentState = {
  version: 1,
  sourceProjectionVersion: 1,
  revision: 0,
  preference: "together",
  hasMore: false,
  reservations: [],
  invoices: [],
  advances: [],
  advanceUsage: [],
  overview: { plans: [], workState: { unplanned: 2 } },
  order: {
    id: id(2100),
    entity: id(3),
    reference: "SO-FICTIONAL",
    revision: 1,
    status: "open",
    customer: { id: id(200), name: "Fictional customer", phone: "" },
    neededBy: "",
    lines: [
      {
        id: id(2101),
        kind: "ready",
        productId: id(6),
        name: "Cotton kurta",
        code: "CK18",
        colour: "Navy",
        quantity: 3,
        unit: "pcs",
        estimatedRate: 910,
        fulfilment: "Ready",
        instructions: "",
        instructionVersion: 1,
        invoiced: 0,
        cancelled: 0,
      },
      {
        id: id(2102),
        kind: "custom",
        name: "Custom lehenga",
        code: "REF-LH12",
        colour: "Maroon",
        quantity: 2,
        unit: "pcs",
        estimatedRate: 4000,
        fulfilment: "Make",
        instructions: "Original request",
        instructionVersion: 1,
        invoiced: 0,
        cancelled: 0,
      },
    ],
  },
  pieces: [0, 1, 2].map((n) => ({
    id: id(2110 + n),
    product_id: id(6),
    location_id: id(5),
    barcode: `FIC-${n}`,
    quantity: 1,
    colour: "Navy",
    revision: 0,
    allocated_line: null,
    name: "Cotton kurta",
    code: "CK18",
  })),
};
const original = JSON.stringify(base);
let state = structuredClone(base),
  value = fulfilmentOverview(state);
assert.equal(value.ordered, 5);
assert.equal(value.ready, 3);
assert.equal(value.status, "Open · 2 pieces to make");
assert.equal(value.action.kind, "reserve");
assert.equal(value.groups.length, 2);
assert.equal(value.groups[0].amount, 2730);
assert.equal(
  JSON.stringify(base),
  original,
  "Projection must not mutate sources",
);
const holds = structuredClone(base);
holds.reservations = holds.pieces.map((piece) => ({
  stock_id: piece.id,
  line_id: holds.order.lines[0].id,
  quantity: 1,
}));
assert.deepEqual(fulfilmentHeldBarcodes(holds, [holds.order.lines[0].id]), [
  "FIC-0",
  "FIC-1",
  "FIC-2",
]);
assert.equal(
  fulfilmentOverview(holds).groups[0].detail,
  "3 held · FIC-0 / FIC-1 / FIC-2",
);
holds.pieces.pop();
assert.equal(fulfilmentHeldBarcodes(holds, [holds.order.lines[0].id]), null);
assert.equal(
  fulfilmentOverview(holds).groups[0].detail,
  "3 held",
);
delete holds.sourceProjectionVersion;
assert.equal(fulfilmentHeldBarcodes(holds, [holds.order.lines[0].id]), null);
state.reservations = [{ stock_id: id(2110), line_id: id(2101), quantity: 3 }];
value = fulfilmentOverview(state);
assert.equal(value.action.label, "Create Production Order");
assert.match(value.action.href!, /sourceOrder=/);
state.overview = {
  plans: [
    {
      lineId: id(2102),
      quantity: 2,
      productionOrderId: id(2120),
      reference: "PRD-FICTIONAL",
    },
  ],
  workState: { unplanned: 0 },
};
value = fulfilmentOverview(state);
assert.equal(value.action.label, "View Production Order");
assert.equal(value.ready, 3, "Planning cannot become finished stock");
assert.equal(value.status, "3 held · 2 not ready");
state.pieces.push({
  ...state.pieces[0],
  id: id(2121),
  allocated_line: id(2102),
  colour: "Maroon",
  quantity: 2,
});
value = fulfilmentOverview(state);
assert.equal(value.action.label, "Invoice all five pieces");
assert.equal(value.status, "All 5 pieces ready");
state = structuredClone(base);
state.preference = "partial";
value = fulfilmentOverview(state);
assert.equal(value.action.label, "Invoice 3 ready pieces");
state.order.lines[0].invoiced = 3;
state.pieces = [];
state.invoices = [
  {
    visitId: id(2130),
    lineId: id(2101),
    quantity: 3,
    reference: "SI-FICTIONAL",
    handed: 0,
    returned: 0,
  },
];
value = fulfilmentOverview(state);
assert.equal(value.ordered, 5);
assert.equal(value.remaining, 2);
assert.equal(value.ready, 0);
assert.equal(value.cumulativeReady, 3);
assert.equal(value.handoverPending, 3);
assert.equal(value.status, "Partially invoiced");
assert.equal(value.action.label, "Hand over 3 pieces");
assert.match(value.action.href!, /view=handover/);
state.invoices[0].handed = 1;
state.invoices[0].returned = 1;
assert.equal(
  fulfilmentOverview(state).handoverPending,
  2,
  "Returned goods already counted in original handover must not be subtracted twice",
);
state.invoices[0].returned = 0;
state.invoices[0].handed = 3;
value = fulfilmentOverview(state);
assert.equal(value.status, "Partially handed over");
assert.equal(value.action.label, "Create Production Order");
state.pieces = [
  {
    ...base.pieces[0],
    id: id(2121),
    allocated_line: id(2102),
    quantity: 2,
    colour: "Maroon",
  },
];
value = fulfilmentOverview(state);
assert.equal(value.status, "3 handed over · 2 ready");
assert.equal(value.action.label, "Invoice remaining two");
assert.equal(value.cumulativeReady, 5);
assert.equal(
  value.ready,
  2,
  "Already invoiced pieces cannot re-enter the selectable pool",
);
state.order.lines[1].invoiced = 2;
state.pieces = [];
state.invoices.push({
  visitId: id(2131),
  lineId: id(2102),
  quantity: 2,
  reference: "SI-FICTIONAL-2",
  handed: 0,
  returned: 0,
});
value = fulfilmentOverview(state);
assert.equal(value.status, "Invoiced · waiting for collection");
assert.equal(value.action.label, "Hand over 2 pieces");
assert.equal(value.handoverPending, 2);
state.invoices[1].handed = 2;
value = fulfilmentOverview(state);
assert.equal(value.status, "Complete");
assert.equal(value.action.label, "Review invoice progress");
delete state.invoices[0].handed;
value = fulfilmentOverview(state);
assert.equal(value.handed, null);
assert.notEqual(
  value.status,
  "Complete",
  "Unknown handover cannot become a completed order",
);
state.invoices = [];
value = fulfilmentOverview(state);
assert.equal(
  value.handed,
  null,
  "Legacy invoiced counters without exact allocation evidence remain unknown",
);
state = structuredClone(base);
state.order.lines[0].unit = "mtr";
value = fulfilmentOverview(state);
assert.equal(value.orderedLabel, "3 mtr + 2 pieces");
assert.equal(value.action.label, "Hold ready items");
assert.equal(fulfilmentQuantityText(state.order.lines), "3 mtr + 2 pieces");
state.order.status = "cancelled";
state.order.lines = state.order.lines.map((l) => ({
  ...l,
  cancelled: l.quantity,
}));
assert.equal(fulfilmentOverview(state).status, "Cancelled");
console.log(
  "PASS source-only fulfilment states: default/held/planned/received/partial/issued/not-handed/part-handed/final/completed/cancelled, actual selectable vs cumulative ready quantities, native next actions, unknown handover evidence fails closed, original ordered count retained, mixed units not called pieces, no source mutation. Pure state tests are not visual approval.",
);

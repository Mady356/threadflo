import assert from "node:assert/strict";
import type { SalesOrder } from "../lib/threadflo/sales-order";
import { orderActionsDisplay } from "../lib/threadflo/sales-order-actions-display";

const line = (id: string, kind: "custom" | "ready", quantity = 1) => ({
  id,
  kind,
  name: id,
  code: "",
  colour: "",
  quantity,
  unit: "pcs",
  estimatedRate: 0,
  fulfilment: kind === "ready" ? ("Ready" as const) : ("Make" as const),
  instructions: "",
  instructionVersion: 1,
  invoiced: 0,
  cancelled: 0,
});
const order: SalesOrder = {
  id: "source",
  entity: "store",
  reference: "SO-2048",
  revision: 1,
  status: "open",
  customer: { id: "customer", name: "Aditi", phone: "" },
  neededBy: "",
  lines: [
    line("ready-closed", "ready", 2),
    line("kids-closed", "ready"),
    line("ready-open", "ready"),
    line("custom-open", "custom"),
  ],
};
order.lines[0].invoiced = 2;
order.lines[1].invoiced = 1;
const original = structuredClone(order);
const plan = {
  lineId: "custom-open",
  quantity: 1,
  reference: "PRD-330",
  issued: true,
};
const display = orderActionsDisplay(order, [plan]);
assert.deepEqual(
  [display.ordered, display.invoiced, display.remaining],
  [5, 3, 2],
);
assert.equal(display.workStarted, true);
assert.equal(display.custom.length, 1);
assert.equal(display.custom[0].planText, "PRD-330 started");
assert.deepEqual(display.ready, [
  { unit: "pcs", quantity: 1, label: "1 ready-made piece still unbilled" },
]);
assert.deepEqual(
  order,
  original,
  "Presentation cannot mutate the actual source or commands",
);
assert.equal(
  orderActionsDisplay(order, [{ ...plan, issued: false }]).workStarted,
  false,
);
const noPlan = orderActionsDisplay(order, null);
assert.equal(noPlan.hasPlan, false);
assert.equal(noPlan.custom[0].planText, "", "No inferred PRD or started claim");
assert.equal(noPlan.custom[0].started, false);
assert.equal(
  orderActionsDisplay(order, [{ ...plan, lineId: "foreign" }]).hasPlan,
  false,
);
const closed = structuredClone(order);
closed.lines.forEach((row) => {
  row.invoiced = row.quantity;
});
assert.equal(orderActionsDisplay(closed, [plan]).remaining, 0);
assert.deepEqual(orderActionsDisplay(closed, [plan]).custom, []);
assert.deepEqual(orderActionsDisplay(closed, [plan]).ready, []);
closed.lines.forEach((row) => {
  row.invoiced = 0;
  row.cancelled = row.quantity;
});
assert.equal(orderActionsDisplay(closed, []).remaining, 0);
assert.deepEqual(orderActionsDisplay(closed, []).ready, []);
const mixed = structuredClone(order);
mixed.lines.push({ ...line("metres", "ready", 2.5), unit: "metres" });
mixed.lines.push({ ...line("sets", "ready", 2), unit: "sets" });
assert.deepEqual(
  orderActionsDisplay(mixed, []).ready.map(({ unit, quantity }) => [
    unit,
    quantity,
  ]),
  [
    ["pcs", 1],
    ["m", 2.5],
    ["set", 2],
  ],
);
console.log(
  "PASS O29 actual open work, exact PRD/issued source, 3-invoiced/2-open, closed/fully invoiced/no-plan, mixed units and no mutation",
);

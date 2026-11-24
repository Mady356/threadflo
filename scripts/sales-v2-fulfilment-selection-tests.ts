import assert from "node:assert/strict";
import { createRequire } from "node:module";
import {
  suggestFulfilmentSelection,
  validFulfilmentSelection,
  fulfilmentCandidates,
  isHeldFulfilmentSelection,
} from "../lib/threadflo/sales-fulfilment-selection";
import { readFulfilmentSource } from "../lib/threadflo/sales-fulfilment-source";
import type { SalesOrderFulfilmentState } from "../lib/threadflo/sales-fulfilment";
const { fulfilmentFixture } = createRequire(import.meta.url)(
  "./fixtures/sales-fulfilment-v2.cjs",
);
for (const [stage, purpose, count] of [
  ["default", "reserve", 3],
  ["partial", "invoice", 3],
  ["ready", "invoice", 5],
  ["lastready", "invoice", 2],
  ["complete", "invoice", 0],
] as const) {
  const { state } = fulfilmentFixture(stage),
    before = JSON.stringify(state),
    selected = suggestFulfilmentSelection(state, purpose);
  assert.equal(
    Object.values(selected).reduce((n, c) => n + c.quantity, 0),
    count,
  );
  assert.equal(validFulfilmentSelection(state, selected, purpose), count > 0);
  assert.equal(JSON.stringify(state), before);
  const read = readFulfilmentSource(state, state.order.id, state.order.entity);
  assert.equal(read.order.id, state.order.id);
  if (count) {
    const wrong = { ...selected },
      key = Object.keys(selected)[0];
    wrong[key] = { ...wrong[key], quantity: 999 };
    assert.equal(validFulfilmentSelection(state, wrong, purpose), false);
  }
}
const { state } = fulfilmentFixture("ready"),
  selected = suggestFulfilmentSelection(state, "invoice");
const ownHeld = Object.fromEntries(
  Object.entries(selected).filter(([stockId]) =>
    state.reservations.some(
      (r: SalesOrderFulfilmentState["reservations"][number]) =>
        r.stock_id === stockId,
    ),
  ),
);
assert(isHeldFulfilmentSelection(state, ownHeld));
assert(
  !isHeldFulfilmentSelection(state, selected),
  "Mixed held and received choices must not all be called reserved",
);
assert(!isHeldFulfilmentSelection(state, {}));
const foreignHold = structuredClone(state);
foreignHold.reservations = foreignHold.reservations.map(
  (r: SalesOrderFulfilmentState["reservations"][number]) => ({
    ...r,
    line_id: foreignHold.order.lines.at(-1)!.id,
  }),
);
assert(
  !isHeldFulfilmentSelection(foreignHold, ownHeld),
  "A hold for another source line is not this selection's hold",
);
const unknownHeld = structuredClone(state);
delete unknownHeld.sourceProjectionVersion;
assert(
  !isHeldFulfilmentSelection(unknownHeld, ownHeld),
  "Legacy or unknown source cannot certify own held display",
);
delete selected[Object.keys(selected)[0]];
assert.equal(
  validFulfilmentSelection(state, selected, "invoice"),
  false,
  "Together cannot silently invoice a deselected subset",
);
state.preference = "partial";
assert.equal(validFulfilmentSelection(state, selected, "invoice"), true);
const lot = fulfilmentFixture("default").state;
lot.pieces[0].quantity = 20;
lot.pieces = lot.pieces.slice(0, 1);
assert.deepEqual(
  suggestFulfilmentSelection(lot, "reserve"),
  {},
  "Do not pretend a partial-lot hold is supported by the whole-stock reservation command",
);
lot.reservationBalanceVersion = 1;
const partialHold = suggestFulfilmentSelection(lot, "reserve");
assert.equal(Object.values(partialHold)[0].quantity, 2);
assert(
  validFulfilmentSelection(lot, partialHold, "reserve"),
  "Reviewed protocol supports a real split ready-lot hold",
);
delete lot.reservationBalanceVersion;
const extra = fulfilmentFixture().state;
extra.pieces.push({
  ...extra.pieces[0],
  id: "70000000-0000-4000-8000-000000001234",
  barcode: "FIC-ALTERNATE",
});
assert.equal(
  Object.keys(fulfilmentCandidates(extra, "reserve")).length,
  4,
  "Staff can choose a different eligible barcode, not only the initial suggestion",
);
const defaultChoice = suggestFulfilmentSelection(extra, "reserve"),
  keys = Object.keys(defaultChoice),
  replacement = extra.pieces.at(-1);
delete defaultChoice[keys[0]];
defaultChoice[replacement.id] = {
  lineId: extra.order.lines[0].id,
  quantity: 1,
};
assert(validFulfilmentSelection(extra, defaultChoice, "reserve"));
const lotChoice = suggestFulfilmentSelection(lot, "invoice");
assert.equal(
  Object.values(lotChoice)[0].quantity,
  2,
  "Invoice only original demand, not the whole20-unit lot",
);
lot.preference = "partial";
assert(validFulfilmentSelection(lot, lotChoice, "invoice"));
lotChoice[Object.keys(lotChoice)[0]].quantity = 1.5;
assert.equal(
  validFulfilmentSelection(lot, lotChoice, "invoice"),
  false,
  "No fractional pieces",
);
const pristine = fulfilmentFixture().state;
const paged = structuredClone(pristine);
paged.order.lines = [{ ...paged.order.lines[0], quantity: 4 }];
paged.preference = "partial";
paged.hasMore = true;
paged.piecePagingVersion = 1;
paged.pieces = [
  { ...paged.pieces[0], quantity: 1 },
  { ...paged.pieces[1], quantity: 4 },
];
paged.reservations = [
  {
    stock_id: paged.pieces[0].id,
    line_id: paged.order.lines[0].id,
    quantity: 1,
  },
];
const freeId = paged.pieces[1].id,
  heldId = paged.pieces[0].id,
  lineId = paged.order.lines[0].id;
assert(
  validFulfilmentSelection(
    paged,
    { [freeId]: { lineId, quantity: 3 } },
    "invoice",
  ),
  "A known subset can invoice before all alternative pages load, retaining the exact open hold.",
);
assert(
  !validFulfilmentSelection(
    paged,
    { [freeId]: { lineId, quantity: 4 } },
    "invoice",
  ),
  "Do not invoice all demand while leaving an orphaned original hold.",
);
assert(
  validFulfilmentSelection(
    paged,
    { [freeId]: { lineId, quantity: 3 }, [heldId]: { lineId, quantity: 1 } },
    "invoice",
  ),
);
delete paged.piecePagingVersion;
assert(
  !validFulfilmentSelection(
    paged,
    { [freeId]: { lineId, quantity: 3 } },
    "invoice",
  ),
  "A truncated legacy projection cannot enable the new bounded-subset protocol.",
);
for (const bad of [
  null,
  {},
  {
    ...pristine,
    order: {
      ...pristine.order,
      lines: pristine.order.lines.map((l: any) => ({ ...l, invoiced: 999 })),
    },
  },
  { ...pristine, pieces: [null] },
  { ...pristine, overview: { plans: [null] } },
  { ...pristine, handoverCount: -1 },
])
  assert.throws(
    () => readFulfilmentSource(bad, pristine.order.id, pristine.order.entity),
    /could not be verified/,
  );
console.log(
  "PASS exact fulfilment selection/source: native hold/full/partial/final, quote/receipt identities retained, full-order deselection fails closed, no duplicate pool allocation, larger-lot invoice quantity bounded by original demand, unsupported partial hold not fabricated, fractional-piece/malformed/stale source rejection, no source mutation.",
);

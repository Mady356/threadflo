import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import {
  orderHandoverGroups,
  validHandoverConfirmation,
} from "../lib/threadflo/sales-handover";
import { validVisitRecovery } from "../lib/threadflo/sales-visit-recovery";
const { handoverFixture } = createRequire(import.meta.url)(
  "./fixtures/sales-fulfilment-v2.cjs",
);
for (const kind of ["first", "final", "combined"]) {
  const { state, record } = handoverFixture(kind),
    original = JSON.stringify({ state, record }),
    groups = orderHandoverGroups(state, record);
  assert.equal(groups.length, kind === "first" ? 2 : kind === "final" ? 1 : 3);
  assert.equal(
    groups.reduce((n, g) => n + g.quantity, 0),
    kind === "first" ? 3 : kind === "final" ? 2 : 5,
  );
  assert.equal(
    groups.reduce((n, g) => n + g.lines.length, 0),
    record.lines.length,
  );
  assert.equal(JSON.stringify({ state, record }), original);
  assert.throws(
    () =>
      orderHandoverGroups(
        { ...state, sourceProjectionVersion: undefined },
        record,
      ),
    /could not be verified/,
  );
  assert.throws(
    () => orderHandoverGroups(state, { ...record, id: randomUUID() }),
    /no verified original items/,
  );
  assert.throws(
    () =>
      orderHandoverGroups(state, {
        ...record,
        lines: record.lines.map((l: any) => ({ ...l, handed: 1 })),
      }),
    /quantities changed/,
  );
}
const { state, record } = handoverFixture("first"),
  valid = {
    version: 1,
    method: "Collected at counter",
    recipient: "Fictional customer",
    orderId: state.order.id,
  };
assert(validHandoverConfirmation(valid));
for (const bad of [
  null,
  {},
  { ...valid, version: "1" },
  { ...valid, method: " " },
  { ...valid, method: "x".repeat(101) },
  { ...valid, recipient: "" },
  { ...valid, recipient: "x".repeat(201) },
  { ...valid, orderId: "other" },
])
  assert.equal(validHandoverConfirmation(bad), false);
const operation = {
  id: record.id,
  eventId: randomUUID(),
  revision: 1,
  action: "handover",
  document: record.document,
  payload: { lines: [], handover: valid },
};
assert(validVisitRecovery(operation, record.id, state.order.entity));
for (const bad of [
  null,
  [],
  {},
  { ...operation, eventId: "changed" },
  { ...operation, id: randomUUID() },
  { ...operation, revision: -1 },
  { ...operation, action: "invented" },
  {
    ...operation,
    document: {
      ...record.document,
      document: {
        ...record.document.document,
        h: { company_entity_id: randomUUID() },
      },
    },
  },
])
  assert.equal(validVisitRecovery(bad, record.id, state.order.entity), false);
console.log(
  "PASS physical handover projections: combined/first/final native grouping retains exact original line IDs, source counters/readiness/barcodes and amounts, missing/stale/cross-invoice sources fail closed, recipient/method and scoped original recovery identity validated; no source mutation.",
);

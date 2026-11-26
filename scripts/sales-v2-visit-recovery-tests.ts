import assert from "node:assert/strict";
import {
  assertVisitSource,
  retainedConfirmationVisit,
} from "../lib/threadflo/sales-visit-recovery";
const id = "97000000-0000-4000-8000-000000000002",
  entity = "97000000-0000-4000-8000-000000000001",
  operation = { revision: 2, eventId: "97000000-0000-4000-8000-000000000003" },
  source = {
    id,
    company_entity_id: entity,
    revision: 2,
    document: { id, document: { h: { company_entity_id: entity }, lines: [] } },
    events: [],
  };
assert.doesNotThrow(() => assertVisitSource(source, id, entity, operation));
assert.doesNotThrow(() =>
  assertVisitSource(
    { ...source, events: [{ id: operation.eventId, kind: "confirm" }] },
    id,
    entity,
    operation,
  ),
);
for (const invalid of [
  null,
  [],
  42,
  { ...source, id: entity },
  { ...source, company_entity_id: id },
  { ...source, revision: 1 },
  { ...source, revision: "2" },
  { ...source, events: undefined },
  { ...source, events: {} },
  { ...source, events: [null] },
  { ...source, events: [{ id: "not-an-event", kind: "confirm" }] },
  { ...source, document: { ...source.document, id: entity } },
  {
    ...source,
    document: { id, document: { h: { company_entity_id: id }, lines: [] } },
  },
])
  assert.throws(() => assertVisitSource(invalid, id, entity, operation));
assert.equal(source.revision, 2);
assert.deepEqual(source.events, []);
const originalVisit = {
  id,
  revision: 2,
  status: "active",
  payments: [],
  requests: [],
  context: {},
  filters: {},
  document: { form: "si", h: { company_entity_id: entity }, lines: [] },
};
const retained = {
  ...operation,
  id,
  action: "confirm",
  document: originalVisit,
};
const retainedBytes = JSON.stringify(retained);
assert.equal(retainedConfirmationVisit(retained, id, entity), originalVisit);
assert.equal(
  retainedConfirmationVisit({ ...retained, action: "exchange" }, id, entity),
  originalVisit,
);
assert.equal(
  retainedConfirmationVisit({ ...retained, action: "save" }, id, entity),
  null,
);
assert.equal(retainedConfirmationVisit(null, id, entity), null);
assert.throws(() => retainedConfirmationVisit(retained, entity, entity));
assert.throws(() =>
  retainedConfirmationVisit(
    { ...retained, document: { ...originalVisit, payments: null } },
    id,
    entity,
  ),
);
assert.equal(
  JSON.stringify(retained),
  retainedBytes,
  "Display selection never rewrites the retained command or its revision",
);
console.log(
  "PASS original visit recovery: exact visit/store/document, complete event history and no older revision required before authoritative absence/replay; malformed or foreign200 is never proof of failure; source retained unchanged.",
);

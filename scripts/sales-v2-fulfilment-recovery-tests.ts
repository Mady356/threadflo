import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  canClearFulfilmentRejection,
  validFulfilmentRecovery,
} from "../lib/threadflo/sales-fulfilment-recovery";
const entity = randomUUID(),
  order = randomUUID(),
  original = {
    entity,
    order,
    operation: randomUUID(),
    request: {
      action: "preference",
      orderRevision: 1,
      revision: 0,
      preference: "partial",
    },
  };
assert(validFulfilmentRecovery(original, entity, order));
for (const bad of [
  null,
  [],
  {},
  { ...original, entity: randomUUID() },
  { ...original, order: randomUUID() },
  { ...original, operation: "another-request" },
  { ...original, request: { ...original.request, revision: -1 } },
  { ...original, request: { ...original.request, orderRevision: 0.5 } },
  {
    ...original,
    request: { action: "invented", revision: 0, orderRevision: 1 },
  },
])
  assert.equal(validFulfilmentRecovery(bad, entity, order), false);
assert.equal(canClearFulfilmentRejection(true, "not_applied"), true);
assert.equal(
  canClearFulfilmentRejection(false, "not_applied"),
  false,
  "A later rejection cannot disprove an older uncertain commit",
);
assert.equal(canClearFulfilmentRejection(true, "unknown"), false);
assert.equal(canClearFulfilmentRejection(false, "unknown"), false);
console.log(
  "PASS fulfilment recovery: exact scoped UUID/action/revision required; corrupt identity retained and writes blocked; only first-attempt confirmed non-application clears a request, never a later rejection after an ambiguous commit.",
);

import assert from "node:assert/strict";
import {
  canClearAdvanceRejection,
  readAdvanceRecovery,
  readAdvanceReconciliation,
} from "../lib/threadflo/sales-advance-management-recovery";
import type { AdvanceManagementIntent } from "../lib/threadflo/sales-advance-management";
const id = (n: number) =>
  `85000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const scope = { business: id(1), actor: id(2), entity: id(3), orderId: id(4) };
const intent: AdvanceManagementIntent = {
  version: 2,
  entity: scope.entity,
  orderId: scope.orderId,
  operation: id(5),
  request: {
    version: 2,
    action: "refund_paid",
    orderRevision: 3,
    fulfilmentRevision: 4,
    amount: 1000,
    date: "2026-11-24",
    method: "UPI",
    reference: "ACTUAL-123",
    sent: true,
  },
};
const original = JSON.stringify(intent);
const envelope = {
  version: 1,
  business: scope.business,
  actor: scope.actor,
  intent,
};
assert.deepEqual(
  readAdvanceRecovery(JSON.parse(JSON.stringify(envelope)), scope).intent,
  intent,
);
for (const bad of [
  null,
  [],
  {},
  { ...envelope, actor: id(99) },
  { ...envelope, business: id(99) },
  { ...envelope, extra: true },
  { ...envelope, intent: { ...intent, entity: id(99) } },
  {
    ...envelope,
    intent: { ...intent, request: { ...intent.request, sent: false } },
  },
])
  assert.throws(() => readAdvanceRecovery(bad, scope));
const absent = {
  version: 2,
  entity: scope.entity,
  orderId: scope.orderId,
  operation: intent.operation,
  confirmedAbsent: true,
  request: null,
  result: null,
};
assert.deepEqual(readAdvanceReconciliation(absent, intent), {
  confirmedAbsent: true,
  result: null,
});
for (const bad of [
  { ...absent, confirmedAbsent: "true" },
  { ...absent, confirmedAbsent: 1 },
  { ...absent, operation: id(99) },
  { ...absent, orderId: id(99) },
  { ...absent, entity: id(99) },
  { ...absent, request: intent.request },
  { ...absent, result: {} },
  { ...absent, confirmedAbsent: false },
])
  assert.throws(() => readAdvanceReconciliation(bad, intent));
assert.throws(
  () =>
    readAdvanceReconciliation(
      {
        ...absent,
        confirmedAbsent: false,
        request: { ...intent.request, amount: 900 },
        result: {},
      },
      intent,
    ),
  /does not match/,
);
assert(canClearAdvanceRejection(true, 403, {}));
assert(canClearAdvanceRejection(true, 401, {}));
assert(canClearAdvanceRejection(true, 409, { rejectedUncommitted: true }));
for (const code of [403, 401, 409, 503, 500])
  assert.equal(
    canClearAdvanceRejection(false, code, { rejectedUncommitted: true }),
    false,
  );
assert.equal(
  canClearAdvanceRejection(true, 409, { rejectedUncommitted: "true" }),
  false,
);
assert.equal(
  canClearAdvanceRejection(true, 503, { rejectedUncommitted: true }),
  false,
);
assert(
  canClearAdvanceRejection(false, 409, { rejectedUncommitted: true }, true),
);
assert.equal(canClearAdvanceRejection(false, 403, {}, true), false);
assert.equal(
  canClearAdvanceRejection(false, 503, { rejectedUncommitted: true }, true),
  false,
);
// Lost response -> later403 -> reload: identity is still the exact original.
const reloaded = readAdvanceRecovery(
  JSON.parse(JSON.stringify(envelope)),
  scope,
);
assert.equal(canClearAdvanceRejection(false, 403, {}), false);
assert.equal(JSON.stringify(reloaded.intent), original);
assert.equal(
  readAdvanceReconciliation(absent, reloaded.intent).confirmedAbsent,
  true,
);
assert.equal(JSON.stringify(intent), original);
console.log(
  "PASS ADV immutable scoped intent, malformed cache fail-closed, strict absence, and lost-response →403→reload identity guards.",
);

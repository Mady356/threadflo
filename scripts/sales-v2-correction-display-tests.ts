import assert from "node:assert/strict";
import {
  correctionSettlementText,
  validCorrectionRefundState,
  type CorrectionLink,
} from "../lib/threadflo/sales-correction-display";
import type { RefundState } from "../lib/threadflo/sales-refunds";

const entry: CorrectionLink = {
  id: "adjustment-1",
  reference: "ADJ/2627/0088",
  amount: 100,
  balanceReduction: 0,
  settlement: "Refund later",
};
const state: RefundState = {
  next: null,
  payables: [
    {
      id: entry.id,
      visit_id: "visit-1",
      amount: 100,
      paid: 0,
      remaining: 100,
      planned_method: "UPI",
      revision: 1,
      accounting_date: "2026-11-20",
      created_at: "2026-11-20T12:00:00Z",
    },
  ],
  payments: [],
};
assert(validCorrectionRefundState(state));
assert.equal(
  correctionSettlementText(entry, state),
  "Refund due ₹100 · payment pending",
);
assert.equal(
  correctionSettlementText({ ...entry, balanceReduction: 100 }),
  "Outstanding reduced by ₹100",
);
for (const balanceAfter of [0, 19900])
  assert.equal(
    correctionSettlementText({ ...entry, balanceReduction: 100, balanceAfter }),
    `Outstanding reduced to ₹${balanceAfter.toLocaleString("en-IN")}`,
  );
for (const balanceAfter of [null, undefined, -1, NaN, Infinity])
  assert.equal(
    correctionSettlementText({ ...entry, balanceReduction: 100, balanceAfter }),
    "Outstanding reduced by ₹100",
  );
assert.equal(
  correctionSettlementText({ ...entry, balanceAfter: 0 }, state),
  "Refund due ₹100 · payment pending",
  "A balance snapshot does not imply that an adjustment reduced the full debt",
);
assert.equal(
  correctionSettlementText({ ...entry, settlement: "Store credit" }),
  "₹100 store credit recorded",
);
assert.equal(
  correctionSettlementText(entry),
  "Refund due ₹100 · payment history not loaded",
);
assert(
  !/RF\/|SC\/|Cash|UPI/.test(
    correctionSettlementText({ ...entry, settlement: "Refund paid" }),
  ),
);
const paid: RefundState = {
  ...state,
  payables: [{ ...state.payables[0], paid: 100, remaining: 0 }],
  payments: [
    {
      id: "payment-1",
      amount: 100,
      method: "Bank transfer",
      reference: "Actual-bank-reference",
      payable: entry.id,
      date: "2026-11-20",
      created_at: "2026-11-20T12:01:00Z",
    },
  ],
};
assert(validCorrectionRefundState(paid));
assert.equal(
  correctionSettlementText(entry, paid),
  "Actual-bank-reference · ₹100 · Bank · refund paid",
);
assert.equal(
  correctionSettlementText(entry, {
    ...paid,
    payments: [{ ...paid.payments[0], documentReference: "RF/2627/0019" }],
  }),
  "RF/2627/0019 · Actual-bank-reference · ₹100 · Bank · refund paid",
);
assert.equal(
  correctionSettlementText(entry, {
    ...paid,
    payments: [{ ...paid.payments[0], payable: "other" }],
  }),
  "Refund due ₹100 · payment history not loaded",
);
for (const bad of [
  null,
  {},
  { ...state, next: -1 },
  { ...state, payables: [null] },
  { ...state, payments: [null] },
  { ...paid, payments: [{ ...paid.payments[0], method: "Imagined method" }] },
  { ...paid, payments: [{ ...paid.payments[0], documentReference: 29 }] },
  {
    ...paid,
    payments: [{ ...paid.payments[0], documentReference: "R".repeat(201) }],
  },
  { ...state, payables: [{ ...state.payables[0], amount: NaN }] },
]) {
  assert.doesNotThrow(() => validCorrectionRefundState(bad));
  assert.equal(validCorrectionRefundState(bad), false);
}
console.log(
  "PASS correction display: only actual source-linked refund/payable/payment evidence; no invented RF/SC number or method; malformed histories fail closed.",
);

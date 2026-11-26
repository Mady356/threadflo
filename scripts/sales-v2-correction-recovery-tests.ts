import assert from "node:assert/strict";
import {
  correctionCacheHasUnverifiedIntent,
  clearCorrectionRejection,
  validCorrectionIntent as validateIntent,
  validCorrectionResult,
  type CorrectionIntent,
} from "../lib/threadflo/sales-correction-recovery";
const id = (n: number) =>
  `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const scope = {
  business: "fictional-business",
  actor: "fictional-owner",
  entity: id(1),
  visit: id(2),
};
const intent: CorrectionIntent = {
  action: "commit",
  visit: scope.visit,
  operation: id(3),
  scope,
  request: {
    revision: 2,
    date: "2026-11-20",
    lines: [{ lineId: id(4), unitPrice: 1000 }],
    reason: "Price entered incorrectly",
    settlement: "Refund later",
    method: "Cash",
    paymentReference: "",
    paymentSent: false,
    legalReview: {
      annualReturnNotFiled: true,
      taxEligibilityReviewed: true,
      recipientTaxReviewed: true,
    },
  },
};
const lines = new Set([id(4)]);
const validCorrectionIntent = (
  ...args: Parameters<typeof validateIntent>
): boolean => validateIntent(...args);
assert(validCorrectionIntent(intent, scope, lines));
assert(!validCorrectionIntent(intent, { ...scope, actor: "other" }, lines));
assert(!validCorrectionIntent(intent, { ...scope, entity: id(9) }, lines));
assert(
  !validCorrectionIntent(
    { ...intent, operation: "-".repeat(36) },
    scope,
    lines,
  ),
);
assert(
  !validCorrectionIntent(
    {
      ...intent,
      request: { ...intent.request, lines: [{ lineId: id(9), unitPrice: 1 }] },
    },
    scope,
    lines,
  ),
);
assert(
  !validCorrectionIntent(
    {
      ...intent,
      request: {
        ...intent.request,
        lines: [{ lineId: id(4), unitPrice: NaN }],
      },
    },
    scope,
    lines,
  ),
);
assert(
  !validCorrectionIntent(
    { ...intent, request: { ...intent.request, legalReview: {} } },
    scope,
    lines,
  ),
);
const legacy = { ...intent, scope: undefined };
assert(!validCorrectionIntent(legacy, scope, lines));
assert(validCorrectionIntent(legacy, scope, lines, true));
assert(clearCorrectionRejection(true, "not_applied"));
assert(!clearCorrectionRejection(false, "not_applied"));
assert(!clearCorrectionRejection(true, "unknown"));
assert(!correctionCacheHasUnverifiedIntent(null));
assert(
  !correctionCacheHasUnverifiedIntent(
    JSON.stringify({ version: 2, draft: { price: "1000" }, pending: null }),
  ),
);
for (const raw of [
  "corrupt retained bytes",
  "null",
  "{}",
  JSON.stringify({ version: 1, draft: {}, pending: null }),
  JSON.stringify({ version: 2, draft: {} }),
  JSON.stringify({ version: 2, draft: {}, pending: intent }),
])
  assert(correctionCacheHasUnverifiedIntent(raw));
assert(
  validCorrectionResult(
    {
      id: intent.operation,
      reference: "ADJ/2627/1",
      amount: 100,
      settlement: "Refund later",
    },
    intent,
  ),
);
assert(
  !validCorrectionResult(
    {
      id: id(9),
      reference: "ADJ/2627/1",
      amount: 100,
      settlement: "Refund later",
    },
    intent,
  ),
);
assert(
  !validCorrectionResult(
    {
      id: intent.operation,
      reference: "",
      amount: 100,
      settlement: "Refund later",
    },
    intent,
  ),
);
const balanceResult = {
  id: intent.operation,
  reference: "ADJ/2627/2",
  amount: 100,
  settlement: "Balance adjustment",
  refundDue: 0,
  creditIssued: 0,
  balanceDue: 1900,
};
assert(validCorrectionResult(balanceResult, intent));
assert(
  !validCorrectionResult({ ...balanceResult, refundDue: undefined }, intent),
);
assert(!validCorrectionResult({ ...balanceResult, refundDue: 1 }, intent));
assert(!validCorrectionResult({ ...balanceResult, creditIssued: 1 }, intent));
console.log(
  "PASS correction recovery: exact original scope/UUID/source lines/request, deliberate legacy adoption, malformed cache fails closed, later rejection cannot clear unknown operation, committed result identity validated.",
);

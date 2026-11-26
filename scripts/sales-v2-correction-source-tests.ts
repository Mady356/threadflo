import assert from "node:assert/strict";
import { validCorrectionFinance } from "../lib/threadflo/sales-correction-source";
const source = {
  version: 1,
  adjusted: 0,
  balanceDue: 0,
  adjustments: [],
  adjustmentCredits: [],
};
assert(validCorrectionFinance(source, new Set()));
const monies = Object.fromEntries(
  [
    "gross",
    "discount",
    "charges",
    "amount",
    "taxable",
    "cgst",
    "sgst",
    "utgst",
    "igst",
    "reverseCharge",
    "roundOff",
    "payable",
  ].map((key) => [key, 0]),
);
const tax = {
  version: "gst-in-v1",
  transaction: "adjustment",
  date: "2026-11-24",
  taxDate: "2026-11-24",
  sellerGstin: "",
  recipientGstin: "",
  placeOfSupply: "",
  interstate: false,
  unionTerritory: false,
  inclusive: true,
  totals: monies,
  lines: [],
  summary: [],
};
const entry = {
  id: "actual-event",
  reference: "ADJ/2627/1",
  amount: 100,
  balanceReduction: 100,
  date: "2026-11-24",
  reason: "Actual correction",
  settlement: "Balance adjustment",
  snapshot: {
    original: tax,
    revised: tax,
    amount: 100,
    lines: [
      { lineId: "actual-line", quantity: 1, oldPrice: 1000, newPrice: 900 },
    ],
  },
};
for (const balanceAfter of [undefined, null, 0, 19900])
  assert(
    validCorrectionFinance(
      { ...source, adjustments: [{ ...entry, balanceAfter }] },
      new Set(["actual-line"]),
    ),
  );
for (const balanceAfter of [-1, NaN, Infinity, "19900"]) {
  assert.equal(
    validCorrectionFinance(
      { ...source, adjustments: [{ ...entry, balanceAfter }] },
      new Set(["actual-line"]),
    ),
    false,
    "Only finite nonnegative actual immutable per-event balances are displayable",
  );
}
for (const malformed of [
  null,
  {},
  { ...source, balanceDue: NaN },
  { ...source, adjustments: [null] },
  { ...source, adjustments: [{ snapshot: { lines: [] } }] },
  { ...source, adjustmentCredits: [null] },
  { ...source, lineBasis: [null] },
  { ...source, retainedBasisVersion: 1 },
]) {
  assert.doesNotThrow(() => validCorrectionFinance(malformed, new Set()));
  assert.equal(validCorrectionFinance(malformed, new Set()), false);
}
console.log(
  "PASS correction source: malformed nested history, non-finite balances, missing retained basis and null rows fail closed before render; no source amount inferred.",
);

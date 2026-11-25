import assert from "node:assert/strict";
import {
  correctionPriceDisplay,
  correctionPriceInput,
} from "../lib/threadflo/sales-correction-price";
for (const [raw, formatted] of [
  ["1000", "1,000"],
  ["1234567.50", "12,34,567.50"],
  ["1000.", "1,000."],
  ["0.05", "0.05"],
  ["0001000.00", "1,000.00"],
  ["", ""],
  ["-1", "-1"],
])
  assert.equal(correctionPriceDisplay(raw), formatted);
for (const [typed, raw] of [
  ["1,000", "1000"],
  ["12,34,567.50", "1234567.50"],
  ["1,234,567.50", "1234567.50"],
  ["1000.", "1000."],
  ["1,2", "1,2"],
  [".5", ".5"],
  ["0.00", "0.00"],
])
  assert.equal(correctionPriceInput(typed), raw);
assert.equal(Number(correctionPriceInput("1,000")), 1000);
assert(Number.isNaN(Number(correctionPriceInput("1,2"))));
console.log(
  "PASS correction price: blur-only Indian grouping, decimal/caret editing source retained, correctly grouped paste normalized wholly, invalid grouping not reinterpreted.",
);

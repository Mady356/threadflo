import assert from "node:assert/strict";
import { capHistory } from "./product-stock-fixtures";
import { demandForecast } from "../lib/intelligence/product-stock/forecast";
import { reviewedInputs } from "../lib/intelligence/product-stock/reviewed-inputs";
import { productStockProfile, REVIEW_POLICY, type Input } from "../lib/intelligence/product-stock/profile";
import { assessProduct, compareOutcome, reviewedPlan } from "../lib/intelligence/product-stock/cases";

const today = "2026-12-07";
const asOf = today + "T15:00:00.000Z";
const trail = capHistory(today);
const forecast = demandForecast(trail, asOf, 14, 3);
assert.ok(forecast.expected && forecast.expected > 65);
assert.ok(forecast.interval && forecast.interval[0] < forecast.expected && forecast.interval[1] > forecast.expected);
assert.ok(forecast.validation.origins > 70);
assert.ok(forecast.validation.intervalCoverage !== null);
assert.ok(forecast.validation.stockoutPerformance!.truePositive > 0);
assert.deepEqual(demandForecast(trail.slice(-20), asOf, 14, 3).expected, null);
const revision = [...trail, { date: "2026-11-30", sold: 1000, availability: "available" as const, knownAt: "2026-12-09T00:00:00Z" }];
assert.deepEqual(demandForecast(revision, asOf, 14, 3), forecast);
const delayed = trail.map((row, i) => i % 4 === 0 ? { ...row, knownAt: "2027-01-05T00:00:00Z" } : row);
assert.deepEqual(demandForecast(delayed, asOf, 14, 3), demandForecast(delayed.filter(row => Date.parse(row.knownAt) <= Date.parse(asOf)), asOf, 14, 3));
assert.equal(reviewedInputs({ unit: "unit", incomingComplete: true, incoming: [{ recordId: "test", quantity: 3, arrivesOn: "2026-02-31" }] },
  "unit", asOf, true).incoming, null);

const data: Input = {
  product: { id: "field-cap", title: "Field Cap" }, subject: "online:fixture-cap", variant: "slate", location: "warehouse", unit: "unit",
  asOf, from: "2026-10-12", to: today, stock: [], stockKnown: false, authority: { stock: "shopify", sales: "shopify", selection: "Synthetic" },
  salesCoverage: "complete_recorded_window", sales: [
    { id: "line-1", unit: "unit", currency: "USD", quantity: 37, returned: 2, revenueMinor: 88800, returnedMinor: 4800 },
    { id: "line-1", unit: "unit", currency: "USD", quantity: 37, returned: 2, revenueMinor: 88800, returnedMinor: 4800 },
  ],
  incoming: [{ id: "lot-1", quantity: 12, unit: "unit", arrivesOn: "2026-12-11" }], policy: { ...REVIEW_POLICY, unitCostMinor: 900,
    currency: "USD", leadDays: [3, 4, 6], safetyStock: 5, minimum: 10, multiple: 5 }, history: trail,
  storefront: 3, gaps: [], conflicts: [], refs: [],
};
const profile = productStockProfile(data);
const decision = assessProduct(profile)[0];
assert.equal(profile.metrics.gross.value, 37);
assert.equal(profile.metrics.net.value, 35);
assert.equal(decision.quantity, 65);
assert.equal(decision.orderBy, today);
assert.equal(decision.expenditureMinor, 58500);
assert.equal(assessProduct(productStockProfile({ ...data, policy: { ...data.policy, maxSpendMinor: 1 } }))[0].quantity, undefined);
assert.equal(assessProduct(productStockProfile({ ...data, incoming: null }))[0].quantity, undefined);
assert.equal(assessProduct(productStockProfile({ ...data, conflicts: ["Two channel stock observations"] }))[0].kind, "stock_conflict");
assert.equal(reviewedPlan({ kind: decision.kind, focus: "sales", evidence: ["E1"], quantity: 9000 }, [decision], ["E1"]), null);
assert.equal(reviewedPlan({ kind: decision.kind, focus: "sales", evidence: ["E2"] }, [decision], ["E1"]), null);
assert.deepEqual(reviewedPlan({ kind: decision.kind, focus: "supplier", evidence: ["E1"] }, [decision], ["E1"]), {
  kind: decision.kind, focus: "supplier", evidence: ["E1"],
});
const later = productStockProfile({ ...data, history: capHistory("2026-12-23"), from: today, to: "2026-12-23", asOf: "2026-12-23T15:00:00Z" });
assert.equal(compareOutcome(profile, later)?.stockoutObserved, false);
assert.notEqual(compareOutcome(profile, later)?.forecastError, null);
assert.equal(compareOutcome(profile, productStockProfile({ ...data, location: "other-store" })), null);
console.log("PASS deterministic forecasting, rolling validation, future data fencing, deduplication, dated replenishment, budgeting, planner constraints and outcome comparisons");
console.log(JSON.stringify({ forecast: forecast.expected, interval: forecast.interval, ...forecast.validation }));

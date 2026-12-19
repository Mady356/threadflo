import assert from "node:assert/strict";
import { dateAdd } from "../lib/intelligence/reports";
import { deriveAvailability, type StockSample, type Transition } from "../lib/intelligence/product-stock/history";
import { evaluateDemandMethods } from "../lib/intelligence/product-stock/methods";
import { projectAvailability, stockoutEvaluation, type ProjectionInput, type StockoutTrial } from "../lib/intelligence/product-stock/projection";

const day = (n: number) => dateAdd("2026-12-07", n);
const asOf = day(0) + "T15:00:00Z";
const histories = {
  stable: (n: number) => 5 + n % 3,
  trending: (n: number) => Math.floor(2 + n / 10) + n % 3,
  intermittent: (n: number) => n % 5 === 1 ? 8 + n % 3 : 0,
};
for (const [name, series] of Object.entries(histories)) {
  const input = Array.from({ length: 180 }, (_, i) => ({ date: day(i - 180), knownAt: day(i - 179) + "T00:00:00Z",
    sold: series(i), availability: "available" as const }));
  const result = evaluateDemandMethods(input, asOf, 7);
  assert.ok(result.expected !== null && result.mae !== null && result.origins > 12);
  assert.ok(result.intervalOrigins > 0);
  assert.equal(evaluateDemandMethods(input.slice(0, 18), asOf, 7).expected, null);
  assert.deepEqual(evaluateDemandMethods([...input, { ...input[179], sold: 1e6, knownAt: day(1) + "T00:00:00Z" }], asOf, 7), result);
  const partial = input.map(row => ({ ...row, availability: "partial" as const }));
  assert.equal(evaluateDemandMethods(partial, asOf, 7).expected, null);
  console.log("PASS method", name, JSON.stringify(result));
}

const sample = (n: number, available: number, coverage: StockSample["coverage"] = "reconciled"): StockSample =>
  ({ id: "sample-" + n, available, observed_at: day(n) + "T00:00:00Z", known_at: day(n) + "T03:00:00Z", coverage });
const change = (id: number, date: string, delta: number, tx = id): Transition =>
  ({ id, tx, delta, recorded_at: date, stock_id: "fixture-stock" });
const input = { from: day(-5), to: day(-2), samples: [sample(-5, 3), sample(-4, 0), sample(-3, 0), sample(-2, 2)],
  changes: [change(1, day(-5) + "T13:00:00Z", -3), change(2, day(-3) + "T16:00:00Z", 2)],
  coherent: true, sales: new Map([[day(-5), { sold: 3, ids: ["settled-line"] }]]), missingSaleDays: new Set([day(-4)]) };
const observed = deriveAvailability(input);
assert.deepEqual(observed.map(row => row.availability), ["partial", "unavailable", "partial"]);
assert.equal(observed[1].sold, null);
assert.deepEqual(deriveAvailability({ ...input, changes: [...input.changes, input.changes[0]] }), observed);
assert.equal(deriveAvailability({ ...input, changes: [change(3, day(-5) + "T18:00:00Z", 2), ...input.changes] })[0].reconciliation, "point_only");
const corrected = deriveAvailability({ ...input, sales: new Map([[day(-5), { sold: 2, ids: ["revised-line"] }]]) });
assert.equal(corrected[0].sold, 2);
const sparse = deriveAvailability({ ...input, samples: input.samples.map(row => ({ ...row, coverage: "point" })) });
assert.ok(sparse.every(row => row.availability === "unknown" || row.availability === "partial"));
console.log("PASS history transition deduplication, late unexplained changes, corrections, whole-day zero, partial days and sparse observations");

const projection: ProjectionInput = { origin: day(0), opening: 6, horizon: 7, demand: 21, range: [14, 28],
  incoming: [{ id: "first", quantity: 20, arrivesOn: day(3), latestOn: day(5) }],
  commitments: [{ id: "existing", quantity: 2, on: day(1), alreadyReserved: true }], deliveryDays: [3, 5, 7] };
const forward = projectAvailability(projection);
assert.equal(forward.expected?.shortageOn, day(2));
assert.equal(forward.beforeArrival, true);
assert.equal(forward.resolvesAfterArrival, true);
assert.equal(forward.newPurchaseCanPrevent, false);
assert.equal(forward.conservative?.shortageOn, day(1));
assert.equal(forward.expected?.days[1].commitments, 0);
assert.equal(projectAvailability({ ...projection, incoming: [{ id: "planned", quantity: 100, arrivesOn: day(0), certainty: "planned" }] }).expected?.shortageDays, 5);

function trial(opening: number | null, demand: number | null, receipts: [number, number][] | null, shortage: number | null, complete = true, pending?: number): StockoutTrial {
  return { evidence: { origin: day(0), horizon: 7, opening, demand, range: null,
    incoming: receipts?.map(([offset, quantity], i) => ({ id: String(i), arrivesOn: day(offset), quantity })) ?? null,
    commitments: pending ? [{ id: "allocation", on: day(1), quantity: pending, alreadyReserved: false }] : [] },
    observedOn: shortage === null ? null : day(shortage), complete };
}
const trials = [
  trial(8, 14, [[2, 10]], null),                  // stable demand with timely receipt
  trial(8, 14, [[5, 10]], 4),                     // delayed supplier
  trial(6, 21, [[2, 8], [5, 12]], null),          // multiple receipts
  trial(10, 14, [[5, 6]], 2, true, 7),            // new allocation; actual starts sooner
  trial(4, 14, [[4, 14]], 2),                     // temporary shortage clears after delivery
  trial(2, 21, [[1, 20]], 0),                     // shortage before next day
  trial(20, 14, [], 3),                          // unexpected demand spike
  trial(4, 21, [[4, 10]], null),                  // unexpected returns prevent shortage
  trial(5, 14, [[1, 15]], null),                  // documented transfer in
  trial(8, 21, [], 2, false),                     // partial availability labels
  trial(null, 21, [], 2),                        // missing inventory anchor
  trial(6, 28, null, 3),                         // missing commitments
  trial(3, 0, [], null),                         // low on-hand stock with intermittent demand
  trial(18, 16, [], null),                       // stable, covered
];
const benchmark = stockoutEvaluation(trials);
const commonCoverage = stockoutEvaluation(trials.filter(trial => trial.complete && trial.evidence.opening !== null &&
  trial.evidence.demand !== null && trial.evidence.incoming !== null));
assert.ok(benchmark.projection.precision! > benchmark.openingOnlyV1.precision!);
assert.ok(benchmark.projection.recall! > benchmark.lowStock.recall!);
assert.equal(benchmark.projection.abstained, 3);
assert.equal(benchmark.projection.falseNegative, 1);
console.log("PASS projection, datable arrivals, uncovered commitment, stockout-before-delivery and independent event labels", JSON.stringify({ allTrials: benchmark, commonCoverage }));

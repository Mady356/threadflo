/**
 * Reporting-mode performance guard. It does not fail a pull request.
 * Set THREADFLO_PERF_GATE=1 only after a baseline from this machine exists and the variance is known.
 * The browser journeys in scripts/perf/run-mobile-timings.sh stay manual. They are not a recurring workflow.
 *
 *   node scripts/perf/regression-guard.mjs
 *   PERF_GUARD_WRITE=1 node scripts/perf/regression-guard.mjs
 */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { performance } from "node:perf_hooks";
import {
  addToSale, barcode, catalogue, coldCatalogue, customerLookup, imageDescriptors, modules, productionMove,
  purchaseEntry, reopenDraft, search, stockTotal, warmCatalogue,
} from "./guard-subject.mjs";
import { compareJourneys } from "./compare-baseline.mjs";

const SAMPLES = 30;
const rows = catalogue(2000);
const people = Array.from({ length: 400 }, (_, index) => ({ id: index, name: index === 250 ? "Palitu Counter" : `Buyer ${index}` }));
const beyond = rows[1500];

function checkCorrectness() {
  assert.equal(rows.length, 2000);
  const found = search(rows, "Cap 1500");
  assert.ok(found.some(row => row.id === beyond.id));
  assert.equal(stockTotal(rows), rows.reduce((sum, row) => sum + row.qty, 0));
  const hit = barcode(rows, beyond.barcode);
  assert.equal(hit?.price, beyond.price);
  assert.equal(hit?.qty, beyond.qty);
  const sale = addToSale({ lines: [] }, beyond, 2);
  assert.equal(sale.lines[0].qty, 2);
  assert.equal(sale.lines[0].price, beyond.price);
  const purchase = purchaseEntry({ lines: [] }, { sku: beyond.sku, qty: 3, price: beyond.price });
  assert.equal(reopenDraft(purchase).lines[0].qty, 3);
  const issued = productionMove([{ sku: beyond.sku, qty: beyond.qty }], beyond.sku, 1, "issue");
  const received = productionMove(issued, beyond.sku, 1, "receipt");
  assert.equal(received[0].qty, beyond.qty);
  assert.equal(customerLookup(people, "Palitu").length, 1);
  assert.equal(imageDescriptors(rows).length, 50);
  assert.equal(modules().length, 5);
  assert.equal(coldCatalogue().length, 2000);
  assert.equal(warmCatalogue().length, 2000);
}

function quantile(sorted, fraction) {
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * fraction) - 1));
  return Math.round(sorted[index] * 100) / 100;
}

function summarize(name, samples, extra) {
  const sorted = [...samples].sort((a, b) => a - b);
  const mean = samples.reduce((sum, value) => sum + value, 0) / samples.length;
  const variance = samples.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (samples.length - 1);
  return {
    name, samples: samples.length, p50: quantile(sorted, 0.5),
    p95: samples.length >= 20 ? quantile(sorted, 0.95) : null,
    p99: samples.length >= 100 ? quantile(sorted, 0.99) : null,
    stdev: Math.round(Math.sqrt(variance) * 100) / 100,
    tail: samples.length >= 100 ? "reported" : "p99 withheld: fewer than 100 samples",
    ...extra,
  };
}

async function time(name, work, extra) {
  const samples = [];
  for (let index = 0; index < SAMPLES; index += 1) {
    checkCorrectness();
    const start = performance.now();
    const result = work();
    samples.push(performance.now() - start);
    assert.ok(result !== undefined);
  }
  return summarize(name, samples, extra);
}

const heapBefore = process.memoryUsage().heapUsed;
const cold = await time("cold-catalogue-build", () => coldCatalogue(), { requests: 0, bytes: 0, note: "rebuilds 2,000 products; Next.js cold start stays on the manual browser script" });
const warm = await time("warm-catalogue-read", () => warmCatalogue(), { requests: 0, bytes: 0 });
const navigation = await time("module-navigation", () => {
  const seen = [];
  for (let pass = 0; pass < 5; pass += 1) seen.push(...modules());
  assert.equal(seen.length, 25);
  return seen;
}, { requests: 5, repeats: 5 });
const productSearch = await time("product-search", () => {
  if (process.env.PERF_GUARD_SLOW_SEARCH === "1") {
    const wait = performance.now() + 10;
    while (performance.now() < wait) { /* injected delay for the regression proof */ }
  }
  return search(rows, "1500");
}, {
  requests: process.env.PERF_GUARD_DUP_REQUEST === "1" ? 2 : 1,
  bytes: process.env.PERF_GUARD_BIG_PAYLOAD === "1" ? 100_000 : JSON.stringify(search(rows, "1500")).length,
});
const barcodeLookup = await time("barcode-lookup", () => barcode(rows, beyond.barcode), { requests: process.env.PERF_GUARD_EXTRA_QUERY === "1" ? 2 : 1 });
const saleAdd = await time("sale-add", () => {
  if (process.env.PERF_GUARD_SLOW_SALE === "1") {
    const wait = performance.now() + 10;
    while (performance.now() < wait) { /* injected delay for the regression proof */ }
  }
  return addToSale({ lines: [] }, beyond, 1);
}, { requests: 1 });
const purchase = await time("purchase-entry", () => purchaseEntry({ lines: [] }, { sku: beyond.sku, qty: 1, price: beyond.price }), { requests: 1 });
const issue = await time("production-issue", () => productionMove([{ sku: beyond.sku, qty: 4 }], beyond.sku, 1, "issue"), { requests: 1 });
const receipt = await time("production-receipt", () => productionMove([{ sku: beyond.sku, qty: 4 }], beyond.sku, 1, "receipt"), { requests: 1 });
const customer = await time("customer-lookup", () => customerLookup(people, "Palitu"), { requests: 1 });
const images = await time("image-descriptors", () => imageDescriptors(rows), { requests: 50, bytes: imageDescriptors(rows).length * 128 });
const draft = await time("draft-reopen", () => reopenDraft({ lines: [{ sku: beyond.sku, qty: 3, price: beyond.price }] }), { requests: 1 });

const report = {
  schema: "threadflo.perf-guard.v1",
  mode: "reporting",
  gate: process.env.THREADFLO_PERF_GATE === "1" ? "armed" : "off",
  network: "in-process; ordinary and constrained profiles stay on scripts/perf/run-mobile-timings.sh",
  cpuThrottle: "none here; the manual browser script uses 4x CPU",
  memoryGrowthBytes: process.memoryUsage().heapUsed - heapBefore,
  journeys: [cold, warm, navigation, productSearch, barcodeLookup, saleAdd, purchase, issue, receipt, customer, images, draft],
  publishedBrowserComparison: {
    source: "docs/performance/v3-20261212/p50-p95-ordinary.md",
    samples: 5,
    reliableTail: false,
    purchaseColdP50: { beforeMs: 2180, afterMs: 2460, change: "+13%" },
    purchaseServerRepeatP50: { beforeMs: 2520, afterMs: 2940, change: "+16%" },
    salesAddColdP50: { beforeMs: 2130, afterMs: 2120, change: "-1%" },
    recommendation: "Do not treat the purchase increase as a confirmed regression. Five browser samples cannot support p95 or p99. Re-run scripts/perf/run-mobile-timings.sh with at least 30 visits before changing purchase code.",
  },
};

const baselinePath = new URL("./baselines/guard-baseline.json", import.meta.url);
mkdirSync(new URL("./baselines/", import.meta.url), { recursive: true });
if (process.env.PERF_GUARD_WRITE === "1") writeFileSync(baselinePath, JSON.stringify(report, null, 2));
let comparison = { baseline: "missing", regressions: [] };
try {
  const baseline = JSON.parse(readFileSync(baselinePath, "utf8"));
  comparison = {
    baseline: "present",
    regressions: compareJourneys(report.journeys, baseline.journeys),
  };
} catch { /* first run has no baseline */ }
assert.equal(productSearch.requests, 1, "product search made a duplicate request");
assert.ok(productSearch.bytes < 20_000, "product search payload grew");
assert.equal(barcodeLookup.requests, 1, "barcode lookup added a database round trip");
report.comparison = comparison;
report.blocked = false;
const out = new URL("../../docs/performance/regression-guard-report.json", import.meta.url);
writeFileSync(out, JSON.stringify(report, null, 2));
if (process.env.THREADFLO_PERF_GATE === "1" && comparison.regressions.length) {
  console.error(comparison.regressions);
  process.exit(1);
}
console.log(`PASS reporting guard wrote ${report.journeys.length} journeys, gate ${report.gate}, baseline ${comparison.baseline}`);

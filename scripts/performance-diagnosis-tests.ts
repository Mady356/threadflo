import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { instrumentRoute, perfSpan } from "../lib/server/performance";
import {
  diagnosisReport, recordClientMarks, recordJob, recordRouteTiming, recordSample, resetDiagnosis,
} from "../lib/performance/diagnosis";

async function main() {
delete process.env.THREADFLO_PERF_DIAGNOSIS;
process.env.THREADFLO_PERF = "0";
const quiet = await instrumentRoute("sales-catalogue", async () => new Response("ok"))();
assert.equal(quiet.headers.get("server-timing"), null);
assert.equal(await quiet.text(), "ok");
assert.equal(diagnosisReport().retained, 0);

process.env.THREADFLO_PERF_DIAGNOSIS = "1";
process.env.THREADFLO_PERF = "0";
resetDiagnosis();
const trace = "00000000-0000-4000-8000-0000000000aa";
const timed = await instrumentRoute("purchase-detail", async (request: Request) => {
  await perfSpan("auth", async () => {});
  await perfSpan("snapshot", async () => {});
  return new Response("bill", { headers: { "content-length": "1200" } });
})(new Request("http://127.0.0.1/api/purchase", { headers: { "x-threadflo-trace": trace } }));
assert.match(timed.headers.get("server-timing") || "", /auth;dur=/);
const traced = diagnosisReport().operations.find(row => row.operation.startsWith("purchase-detail"));
assert.ok(traced);
assert.equal(recordClientMarks({ trace, marks: { network: 40, client: 12, interactive: 180, note: "buyer name" } }), true);
assert.equal(recordClientMarks({ trace: "not-a-trace", marks: { network: 1 } }), false);
recordJob({ name: "shopify-sync", trace, waitMs: 20, runMs: 30, ok: true });
for (const waitMs of [0, 1000, 30_000, 120_000, 195_000, 5 * 60_000, 30 * 60_000]) {
  recordJob({ name: "vision-queue", trace, waitMs, runMs: 1, ok: true, outcome: waitMs === 0 ? "completed" : "completed" });
}
recordJob({ name: "vision-queue-timeout", trace, waitMs: 195_000, runMs: 0, ok: false, outcome: "timeout" });
recordSample({ trace, area: "job", phase: "job-wait", operation: "negative", ms: -1, ok: true });
const longWait = diagnosisReport().operations.find(row => row.operation === "vision-queue.wait.completed");
assert.ok(longWait && longWait.samples >= 7);
assert.ok(diagnosisReport().operations.some(row => row.operation === "vision-queue-timeout.wait.timeout"));
assert.ok(diagnosisReport().rejected.invalid >= 1);
recordSample({ trace, area: "sales", phase: "request", operation: "contains buyer@shop.test", ms: 1, ok: true });
assert.equal(diagnosisReport().operations.some(row => row.operation.includes("@")), false);

process.env.THREADFLO_PERF_DIAGNOSIS = "0";
resetDiagnosis();
const off = await instrumentRoute("sales-add", async () => new Response("added"))();
assert.equal(off.headers.get("server-timing"), null);
assert.equal(await off.text(), "added");
assert.equal(diagnosisReport().retained, 0);

process.env.THREADFLO_PERF_DIAGNOSIS = "1";
resetDiagnosis();
const products = Array.from({ length: 2000 }, (_, index) => ({ id: index, sku: `CAP-${index}`, qty: index % 7, price: 100 + (index % 5) }));
const stock = Array.from({ length: 8000 }, (_, index) => ({ sku: `CAP-${index % 2000}`, qty: 1 }));
const measure = (name: string, work: () => void) => {
  const start = performance.now();
  work();
  recordSample({ trace, area: name === "serialize" ? "item-master" : "barcode", phase: name === "serialize" ? "serialization" : "compute", operation: name, ms: performance.now() - start, ok: true });
};
for (let sample = 0; sample < 20; sample += 1) {
  measure("serialize", () => JSON.stringify(products));
  measure("barcode-scan", () => {
    let total = 0;
    for (const product of products) for (const row of stock) if (row.sku === product.sku && product.sku === "CAP-1500") total += row.qty;
    if (total !== 4) throw new Error("stock");
  });
}
const report = diagnosisReport();
const serialize = report.operations.find(row => row.operation === "serialize");
const scan = report.operations.find(row => row.operation === "barcode-scan");
assert.ok(serialize && scan && serialize.p95 !== null && scan.p95 !== null);
assert.equal(serialize.p99, null);
assert.equal(scan.samples, 20);
process.env.THREADFLO_PERF_SAMPLE = "0";
const before = diagnosisReport().retained;
recordSample({ trace: "00000000-0000-4000-8000-0000000000bb", area: "sales", phase: "request", operation: "sampled-out", ms: 1, ok: true }, 0);
assert.equal(diagnosisReport().retained, before);
delete process.env.THREADFLO_PERF_SAMPLE;
assert.ok(scan.p95 > serialize.p95, `${scan.p95} should exceed serialization ${serialize.p95}`);
const bottleneck = report.operations.filter(row => row.samples >= 20).sort((a, b) => (b.p95 ?? 0) - (a.p95 ?? 0))[0];
assert.equal(bottleneck.operation, "barcode-scan");
writeFileSync(new URL("../docs/performance/diagnosis-example.json", import.meta.url), JSON.stringify({
  schema: report.schema, finding: "A barcode lookup that scans every stock row is slower than serializing the 2,000-product catalogue.",
  samples: { serialize: serialize.samples, scan: scan.samples },
  p95: { serialize: serialize.p95, barcodeScan: scan.p95 },
  slow: report.slow,
}, null, 2));
const counted = instrumentRoute("auth-session", async (_request: Request) => new Response(null, { status: 204 }));
await counted(new Request("http://127.0.0.1/api/auth/me"));
recordRouteTiming({ route: "image-load", trace: "00000000-0000-4000-8000-0000000000cc", ok: true, status: 200, timings: [{ name: "total", ms: 2 }] });
const knownZero = diagnosisReport().operations.find(row => row.operation.startsWith("auth-session"));
const unknownQueries = diagnosisReport().operations.find(row => row.operation.startsWith("image-load"));
assert.equal(knownZero?.zeroQuerySamples, 1);
assert.equal(knownZero?.queriesKnown, 1);
assert.equal(unknownQueries?.queriesKnown, 0);
assert.equal(unknownQueries?.zeroQuerySamples, 0);

const sampleRoute = instrumentRoute("inventory-read", async (_request: Request) => {
  recordJob({ name: "inventory-job", trace: null, waitMs: 1, runMs: 2, ok: true });
  return new Response("ok");
});
const countTraces = async (rate: string, requests: number, header?: string) => {
  process.env.THREADFLO_PERF_SAMPLE = rate;
  resetDiagnosis();
  await Promise.all(Array.from({ length: requests }, () => sampleRoute(new Request("http://127.0.0.1/inventory", header ? { headers: { "x-threadflo-trace": header } } : undefined))));
  const sampled = diagnosisReport();
  const routeSamples = sampled.operations.find(row => row.operation.startsWith("inventory-read"))?.samples ?? 0;
  const jobSamples = sampled.operations.find(row => row.operation === "inventory-job.wait.completed")?.samples ?? 0;
  return { traces: sampled.traces, retained: sampled.retained, routeSamples, jobSamples };
};
const none = await countTraces("0", 100);
assert.equal(none.retained, 0);
const all = await countTraces("1", 100);
assert.equal(all.traces, 100);
assert.equal(all.routeSamples, all.jobSamples);
const half = await countTraces("0.5", 100);
assert.ok(half.traces > 15 && half.traces < 85, `50% sample kept ${half.traces} of 100 independent requests`);
assert.equal(half.routeSamples, half.jobSamples);
const ten = await countTraces("0.1", 100);
assert.ok(ten.traces < 40, `10% sample kept ${ten.traces}`);
const onePercent = await countTraces("0.01", 100);
assert.ok(onePercent.traces < 15, `1% sample kept ${onePercent.traces}`);
const malformed = await countTraces("0.5", 40, "not-a-trace");
assert.ok(malformed.traces > 5 && malformed.traces < 35, `malformed headers were grouped into ${malformed.traces} decisions`);
const shared = await countTraces("0.5", 12, "00000000-0000-4000-8000-0000000000dd");
assert.ok(shared.traces === 0 || shared.traces === 1);
assert.equal(shared.routeSamples, shared.jobSamples);
process.env.THREADFLO_PERF_SAMPLE = "1";
recordJob({ name: "vision-cancelled", trace: "00000000-0000-4000-8000-0000000000ee", waitMs: 4, runMs: 0, ok: false, outcome: "cancelled" });
assert.ok(diagnosisReport().operations.some(row => row.operation === "vision-cancelled.wait.cancelled"));

process.env.THREADFLO_PERF_DIAGNOSIS = "0";
process.env.THREADFLO_PERF = "0";
const quietRoute = instrumentRoute("startup-open", async () => new Response("ok"));
const quietStart = performance.now();
for (let i = 0; i < 200; i += 1) await quietRoute();
const quietMs = performance.now() - quietStart;
process.env.THREADFLO_PERF_DIAGNOSIS = "1";
process.env.THREADFLO_PERF_SAMPLE = "1";
resetDiagnosis();
const loudRoute = instrumentRoute("startup-open", async () => new Response("ok"));
const loudStart = performance.now();
for (let i = 0; i < 200; i += 1) await loudRoute();
const loudMs = performance.now() - loudStart;
const overheadMs = Math.round((loudMs - quietMs) * 10) / 10;
assert.ok(overheadMs < 200, `diagnosis overhead ${overheadMs}ms for 200 calls`);
console.log(`SAMPLE ${JSON.stringify({ half: half.traces, ten: ten.traces, onePercent: onePercent.traces, malformed: malformed.traces, overheadMs })}`);

console.log("PASS diagnosis stays off until asked, and the barcode scan is the slower span");
console.log(`EXAMPLE ${JSON.stringify({ serializeP95: serialize.p95, barcodeScanP95: scan.p95, samples: scan.samples })}`);
}
main();

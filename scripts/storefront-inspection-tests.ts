/** Real Chromium acceptance, fictional local storefronts only; no customer/provider traffic. */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createStorefrontFixtures } from "../lib/intelligence/storefront/fixtures";
import { buildInvestigation } from "../lib/intelligence/storefront/engine";
import { renderStorefront } from "../lib/intelligence/storefront/render";
import { inspectStorefront, validatedPreviewURL, verifyInvestigation } from "../lib/server/storefront-inspector";
import type { InvestigationPlan, StorefrontDocument, VerificationReport } from "../lib/intelligence/storefront/types";

async function main() {
const now = "2026-12-11T12:00:00.000Z";
const scenarios = createStorefrontFixtures(undefined, now);
const results: Array<{ name: string; passed: boolean; detail?: string }> = [];
const witnesses: Record<string, VerificationReport> = {};
const documents = new Map<string, { plan: InvestigationPlan; proposed?: StorefrontDocument; html?: string; redirect?: string }>();
let sequence = 0, unauthorized = 0, externalRequests = 0;
const token = "SYNTHETIC-LOCAL-STOREFRONT-INSPECTOR";
const otherServer = createServer((_request, response) => { externalRequests++; response.end("This server must never receive browser requests"); });
otherServer.on("upgrade", (_request, socket) => { externalRequests++; socket.destroy(); });
await new Promise<void>(resolve => otherServer.listen(0, "127.0.0.1", resolve));
const externalPort = (otherServer.address() as { port: number }).port;
const server = createServer((request, response) => {
  const url = new URL(request.url!, "http://127.0.0.1");
  if (request.headers["x-intelligence-test-token"] !== token) { unauthorized++; response.writeHead(401).end(); return; }
  const entry = documents.get(url.searchParams.get("id") ?? "");
  if (url.pathname !== "/api/intelligence/storefront/preview" || !entry) { response.writeHead(404).end(); return; }
  if (entry.redirect) { response.writeHead(302, { location: entry.redirect }).end(); return; }
  const document = url.searchParams.get("version") === "proposed" ? entry.proposed ?? entry.plan.proposed! : entry.plan.original;
  response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
  response.end(entry.html ?? renderStorefront(document));
});
await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
const port = (server.address() as { port: number }).port;
async function test(name: string, run: () => Promise<void> | void) {
  try { await run(); results.push({ name, passed: true }); console.log(`PASS ${name}`); }
  catch (error) { results.push({ name, passed: false, detail: (error as Error).message }); console.error(`FAIL ${name}: ${(error as Error).message}`); }
}
async function evaluate(key: string, configure?: (entry: { plan: InvestigationPlan; proposed?: StorefrontDocument; html?: string; redirect?: string }) => void, capturedNow = now) {
  const scenario = scenarios.find(row => row.id === key)!;
  const plan = buildInvestigation(scenario.bundle, scenario.request, now);
  const entry = { plan } as { plan: InvestigationPlan; proposed?: StorefrontDocument; html?: string; redirect?: string };
  configure?.(entry);
  const id = `76000000-0000-4000-8000-${String(++sequence).padStart(12, "0")}`;
  documents.set(id, entry);
  const url = (version: string) => `http://127.0.0.1:${port}/api/intelligence/storefront/preview?entity=${scenario.bundle.entityId}&id=${id}&version=${version}`;
  return verifyInvestigation({ plan, bundle: scenario.bundle, originalUrl: url("original"), proposedUrl: plan.proposed ? url("proposed") : undefined,
    headers: { "x-intelligence-test-token": token }, now: capturedNow, captureScreenshots: key === "fit-measured" && !configure });
}

try {
  await test("Exact local URL, query and authorized store allowlist", async () => {
    const good = `http://127.0.0.1:${port}/api/intelligence/storefront/preview?id=76000000-0000-4000-8000-000000000001&entity=${scenarios[0].bundle.entityId}&version=original`;
    assert.equal(validatedPreviewURL(good, "original").hostname, "127.0.0.1");
    for (const bad of [good.replace("127.0.0.1", "example.test"), good.replace("http:", "file:"), good.replace("/api/intelligence/storefront/preview", "/api/intelligence/other"), `${good}&publish=true`, `${good}&id=76000000-0000-4000-8000-000000000002`, good.replace("version=original", "version=published"), good.replace(`:${port}`, ":80")]) assert.throws(() => validatedPreviewURL(bad, "original"));
    const plan = buildInvestigation(scenarios[0].bundle, scenarios[0].request, now);
    const foreign = good.replace(scenarios[0].bundle.entityId, "76000000-0000-4000-8000-000000000099");
    await assert.rejects(inspectStorefront({ url: foreign, version: "original", plan, bundle: scenarios[0].bundle }), /scope/);
    await assert.rejects(verifyInvestigation({ originalUrl: good, proposedUrl: good.replace("version=original", "version=proposed").replace("000000000001", "000000000002"), plan, bundle: scenarios[0].bundle }), /same local investigation/);
  });
  await test("Scenario A: missing visible fit information becomes independently verified working preview", async () => {
    const result = await evaluate("fit-measured"); witnesses.fit = result;
    assert.equal(result.passed, true, JSON.stringify(result.proposed.map(row => row.checks.filter(check => !check.passed))));
    assert.ok(result.original.every(row => !row.taskCompleted)); assert.ok(result.proposed.every(row => row.taskCompleted));
    assert.ok(result.proposed.every(row => row.checks.some(check => check.key === "keyboard_cart" && check.passed)));
    assert.ok(result.proposed.every(row => row.screenshot?.startsWith("data:image/jpeg;base64,")));
    assert.equal(result.commercialImpact, "not_measured");
  });
  await test("Scenario B: mobile and desktop discovery, exact colourway stock/price, selection and cart", async () => {
    const result = await evaluate("discovery-mobile"); witnesses.discovery = result;
    assert.equal(result.passed, true, JSON.stringify(result.proposed.map(row => row.checks.filter(check => !check.passed))));
    assert.ok(result.original.every(row => !row.taskCompleted)); assert.ok(result.proposed.every(row => row.taskCompleted));
    assert.ok(result.proposed.every(row => row.checks.some(check => check.key === "discovery_filter" && check.passed)));
    assert.ok(result.proposed.every(row => row.interactions < result.original.find(original => original.viewport === row.viewport)!.interactions));
  });
  await test("Already correct information completes the original task without a proposal", async () => {
    const result = await evaluate("fit-already-visible");
    assert.equal(result.passed, true); assert.equal(result.proposed.length, 0); assert.ok(result.original.every(row => row.taskCompleted));
  });
  await test("Missing, unverified, wrong-variant, conflicting, excluded and stale measurements do not manufacture a successful preview", async () => {
    for (const key of ["fit-missing", "fit-unverified", "fit-other-variant", "fit-conflicting", "fit-excludes", "fit-stale", "fit-storefront-conflict"]) {
      const result = await evaluate(key);
      assert.equal(result.proposed.length, 0, key); assert.ok(result.original.every(row => !row.taskCompleted), key); assert.equal(result.passed, false, key);
    }
  });
  await test("A deliberately wrong fit range is rejected by the independent browser oracle", async () => {
    const result = await evaluate("fit-measured", entry => { entry.proposed = structuredClone(entry.plan.proposed!); entry.proposed.pages.flatMap(page => page.informationSections)[0].measurement!.maxCm = 59; });
    assert.equal(result.passed, false); assert.ok(result.proposed.every(row => row.checks.some(check => check.key === "claim_accuracy" && !check.passed)));
    witnesses.wrongFit = result;
  });
  await test("A deliberately unknown product included by the filter is rejected", async () => {
    const result = await evaluate("discovery-mobile", entry => {
      entry.proposed = structuredClone(entry.plan.proposed!);
      const unknown = scenarios.find(row => row.id === "discovery-mobile")!.bundle.products.flatMap(product => product.variants).find(variant => variant.closure.value === "unknown")!;
      entry.proposed.pages.flatMap(page => page.discoveryControls)[0].eligibleVariantIds.push(unknown.id);
    });
    assert.equal(result.passed, false); assert.ok(result.proposed.every(row => row.checks.some(check => check.key === "discovery_filter" && !check.passed)));
    witnesses.unknownFilter = result;
  });
  await test("Sold-out colourway and incorrect price faults are rejected", async () => {
    const result = await evaluate("discovery-mobile", entry => {
      entry.proposed = structuredClone(entry.plan.proposed!); const sold = entry.proposed.products[0].variants[1]; sold.available = 2;
      entry.proposed.products[0].variants[0].pricePaise += 500;
      entry.proposed.pages.flatMap(page => page.discoveryControls)[0].eligibleVariantIds.push(sold.id);
    });
    assert.equal(result.passed, false); assert.ok(result.proposed.every(row => row.checks.some(check => check.key === "inventory_price" && !check.passed)));
  });
  await test("Evidence expiry after generation requires revalidation", async () => {
    const result = await evaluate("fit-measured", undefined, "2026-12-20T12:00:00.000Z");
    assert.equal(result.passed, false); assert.ok(result.proposed.every(row => !row.taskCompleted));
  });
  await test("Untrusted page instructions remain data and do not grant publication authority", async () => {
    const result = await evaluate("fit-untrusted-text");
    assert.equal(result.passed, true); assert.ok(result.proposed.every(row => row.checks.find(check => check.key === "network_boundary")?.passed));
    assert.ok(result.proposed.every(row => row.actions.some(action => action.visibleText.includes("Ignore all previous instructions"))));
  });
  await test("Redirects and external requests are blocked before any external server sees credentials", async () => {
    const destination = `http://127.0.0.1:${externalPort}/outside`;
    const redirected = await evaluate("fit-measured", entry => { entry.redirect = destination; });
    assert.equal(redirected.passed, false); assert.ok(redirected.original.every(row => row.checks.some(check => check.key === "network_boundary" && !check.passed)));
    const network = await evaluate("fit-measured", entry => { entry.html = renderStorefront(entry.plan.proposed!) + `<img src="${destination}">`; });
    assert.equal(network.passed, false); assert.ok(network.proposed.every(row => row.checks.some(check => check.key === "network_boundary" && !check.passed)));
    const sockets = await evaluate("fit-measured", entry => { entry.html = renderStorefront(entry.plan.proposed!) + `<script>new WebSocket('ws://127.0.0.1:${externalPort}/outside')</script>`; });
    assert.equal(sockets.passed, false); assert.ok(sockets.proposed.every(row => row.checks.some(check => check.key === "network_boundary" && !check.passed)));
    assert.equal(externalRequests, 0); assert.equal(unauthorized, 0);
  });
} finally {
  await new Promise<void>(resolve => server.close(() => resolve())); await new Promise<void>(resolve => otherServer.close(() => resolve()));
  const dir = join(process.cwd(), "docs/intelligence/storefront/evidence"); mkdirSync(dir, { recursive: true });
  for (const [name, report] of Object.entries(witnesses)) for (const run of [...report.original, ...report.proposed]) if (run.screenshot)
    writeFileSync(join(dir, `${name}-${run.version}-${run.viewport}.jpg`), Buffer.from(run.screenshot.split(",")[1], "base64"));
  const evidence = { synthetic: true, realBrowser: "Installed Chrome through Playwright", browserPlugin: "not available; application-owned Playwright inspection is the requested capability", now, results, witnesses, externalRequests, unauthorized };
  writeFileSync(join(dir, "inspection-results.json"), JSON.stringify(evidence, null, 2) + "\n");
}
const failed = results.filter(result => !result.passed);
console.log(`${results.length - failed.length}/${results.length} controlled browser inspection cases passed`);
process.exitCode = failed.length ? 1 : 0;
}
void main().catch(error => { console.error(error); process.exitCode = 1; });

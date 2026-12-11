/**
 * Does a replayed Shopify order count the same sale twice? SYNTHETIC fixtures only, no credentials.
 * Collects the existing provider-normalizer scenario once, takes Shopify sales by variant as the baseline,
 * then replays Shopify orders in every way the pipeline allows and requires the same units and amounts.
 *   node --import tsx scripts/provider-normalizers/shopify-replay-tests.mts
 * When lib/intelligence/product-stock/connected.ts exists (the intelligence stack), the same replays are
 * also checked through the Product & Stock agent's connected sales.
 */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { shopify } from "../../lib/research/adapters/shopify";
import { ConnectSimulator } from "../../lib/provider-normalizers/fixtures/connect-sim";
import * as S from "../../lib/provider-normalizers/fixtures/scenario";
import { MemoryDestination, ProjectionWorker, emptyDestination } from "../../lib/provider-normalizers/projection-worker";
import { salesByVariant } from "../../lib/provider-normalizers/reports";

const window = { from: "2026-11-01T00:00:00Z", to: "2026-12-01T00:00:00Z", days: 30 };
const asOf = "2026-11-30T00:00:00Z";
let tick = Date.parse("2026-11-26T00:00:00Z");
const clock = () => new Date((tick += 1000)).toISOString().replace(".000Z", "Z");
const sim = new ConnectSimulator(S.TENANT, S.BUSINESS, clock);
const stage: S.ScenarioStage = { o2Version: 2, stockContradiction: false };
const credentials = { access_token: "shpat_synthetic", refresh_token: "synthetic", refresh_expires_at: "2099-01-01T00:00:00Z" };
async function collect(datasets = ["orders", "products", "inventory"], shops = [S.SHOP_A]) {
  for (const shop of shops) for (const dataset of datasets)
    await sim.collect({ adapter: shopify, transport: S.shopifyTransport(stage), account: shop.id, host: shop.host, credentials, dataset, pageSize: 4 });
}
const destination = new MemoryDestination(emptyDestination(S.BUSINESS, "synthetic_isolated"));
let worker = new ProjectionWorker(sim, destination, { now: clock });

type Snapshot = Record<string, { orders: number; ordered: string; current: string; gross: string | null }>;
function snapshot(): Snapshot {
  const report = salesByVariant(destination.state, window, asOf, { providerAccountId: S.SHOP_A.id });
  return Object.fromEntries(report.rows.map(r => [r.variantRef ?? "unattributed",
    { orders: r.orders, ordered: r.unitsOrdered, current: r.unitsCurrent, gross: r.grossLineAmount?.minor.toString() ?? null }]));
}

// Optional: the intelligence stack's connected Product & Stock sales, on branches that carry it.
const connectedPath = new URL("../../lib/intelligence/product-stock/connected.ts", import.meta.url);
const connected = existsSync(connectedPath) ? await import(connectedPath.href) : null;
function agentSales() {
  if (!connected) return null;
  const out: Record<string, number | null> = {};
  for (const variant of [S.VARIANT.V1, S.VARIANT.V2, S.VARIANT.V3]) {
    const product = connected.connectedProduct(destination.state,
      { account: S.SHOP_A.id, variant, location: "gid://shopify/Location/1", accountSales: true }, window.from, window.to, asOf);
    out[variant] = product ? product.sales.reduce((n: number, s: { quantity: number }) => n + s.quantity, 0) : null;
  }
  return out;
}

const passed: string[] = [];
async function check(label: string, work: () => unknown | Promise<unknown>) { await work(); passed.push(label); console.log("PASS " + label); }

await collect();
await worker.drain(100);
const baseline = snapshot();
const baselineAgent = agentSales();
const versions = () => Object.values(destination.state.subjects).reduce((n, s) => n + s.projection.versions.length, 0);
const baselineVersions = versions();
console.log("baseline", JSON.stringify(baseline));
if (baselineAgent) console.log("agent baseline", JSON.stringify(baselineAgent));
assert.equal(baseline[S.VARIANT.V1].current, "3", "fixture golden: V1 sold 3 current units on shop A");

const same = async () => {
  assert.deepEqual(snapshot(), baseline);
  if (connected) assert.deepEqual(agentSales(), baselineAgent);
};
await check("the same unchanged Shopify orders collected twice more add no units", async () => {
  await collect(["orders"]); await collect(["orders"]);
  await worker.drain(100);
  await same();
  assert.equal(versions(), baselineVersions);
});
await check("Connect re-delivering every already-applied Shopify order observation adds no units", async () => {
  assert.ok(sim.redeliver(e => e.provider === "shopify.research") > 0);
  await worker.drain(100);
  await same();
});
await check("a worker restart that lost its acknowledgements replays to the same units", async () => {
  await collect(["orders"]);
  for (const { envelope } of sim.outbox.slice(-5)) sim.dropAckOnce.add(envelope.deliveryId);
  worker = new ProjectionWorker(sim, destination, { now: clock });
  await worker.drain(100);
  await worker.drain(100);
  await same();
});
await check("an older edit of an order arriving after the newer one does not add or restore units", async () => {
  stage.o2Version = 1;
  await collect(["orders"]);
  await worker.drain(100);
  stage.o2Version = 2;
  await same();
});
await check("the same native order id in a second shop stays a separate shop, not a duplicate of shop A", async () => {
  await collect(["orders"], [S.SHOP_B]);
  await worker.drain(100);
  await same();
});

console.log(`\n${passed.length} replay checks passed${connected ? " (with the Product & Stock agent's connected sales)" : ""}. Synthetic evidence only.`);

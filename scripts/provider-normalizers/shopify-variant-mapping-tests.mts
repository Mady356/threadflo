/**
 * Shopify variants to Threadflo variants, through the real shopify.research adapter, Connect simulator, normalizer and
 * projection worker. SYNTHETIC fixtures only (lib/provider-normalizers/fixtures/apparel-variants.ts), no credentials,
 * no network.
 *   node --import tsx scripts/provider-normalizers/shopify-variant-mapping-tests.mts [evidence.json]
 */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { shopify } from "../../lib/research/adapters/shopify";
import type { AuthorityPolicy } from "../../lib/canonical/authority";
import { ConnectSimulator } from "../../lib/provider-normalizers/fixtures/connect-sim";
import * as A from "../../lib/provider-normalizers/fixtures/apparel-variants";
import { MemoryDestination, ProjectionWorker, emptyDestination } from "../../lib/provider-normalizers/projection-worker";
import { mapShopifyVariants, shopifySalesByThreadfloVariant, stockView, type MappingDecision } from "../../lib/provider-normalizers/variant-mapping";

const window = { from: "2026-12-01T00:00:00Z", to: "2026-12-08T00:00:00Z", days: 7 };
const asOf = "2026-12-07T00:00:00Z";
let tick = Date.parse("2026-12-06T12:00:00Z");
const clock = () => new Date((tick += 1000)).toISOString().replace(".000Z", "Z");
const sim = new ConnectSimulator(A.TENANT, A.BUSINESS, clock);
const stage: A.ApparelStage = { o1Version: 1, stockContradiction: false };
const credentials = { access_token: "shpat_synthetic", refresh_token: "synthetic", refresh_expires_at: "2099-01-01T00:00:00Z" };
const collect = async (datasets = ["orders", "products", "inventory"]) => {
  for (const dataset of datasets) await sim.collect({ adapter: shopify, transport: A.apparelTransport(stage), account: A.SHOP.id, host: A.SHOP.host, credentials, dataset, pageSize: 3 });
};
const destination = new MemoryDestination(emptyDestination(A.BUSINESS, "synthetic_isolated"));
let worker = new ProjectionWorker(sim, destination, { now: clock });
const evidence: Record<string, unknown> = {};
const passed: string[] = [];
async function check(label: string, work: () => unknown | Promise<unknown>) {
  const detail = await work();
  if (detail !== undefined) evidence[label] = detail;
  passed.push(label); console.log("PASS " + label);
}

await collect();
await worker.drain(200);

const confirmAll = (mappings: ReturnType<typeof mapShopifyVariants>): MappingDecision[] => mappings.filter(m => m.status === "proposed")
  .map(m => ({ shopifyVariant: m.shopifyVariant, account: m.account, threadfloVariant: m.threadfloVariant, decision: "confirmed", actorId: "owner", at: "2026-12-06T13:00:00Z" }));
let decisions: MappingDecision[] = [];
let mappings = mapShopifyVariants(destination.state, A.THREADFLO_CATALOGUE, decisions);
const status = () => Object.fromEntries(mappings.map(m => [m.shopifyVariant, [m.status, m.threadfloVariant, m.reasons[0]]]));

await check("each Shopify variant gets one proposal, or is held as ambiguous or unmatched with its reason", () => {
  assert.deepEqual(status(), {
    [A.VARIANT.TRAIL_OLIVE]: ["proposed", A.TF.TRAIL_OLIVE, "options_and_sku_agree"],
    [A.VARIANT.TRAIL_RUST]: ["proposed", A.TF.TRAIL_RUST, "options_and_sku_agree"],             // "Colour: rust " still matches Rust
    [A.VARIANT.TRAIL_SAND]: ["unmatched", null, "sku_names_an_archived_variant"],               // archived in Threadflo
    [A.VARIANT.RIDGE_OLIVE_M]: ["proposed", A.TF.RIDGE_OLIVE_M, "design_and_options_match"],     // colour x size, no Threadflo SKU
    [A.VARIANT.RIDGE_OLIVE_L]: ["proposed", A.TF.RIDGE_OLIVE_L, "design_and_options_match"],
    [A.VARIANT.BEANIE]: ["proposed", A.TF.BEANIE_DEFAULT, "options_and_sku_agree"],             // one colourway, no colour option
    [A.VARIANT.TEE_TEAL]: ["ambiguous", null, "more_than_one_threadflo_variant"],               // two Threadflo "Teal" records
    [A.VARIANT.SOCKS]: ["unmatched", null, "no_threadflo_design_named_like_this_product"],      // Shopify-only product
  });
  return mappings;
});

await check("nothing is attributed to a Threadflo variant until the owner confirms the mapping", () => {
  const sales = shopifySalesByThreadfloVariant(destination.state, mappings, A.THREADFLO_CATALOGUE, window, asOf, A.SHOP.id);
  assert.deepEqual(sales.byVariant, {});
  assert.equal(sales.unattributed.length, 6);
});

decisions = confirmAll(mappings);
mappings = mapShopifyVariants(destination.state, A.THREADFLO_CATALOGUE, decisions);
const expectedSales = {
  [A.TF.TRAIL_OLIVE]: { ordered: 2, current: 2 }, [A.TF.TRAIL_RUST]: { ordered: 1, current: 1 },
  [A.TF.RIDGE_OLIVE_M]: { ordered: 1, current: 1 }, [A.TF.RIDGE_OLIVE_L]: { ordered: 2, current: 2 }, [A.TF.BEANIE_DEFAULT]: { ordered: 1, current: 1 },
};
const sales = () => shopifySalesByThreadfloVariant(destination.state, mappings, A.THREADFLO_CATALOGUE, window, asOf, A.SHOP.id);

await check("after confirmation, Shopify units land on the right Threadflo variant and sum per design", () => {
  const s = sales();
  assert.deepEqual(s.byVariant, expectedSales);
  assert.deepEqual(s.byDesign, { [A.TF.TRAIL]: { ordered: 3, current: 3 }, [A.TF.RIDGE]: { ordered: 3, current: 3 }, [A.TF.BEANIE]: { ordered: 1, current: 1 } });
  assert.deepEqual(s.unattributed.map(u => [u.shopifyVariant, u.reason]), [[A.VARIANT.SOCKS, "unmatched"]]);
  return s;
});

await check("a renamed Threadflo colourway keeps its confirmed Shopify variant (the mapping holds the id, not the name)", () => {
  const renamed = A.THREADFLO_CATALOGUE.map(t => t.id === A.TF.TRAIL_OLIVE ? { ...t, colour: "Olive Green" } : t);
  const again = mapShopifyVariants(destination.state, renamed, decisions);
  assert.equal(again.find(m => m.shopifyVariant === A.VARIANT.TRAIL_OLIVE)!.threadfloVariant, A.TF.TRAIL_OLIVE);
  assert.equal(again.find(m => m.shopifyVariant === A.VARIANT.TRAIL_OLIVE)!.status, "confirmed");
});

await check("archiving a confirmed colourway stops attribution until the owner decides again; a rejection is final", () => {
  const archived = A.THREADFLO_CATALOGUE.map(t => t.id === A.TF.RIDGE_OLIVE_L ? { ...t, archived: true } : t);
  const again = mapShopifyVariants(destination.state, archived, [...decisions,
    { shopifyVariant: A.VARIANT.TRAIL_RUST, account: A.SHOP.id, threadfloVariant: null, decision: "rejected", actorId: "owner", at: "2026-12-06T14:00:00Z" }]);
  assert.deepEqual([again.find(m => m.shopifyVariant === A.VARIANT.RIDGE_OLIVE_L)!.status, again.find(m => m.shopifyVariant === A.VARIANT.RIDGE_OLIVE_L)!.reasons[0]], ["unmatched", "confirmed_variant_archived"]);
  assert.equal(again.find(m => m.shopifyVariant === A.VARIANT.TRAIL_RUST)!.status, "rejected");
});

await check("an owner can resolve the ambiguous Teal by choosing one record; the other is never guessed", () => {
  const again = mapShopifyVariants(destination.state, A.THREADFLO_CATALOGUE, [...decisions,
    { shopifyVariant: A.VARIANT.TEE_TEAL, account: A.SHOP.id, threadfloVariant: A.TF.TEE_TEAL_B, decision: "confirmed", actorId: "owner", at: "2026-12-06T14:00:00Z" }]);
  assert.equal(again.find(m => m.shopifyVariant === A.VARIANT.TEE_TEAL)!.threadfloVariant, A.TF.TEE_TEAL_B);
});

// ------------------------------------------------------------------ duplicate events and returns
const versions = () => Object.values(destination.state.subjects).reduce((n, s) => n + s.projection.versions.length, 0);
const baselineVersions = versions();
await check("the same orders collected twice more and re-delivered by Connect add no units", async () => {
  await collect(["orders"]); await collect(["orders"]);
  assert.ok(sim.redeliver(e => e.provider === "shopify.research") > 0);
  await worker.drain(200);
  assert.deepEqual(sales().byVariant, expectedSales);
  assert.equal(versions(), baselineVersions);
});
await check("a worker restart that lost its acknowledgements replays to the same units", async () => {
  await collect(["orders"]);
  for (const { envelope } of sim.outbox.slice(-3)) sim.dropAckOnce.add(envelope.deliveryId);
  worker = new ProjectionWorker(sim, destination, { now: clock });
  await worker.drain(200); await worker.drain(200);
  assert.deepEqual(sales().byVariant, expectedSales);
});
await check("a Shopify return of one Olive lowers Olive's current units only; the design total follows", async () => {
  stage.o1Version = 2;
  await collect(["orders"]);
  await worker.drain(200);
  const s = sales();
  assert.deepEqual(s.byVariant[A.TF.TRAIL_OLIVE], { ordered: 2, current: 1 });
  assert.deepEqual(s.byVariant[A.TF.TRAIL_RUST], { ordered: 1, current: 1 });
  assert.deepEqual(s.byDesign[A.TF.TRAIL], { ordered: 3, current: 2 });
  return s;
});
await check("the older version of that order arriving late does not restore the returned unit", async () => {
  stage.o1Version = 1;
  await collect(["orders"]);
  await worker.drain(200);
  stage.o1Version = 2;
  assert.deepEqual(sales().byVariant[A.TF.TRAIL_OLIVE], { ordered: 2, current: 1 });
});

// ------------------------------------------------------------------ stock and who is believed
const locations = { [A.LOCATION.ONLINE]: A.TF.ONLINE_GODOWN, [A.LOCATION.SHOP_FLOOR]: A.TF.SHOP_FLOOR };
const threadfloOnHand = {
  [A.TF.TRAIL_OLIVE]: { [A.TF.SHOP_FLOOR]: 4, [A.TF.ONLINE_GODOWN]: 7 }, [A.TF.TRAIL_RUST]: { [A.TF.ONLINE_GODOWN]: 3 },
  [A.TF.RIDGE_OLIVE_M]: { [A.TF.ONLINE_GODOWN]: 2 }, [A.TF.RIDGE_OLIVE_L]: { [A.TF.ONLINE_GODOWN]: 1 }, [A.TF.BEANIE_DEFAULT]: { [A.TF.ONLINE_GODOWN]: 10 },
};
const policy = (id: string, target: AuthorityPolicy["target"], extra: Partial<AuthorityPolicy> = {}): AuthorityPolicy => ({
  id, businessId: A.BUSINESS, authorityKind: "inventory", role: "primary", target, capability: null, entityKind: null, field: null, operation: null,
  locationId: null, productRef: null, channel: null, quantityKind: null, effectiveFrom: "2026-01-01T00:00:00Z", effectiveTo: null, revokedAt: null,
  permitsConsequentialWrite: false, maxAgeMs: null, ...extra,
});
const SHOPIFY = { type: "provider_account" as const, provider: "shopify", providerAccountId: A.SHOP.id };
const healthy = [{ provider: "shopify", providerAccountId: A.SHOP.id, status: "active" as const, observedAt: "2026-12-06T10:00:00Z", valuePresent: true }];
const view = (policies: AuthorityPolicy[], health = healthy, state: typeof destination.state | null = destination.state) =>
  stockView({ state, businessId: A.BUSINESS, mappings, threadfloOnHand, locations, policies, health, at: asOf });
const line = (lines: ReturnType<typeof view>, variant: string, location: string) => lines.find(l => l.threadfloVariant === variant && l.location === location)!;

await check("Threadflo on its own: every quantity is Threadflo's ledger", () => {
  const lines = view([], [], null);
  assert(lines.every(l => l.source === "threadflo" && l.status === "threadflo_only" && l.shopify === null));
  assert.equal(line(lines, A.TF.TRAIL_OLIVE, A.TF.ONLINE_GODOWN).shown, 7);
});
await check("Threadflo owns stock, Shopify connected for sales: Threadflo is shown and Shopify's difference is listed for review", () => {
  const lines = view([policy("tf", { type: "threadflo" })]);
  const olive = line(lines, A.TF.TRAIL_OLIVE, A.TF.ONLINE_GODOWN);
  assert.deepEqual([olive.shown, olive.source, olive.shopify, olive.difference], [7, "threadflo", 6, -1]);
  return lines;
});
await check("Shopify owns stock: Shopify's available quantity is shown, Threadflo's is kept beside it", () => {
  const olive = line(view([policy("shop", SHOPIFY)]), A.TF.TRAIL_OLIVE, A.TF.ONLINE_GODOWN);
  assert.deepEqual([olive.shown, olive.source, olive.threadflo], [6, "shopify", 7]);
});
await check("mixed: Shopify owns the online godown, Threadflo owns the shop floor", () => {
  const lines = view([policy("tf", { type: "threadflo" }), policy("shop-online", SHOPIFY, { locationId: A.TF.ONLINE_GODOWN })]);
  assert.deepEqual([line(lines, A.TF.TRAIL_OLIVE, A.TF.ONLINE_GODOWN).source, line(lines, A.TF.TRAIL_OLIVE, A.TF.SHOP_FLOOR).source], ["shopify", "threadflo"]);
  return lines;
});
await check("Shopify owns stock but is disconnected: the owner's approved fallback (Threadflo) is used, otherwise nothing is shown", () => {
  const down = [{ ...healthy[0], status: "disconnected" as const }];
  const withFallback = line(view([policy("shop", SHOPIFY), policy("fallback", { type: "threadflo" }, { role: "approved_fallback" })], down), A.TF.TRAIL_RUST, A.TF.ONLINE_GODOWN);
  assert.deepEqual([withFallback.status, withFallback.source, withFallback.shown], ["approved_fallback", "threadflo", 3]);
  const without = line(view([policy("shop", SHOPIFY)], down), A.TF.TRAIL_RUST, A.TF.ONLINE_GODOWN);
  assert.deepEqual([without.status, without.shown], ["disconnected", null]);
});
await check("two equally specific owners disagree: ambiguous, no quantity is chosen", () => {
  const l = line(view([policy("tf", { type: "threadflo" }), policy("shop", SHOPIFY)]), A.TF.BEANIE_DEFAULT, A.TF.ONLINE_GODOWN);
  assert.deepEqual([l.status, l.shown], ["ambiguous", null]);
});
await check("Shopify reports two different quantities for the same moment: Shopify's value is not used", async () => {
  stage.stockContradiction = true;
  await collect(["inventory"]);
  await worker.drain(200);
  stage.stockContradiction = false;
  const owned = line(view([policy("shop", SHOPIFY)]), A.TF.TRAIL_OLIVE, A.TF.ONLINE_GODOWN);
  assert.deepEqual([owned.status, owned.shown, owned.shopify], ["conflicting_source", null, null]);
  const ours = line(view([policy("tf", { type: "threadflo" })]), A.TF.TRAIL_OLIVE, A.TF.ONLINE_GODOWN);
  assert.deepEqual([ours.status, ours.shown], ["conflicting_source", 7]);
  const other = line(view([policy("shop", SHOPIFY)]), A.TF.TRAIL_RUST, A.TF.ONLINE_GODOWN);
  assert.deepEqual([other.status, other.shown], ["resolved", 3], "other variants are unaffected");
});

const out = process.argv[2];
if (out) writeFileSync(out, JSON.stringify({ ranAt: new Date().toISOString(), synthetic: true, passed, evidence }, (_k, v) => typeof v === "bigint" ? v.toString() : v, 2) + "\n");
console.log(`\n${passed.length} Shopify variant mapping checks passed. Synthetic evidence only.`);

/**
 * Synthetic Shopify only. The adapter, projection and phone review run here.
 * Observation rows are handed to the same arguments record_channel_variant_observations accepts.
 * No live shop and no hosted database.
 */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { shopify } from "../../lib/research/adapters/shopify";
import { ConnectSimulator } from "../../lib/provider-normalizers/fixtures/connect-sim";
import * as A from "../../lib/provider-normalizers/fixtures/apparel-variants";
import { MemoryDestination, ProjectionWorker, emptyDestination } from "../../lib/provider-normalizers/projection-worker";
import { buildReview, type Observation } from "../../lib/integrations/shopify/variant-review";
import { chunkObservationWrite, observationWrite, publishProjectedObservations, type ObservationWrite } from "../../lib/integrations/shopify/sync-observations";
import { parseDecision } from "../../lib/server/shopify-variant-confirmation";

process.env.THREADFLO_SHOPIFY_OBSERVATIONS = "1";
const at = "2026-12-06T12:00:00.000Z";
const credentials = { access_token: "shpat_synthetic", refresh_token: "synthetic", refresh_expires_at: "2099-01-01T00:00:00Z" };
const sim = new ConnectSimulator(A.TENANT, A.BUSINESS, () => at);
const destination = new MemoryDestination(emptyDestination(A.BUSINESS, "synthetic_isolated"));
const worker = new ProjectionWorker(sim, destination, { now: () => at });
for (const dataset of ["products", "inventory"]) {
  await sim.collect({ adapter: shopify, transport: A.apparelTransport({ o1Version: 1, stockContradiction: false }), account: A.SHOP.id, host: A.SHOP.host, credentials, dataset, pageSize: 3 });
}
await worker.drain(200);

const applied = new Map();
const stored: ObservationWrite[] = [];
const page = await publishProjectedObservations({
  businessId: A.BUSINESS, account: A.SHOP.id, shop: A.SHOP.id, observedAt: at, eventId: "sync-event-001",
  state: destination.state, cursor: { complete: false, interrupted: false, partialFailure: false, nextCursor: "cursor-2", expired: false },
  applied, record: async write => { stored.push(write); return { inserted: write.variants.length }; },
});
assert.ok(!("skipped" in page));
assert.equal(page.complete, false);
assert.ok(page.count >= 1);
assert.equal(stored[0].cursor.complete, false);
const replay = await publishProjectedObservations({
  businessId: A.BUSINESS, account: A.SHOP.id, shop: A.SHOP.id, observedAt: at, eventId: "sync-event-001",
  state: destination.state, cursor: { complete: true, interrupted: false, partialFailure: false, nextCursor: null, expired: false },
  applied, record: async write => { stored.push(write); return write; },
});
assert.equal(stored.length, 1);
assert.equal(replay, page);

const finished = await publishProjectedObservations({
  businessId: A.BUSINESS, account: A.SHOP.id, shop: A.SHOP.id, observedAt: at, eventId: "sync-event-002",
  state: destination.state, cursor: { complete: true, interrupted: true, partialFailure: false, nextCursor: null, expired: false },
  applied, record: async write => write,
});
assert.ok(!("skipped" in finished));
assert.equal(finished.complete, false);
const expired = await publishProjectedObservations({
  businessId: A.BUSINESS, account: A.SHOP.id, shop: A.SHOP.id, observedAt: at, eventId: "sync-event-003",
  state: destination.state, cursor: { complete: true, interrupted: false, partialFailure: false, nextCursor: null, expired: true },
  applied, record: async write => write,
});
assert.deepEqual(expired, { skipped: "expired_connection" });
const otherShop = await publishProjectedObservations({
  businessId: A.BUSINESS, account: "gid://shopify/Shop/9302", shop: "gid://shopify/Shop/9302", observedAt: at, eventId: "sync-event-004",
  state: destination.state, cursor: { complete: true, interrupted: false, partialFailure: false, nextCursor: null, expired: false },
  applied, record: async write => write,
});
assert.ok(!("skipped" in otherShop));
assert.equal(otherShop.count, 0);

function variant(index: number, patch: Partial<ObservationWrite["variants"][number]> = {}): ObservationWrite["variants"][number] {
  return { id: `gid://shopify/ProductVariant/${index}`, productId: "gid://shopify/Product/1", inventoryItemId: `gid://shopify/InventoryItem/${index}`, productTitle: "Trail Cap", options: { color: index % 2 ? "Navy" : "Olive", size: "M" }, sku: index % 17 === 0 ? null : `SKU-${index % 50}`, ...patch };
}
const many = Array.from({ length: 10_000 }, (_, index) => variant(index));
assert.equal(many.filter(row => row.sku === null).length > 0, true);
assert.ok(many.filter(row => row.sku === "SKU-1").length > 1);
const chunks = chunkObservationWrite({
  businessId: A.BUSINESS, account: A.SHOP.id, shop: A.SHOP.id, observedAt: at, eventId: "bulk-10k", locationId: null,
  cursor: { complete: true, interrupted: false, partialFailure: false, nextCursor: null, expired: false }, variants: many,
}, 500);
assert.equal(chunks.length, 20);
assert.equal(chunks.slice(0, -1).every(chunk => chunk.cursor.complete === false), true);
assert.equal(chunks.at(-1)?.cursor.complete, true);
assert.equal(chunks.reduce((sum, chunk) => sum + chunk.variants.length, 0), 10_000);
const renamed = variant(4, { productTitle: "Trail Cap Renamed" });
const recolored = variant(4, { options: { color: "Black", size: "L" } });
assert.notEqual(renamed.productTitle, variant(4).productTitle);
assert.notEqual(recolored.options.color, variant(4).options.color);
const restored = chunks.flatMap(chunk => chunk.variants).find(row => row.id === variant(4).id);
assert.ok(restored);
const scaleCursor = { complete: true, interrupted: false, partialFailure: false, nextCursor: null, expired: false };
const scale = { businessId: A.BUSINESS, account: A.SHOP.id, shop: A.SHOP.id, observedAt: at, eventId: "scale", locationId: null, cursor: scaleCursor };
assert.equal(chunkObservationWrite({ ...scale, variants: many.slice(0, 100) }, 500)[0].cursor.complete, true);
const thousand = chunkObservationWrite({ ...scale, variants: many.slice(0, 1000) }, 500);
assert.equal(thousand[0].cursor.complete, false);
assert.equal(thousand.at(-1)?.cursor.complete, true);
const decision = { variant: variant(4).id, action: "confirm" as const, product: "00000000-0000-4000-8000-0000000000ab", fingerprint: "ab".repeat(16), revision: 1 };
assert.throws(() => parseDecision({ operationId: "00000000-0000-4000-8000-000000000099", account: A.SHOP.id, items: [] }));
assert.throws(() => parseDecision({ operationId: "00000000-0000-4000-8000-000000000099", account: A.SHOP.id, items: [decision, decision] }));
const firstDecision = parseDecision({ operationId: "00000000-0000-4000-8000-0000000000a1", account: A.SHOP.id, items: [decision] });
const secondDecision = parseDecision({ operationId: "00000000-0000-4000-8000-0000000000a2", account: A.SHOP.id, items: [decision] });
assert.notEqual(firstDecision.operationId, secondDecision.operationId);
assert.equal(stored.every(write => !("items" in write)), true);
const partial = await publishProjectedObservations({
  businessId: A.BUSINESS, account: A.SHOP.id, shop: A.SHOP.id, observedAt: at, eventId: "sync-event-partial", locationId: "00000000-0000-4000-8000-0000000000b1",
  state: destination.state, cursor: { complete: true, interrupted: false, partialFailure: true, nextCursor: null, expired: false },
  applied, record: async write => write,
});
const otherLocation = await publishProjectedObservations({
  businessId: A.BUSINESS, account: A.SHOP.id, shop: A.SHOP.id, observedAt: at, eventId: "sync-event-location-b", locationId: "00000000-0000-4000-8000-0000000000b2",
  state: destination.state, cursor: { complete: false, interrupted: false, partialFailure: false, nextCursor: "cursor-2", expired: false },
  applied, record: async write => write,
});
assert.ok(!("skipped" in partial) && !("skipped" in otherLocation));
assert.equal(partial.complete, false);
assert.equal(otherLocation.complete, false);
process.env.THREADFLO_SHOPIFY_OBSERVATIONS = "0";
assert.deepEqual(observationWrite({ businessId: A.BUSINESS, account: A.SHOP.id, shop: A.SHOP.id, observedAt: at, eventId: "sync-event-009", state: destination.state, cursor: { complete: true, interrupted: false, partialFailure: false, nextCursor: null, expired: false } }), { skipped: "disabled" });

const observations: Observation[] = stored[0].variants.map(row => ({ ...row, fingerprint: "ab".repeat(16), observedAt: at, deletedAt: null, changedAt: at }));
const review = buildReview(A.SHOP.id, { observations, mappings: [], catalogue: A.THREADFLO_CATALOGUE, events: [] });
assert.equal(review.items.some(item => item.section === "confirmed"), false);
const initial = { accounts: [A.SHOP.id], account: A.SHOP.id, review, authority: [], catalogue: [] };
const reviewPath = new URL("./.shopify-review-initial.json", import.meta.url);
writeFileSync(reviewPath, JSON.stringify(initial));
const require = createRequire(import.meta.url);
const esbuild = require("esbuild") as typeof import("esbuild");
const bundled = await esbuild.build({
  stdin: { contents: `import { readFileSync } from "node:fs"; import { createElement } from "react"; import { renderToStaticMarkup } from "react-dom/server"; import { ShopifyVariantReview } from "./components/integrations/ShopifyVariantReview"; const html = renderToStaticMarkup(createElement(ShopifyVariantReview, { initial: JSON.parse(readFileSync(process.argv[2], "utf8")) })); process.stdout.write(html);`, resolveDir: new URL("../..", import.meta.url).pathname, loader: "tsx" },
  bundle: true, write: false, platform: "node", format: "cjs", jsx: "automatic",
  loader: { ".css": "empty" },
  plugins: [{ name: "next-stub", setup(build) { build.onResolve({ filter: /^next\// }, args => ({ path: args.path, namespace: "next-stub" })); build.onLoad({ filter: /.*/, namespace: "next-stub" }, () => ({ contents: "exports.__esModule=true;exports.default=function Stub(props){return props&&props.children||null};", loader: "js" })); } }],
});
const bundlePath = new URL("./.shopify-review-render.cjs", import.meta.url);
writeFileSync(bundlePath, bundled.outputFiles[0].text);
const { spawnSync } = await import("node:child_process");
const { rmSync } = await import("node:fs");
const rendered = spawnSync(process.execPath, [bundlePath.pathname, reviewPath.pathname], { encoding: "utf8" });
rmSync(bundlePath, { force: true });
rmSync(reviewPath, { force: true });
assert.equal(rendered.status, 0, rendered.stderr);
assert.match(rendered.stdout, /Ready to confirm|Check these|More than one possible match|No match/);
assert.doesNotMatch(rendered.stdout, /owner_confirmed/);
console.log(`PASS shopify observations stay unconfirmed across ${page.count} projected variants and a 10000-variant chunked sync`);

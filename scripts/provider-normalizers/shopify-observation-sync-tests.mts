/** Planner checks. Persistence, deletion, and the phone review run in shopify-sync-run-db-tests.mts. */
import assert from "node:assert/strict";
import { shopify } from "../../lib/research/adapters/shopify";
import { ConnectSimulator } from "../../lib/provider-normalizers/fixtures/connect-sim";
import * as A from "../../lib/provider-normalizers/fixtures/apparel-variants";
import { MemoryDestination, ProjectionWorker, emptyDestination } from "../../lib/provider-normalizers/projection-worker";
import { chunkObservationWrite, observationWrite, verifiedCatalogue, type ObservationWrite } from "../../lib/integrations/shopify/sync-observations";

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

const open = observationWrite({
  businessId: A.BUSINESS, account: A.SHOP.id, shop: A.SHOP.id, observedAt: at, eventId: "sync-event-001",
  state: destination.state, cursor: { complete: true, interrupted: false, partialFailure: false, nextCursor: "cursor-2", expired: false },
});
assert.ok(!("skipped" in open));
assert.equal(open.cursor.complete, false);
assert.equal(verifiedCatalogue(open.cursor), false);
assert.ok(open.variants.length >= 1);
const expired = observationWrite({
  businessId: A.BUSINESS, account: A.SHOP.id, shop: A.SHOP.id, observedAt: at, eventId: "sync-event-003",
  state: destination.state, cursor: { complete: true, interrupted: false, partialFailure: false, nextCursor: null, expired: true },
});
assert.deepEqual(expired, { skipped: "expired_connection" });
const otherShop = observationWrite({
  businessId: A.BUSINESS, account: "gid://shopify/Shop/9302", shop: "gid://shopify/Shop/9302", observedAt: at, eventId: "sync-event-004",
  state: destination.state, cursor: { complete: true, interrupted: false, partialFailure: false, nextCursor: null, expired: false },
});
assert.ok(!("skipped" in otherShop));
assert.equal(otherShop.variants.length, 0);

function variant(index: number, patch: Partial<ObservationWrite["variants"][number]> = {}): ObservationWrite["variants"][number] {
  return { id: `gid://shopify/ProductVariant/${index}`, productId: "gid://shopify/Product/1", inventoryItemId: `gid://shopify/InventoryItem/${index}`, productTitle: "Trail Cap", options: { color: index % 2 ? "Navy" : "Olive", size: "M" }, sku: index % 17 === 0 ? null : `SKU-${index % 50}`, ...patch };
}
const cursor = { complete: true, interrupted: false, partialFailure: false, nextCursor: null, expired: false };
const base = { businessId: A.BUSINESS, account: A.SHOP.id, shop: A.SHOP.id, observedAt: at, eventId: "bulk-scale-run", locationId: null, cursor };
for (const count of [1, 499, 500, 501, 999, 1000, 1001, 10000, 10001]) {
  const chunks = chunkObservationWrite({ ...base, variants: Array.from({ length: count }, (_, index) => variant(index)) }, 500);
  assert.equal(chunks.length, Math.ceil(count / 500));
  assert.equal(chunks.every(chunk => chunk.cursor.complete === false), true);
  assert.equal(chunks.reduce((sum, chunk) => sum + chunk.variants.length, 0), count);
}
assert.equal(chunkObservationWrite({ ...base, variants: [] }).length, 0);
const changed = variant(4, { options: { color: "Black", size: "L" }, productTitle: "Trail Cap Renamed" });
assert.equal(changed.options.color, "Black");
assert.equal(changed.productTitle, "Trail Cap Renamed");
console.log("PASS shopify pages are no longer marked as a complete catalogue");

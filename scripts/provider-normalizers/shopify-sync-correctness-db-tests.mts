/**
 * The four sync failures reproduced on 7bf203dd. Synthetic data, throwaway Postgres.
 *   PATH=/opt/homebrew/opt/postgresql@17/bin:$PATH node --import tsx scripts/provider-normalizers/shopify-sync-correctness-db-tests.mts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PLATFORM, migrationFiles, migrationText, startCluster } from "../security-pg17-harness";
import { persistCatalogueSync, runProjectedSync, type Queryable } from "../../lib/integrations/shopify/sync-observations";
import { emptyDestination, type DestinationState } from "../../lib/provider-normalizers/projection-worker";

process.env.THREADFLO_SHOPIFY_OBSERVATIONS = "1";
const cluster = await startCluster("threadflo_sync_correct");
if (typeof cluster === "string") { console.log("SKIP " + cluster); process.exit(2); }
const db = cluster.client;
const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows as T[];
const queryable: Queryable = { query: async (sql, params) => ({ rows: await q(sql, params) }) };
const business = randomUUID();
const account = "gid://shopify/Shop/correctness";
const at = (hour: number) => `2026-12-12T${String(hour).padStart(2, "0")}:00:00.000Z`;
const row = (id: string, sku: string) => ({ id, productId: "gid://shopify/Product/1", inventoryItemId: `gid://shopify/InventoryItem/${id}`, productTitle: "Trail Cap", options: { color: "Navy", size: "M" }, sku });
const activeIds = async () => (await q<{ id: string }>("select external_variant_id id from channel_variant_observations where business_id=$1 and provider_account_id=$2 and deleted_at is null order by 1", [business, account])).map(r => r.id);

try {
  await db.query(PLATFORM);
  for (const file of await migrationFiles(true)) await db.query(await migrationText(file));
  await q("insert into businesses(id,name) values ($1,'Synthetic correctness')", [business]);

  await persistCatalogueSync(queryable, { businessId: business, account, runId: "correct-t1-run", observedAt: at(1), variants: [row("A", "SKU-A"), row("B", "SKU-B")], authoritative: true });
  await persistCatalogueSync(queryable, { businessId: business, account, runId: "correct-t3-run", observedAt: at(3), variants: [row("A", "SKU-A")], authoritative: true });
  assert.deepEqual(await activeIds(), ["A"]);
  await q("select record_channel_sync_page($1,$2,$3,$4,$5,$6,$7::jsonb)", [business, account, "correct-t2-run", "correct-t2-page", at(2), 0, JSON.stringify([row("B", "SKU-B"), row("C", "SKU-C")])]);
  const stale = await q<{ r: { status: string; deleted: number } }>("select finalize_channel_sync_run($1,$2,$3,$4,$5,1,true,false) r", [business, account, "correct-t2-run", "correct-t2-finalize", at(2)]);
  assert.equal(stale[0].r.status, "superseded");
  assert.deepEqual(await activeIds(), ["A"], "an older sync must not restore B or insert C");

  await q("select record_channel_sync_page($1,$2,$3,$4,$5,$6,$7::jsonb)", [business, account, "correct-retry-run", "correct-retry-page", at(4), 0, JSON.stringify([row("A", "SKU-A")])]);
  await assert.rejects(q("select record_channel_sync_page($1,$2,$3,$4,$5,$6,$7::jsonb)", [business, account, "correct-retry-run", "correct-retry-page", at(4), 0, JSON.stringify([row("A", "SKU-CHANGED")])]), /channel_sync_payload_conflict/);
  const sku = await q<{ sku: string }>("select sku from channel_variant_observations where business_id=$1 and external_variant_id='A'", [business]);
  assert.equal(sku[0].sku, "SKU-A");

  await persistCatalogueSync(queryable, { businessId: business, account, runId: "correct-abandon-run", observedAt: at(5), variants: [row("A", "SKU-A")], authoritative: false, abandon: true });
  const revived = await q<{ r: { status: string; deleted: number } }>("select finalize_channel_sync_run($1,$2,$3,$4,$5,0,true,false) r", [business, account, "correct-abandon-run", "correct-abandon-other", at(6)]);
  assert.notEqual(revived[0].r.status, "finalized");
  assert.equal(revived[0].r.deleted, 0);
  assert.deepEqual(await activeIds(), ["A"], "an abandoned run must not delete A");

  const projected = await runProjectedSync(queryable, {
    businessId: business, account, shop: account, runId: "correct-empty-proj", observedAt: at(7),
    state: emptyDestination(business, "synthetic_isolated") as DestinationState,
    cursor: { complete: true, interrupted: false, partialFailure: false, nextCursor: null, expired: false },
  });
  assert.ok(!("skipped" in projected));
  assert.notEqual(projected.finalize.status, "finalized");
  assert.deepEqual(await activeIds(), ["A"], "a complete cursor with no usable variants is not an empty catalogue");
  console.log("PASS stale, conflicting, abandoned and incomplete syncs leave the current catalogue alone");
} finally {
  await cluster.stop();
}

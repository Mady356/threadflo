/**
 * Shopify variant confirmation, end to end on a throwaway PostgreSQL cluster. SYNTHETIC data only: no credentials, no
 * network, no hosted database. Shopify data comes from the real shopify.research adapter, Connect simulator, normalizer
 * and projection worker fed by lib/provider-normalizers/fixtures/apparel-variants.ts, then goes through
 * record_channel_variant_observations exactly as a sync job would hand it over.
 *
 *   PATH=/usr/lib/postgresql/16/bin:$PATH node --import tsx scripts/provider-normalizers/shopify-variant-confirmation-db-tests.mts [evidence.json]
 *
 * (initdb refuses to run as root; run as an ordinary user.)
 *
 * The cluster is built as an upgrade: every migration before this one, a fictional existing business with products,
 * then 20261213100000_channel_variant_confirmation.sql and everything after it. A fresh install (all migrations in order on an empty database) is
 * checked too.
 */
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import pg from "pg";
import { PLATFORM, migrationFiles, migrationText, startCluster } from "../security-pg17-harness";
import { shopify } from "../../lib/research/adapters/shopify";
import type { AuthorityPolicy, SourceHealth } from "../../lib/canonical/authority";
import { ConnectSimulator } from "../../lib/provider-normalizers/fixtures/connect-sim";
import * as A from "../../lib/provider-normalizers/fixtures/apparel-variants";
import { MemoryDestination, ProjectionWorker, emptyDestination } from "../../lib/provider-normalizers/projection-worker";
import { stockView } from "../../lib/provider-normalizers/variant-mapping";
import {
  authorityPolicies, authoritativeMappings, buildReview, bulkConfirmItems, observationsFromState,
  type ObservationInput, type Review, type ReviewData, type Section,
} from "../../lib/integrations/shopify/variant-review";
import { parseDecision } from "../../lib/server/shopify-variant-confirmation";

const MIGRATION = "20261213100000_channel_variant_confirmation.sql";
const SYNC_MIGRATION = "20261214120000_channel_sync_runs.sql";
const PUBLICATION_MIGRATION = "20261214140000_channel_sync_publication.sql";
const evidence: Record<string, unknown> = {};
const passed: string[] = [];
async function check(name: string, work: () => unknown | Promise<unknown>) {
  try {
    const detail = await work();
    if (detail !== undefined) evidence[name] = detail;
    passed.push(name); console.log("PASS " + name);
  } catch (error) {
    console.log("FAIL " + name); throw error;
  }
}

// ------------------------------------------------------------------ Shopify side, through the real adapter pipeline
let tick = Date.parse("2026-12-06T12:00:00Z");
const clock = () => new Date((tick += 1000)).toISOString().replace(".000Z", "Z");
const sim = new ConnectSimulator(A.TENANT, A.BUSINESS, clock);
const stage: A.ApparelStage = { o1Version: 1, stockContradiction: false };
const credentials = { access_token: "shpat_synthetic", refresh_token: "synthetic", refresh_expires_at: "2099-01-01T00:00:00Z" };
const destination = new MemoryDestination(emptyDestination(A.BUSINESS, "synthetic_isolated"));
const worker = new ProjectionWorker(sim, destination, { now: clock });
for (const dataset of ["orders", "products", "inventory"]) await sim.collect({ adapter: shopify, transport: A.apparelTransport(stage), account: A.SHOP.id, host: A.SHOP.host, credentials, dataset, pageSize: 3 });
await worker.drain(200);
const shopVariants = observationsFromState(destination.state, A.SHOP.id);
assert.equal(shopVariants.length, 8);

// ------------------------------------------------------------------ database
const freshCluster = await startCluster("threadflo_variant_fresh");
if (typeof freshCluster === "string") { console.log("SKIP " + freshCluster); process.exit(2); }
const files = await migrationFiles(true), at = files.findIndex(file => file.name === MIGRATION), before = files.slice(0, at), after = files.slice(at);
assert.ok(at > 0 && [MIGRATION, SYNC_MIGRATION, PUBLICATION_MIGRATION].every((name, i) => after[i].name === name));
await check("fresh install: every migration including this one applies in order on an empty database", async () => {
  await freshCluster.client.query(PLATFORM);
  for (const f of files) await freshCluster.client.query(await migrationText(f));
  const { rows } = await freshCluster.client.query("select count(*)::int n from pg_tables where schemaname='public' and tablename like 'channel_%' and tablename not in ('channel_orders','channel_stock_levels')");
  assert.equal(rows[0].n, 8);
  return { migrations: files.length };
});
await freshCluster.stop();

const cluster = await startCluster("threadflo_variant_upgrade");
if (typeof cluster === "string") throw Error(cluster);
const db = cluster.client;
const q = async <T = Record<string, any>>(sql: string, values: unknown[] = []) => (await db.query(sql, values)).rows as T[];

const BIZ = randomUUID(), GROUP = randomUUID(), ENTITY = randomUUID(), OWNER = randomUUID(), ADMIN = randomUUID(), STAFF = randomUUID();
const BIZ2 = randomUUID(), GROUP2 = randomUUID(), ENTITY2 = randomUUID(), OWNER2 = randomUUID(), OTHER_PRODUCT = randomUUID(), OTHER_DESIGN = randomUUID();
const NAVY = randomUUID();
const SHOP = A.SHOP.id, SHOP_B = "gid://shopify/Shop/9302";

const tableHash = async () => createHash("sha256").update(JSON.stringify(await q("select id, sku, title, status, parent_product_id, metadata, business_group_id from products order by id"))).digest("hex");
let beforeUpgrade = "";

await check("upgrade: the migration applies on top of an existing database with live products and changes none of them", async () => {
  await db.query(PLATFORM);
  for (const f of before) await db.query(await migrationText(f));
  await q("insert into auth.users(id,email) values ($1,'owner@synthetic.invalid'),($2,'admin@synthetic.invalid'),($3,'staff@synthetic.invalid'),($4,'owner2@synthetic.invalid')", [OWNER, ADMIN, STAFF, OWNER2]);
  await q("insert into businesses(id,name) values ($1,'Synthetic Cap Studio'),($2,'Another synthetic shop')", [BIZ, BIZ2]);
  await q("insert into business_groups(id,name,auth_business_id) values ($1,'Synthetic group',$2),($3,'Other group',$4)", [GROUP, BIZ, GROUP2, BIZ2]);
  await q("insert into company_entities(id,name,business_group_id) values ($1,'Main branch',$2),($3,'Other branch',$4)", [ENTITY, GROUP, ENTITY2, GROUP2]);
  await q("insert into user_profiles(user_id,business_id,full_name,role) values ($1,$2,'Owner','owner'),($3,$2,'Admin','admin'),($4,$2,'Counter staff','sales'),($5,$6,'Other owner','owner')", [OWNER, BIZ, ADMIN, STAFF, OWNER2, BIZ2]);
  await q("insert into inventory_locations(id,company_entity_id,name,location_type) values ($1,$3,'Shop floor','store'),($2,$3,'Online godown','godown')", [A.TF.SHOP_FLOOR, A.TF.ONLINE_GODOWN, ENTITY]);
  const designs = [[A.TF.TRAIL, "Trail Cap"], [A.TF.RIDGE, "Ridge Cap"], [A.TF.BEANIE, "Beanie"], [A.TF.TEE, "Pocket Tee"]];
  for (const [id, title] of designs) await q("insert into products(id,sku,title,category,status,business_group_id,metadata) values ($1,$2,$3,'Headwear','approved_for_sampling',$4,'{}')", [id, "TF-" + id.slice(-4), title, GROUP]);
  for (const t of A.THREADFLO_CATALOGUE) {
    await q("insert into products(id,sku,title,category,status,business_group_id,parent_product_id,color,metadata) values ($1,$2,$3,'Headwear',$4,$5,$6,$7,$8)",
      [t.id, t.sku ?? "TF-" + t.id.slice(-4), `${t.design} ${t.colour}`, t.archived ? "archived" : "approved_for_sampling", GROUP, t.designId, t.colour, JSON.stringify({ colour: t.colour, ...(t.size ? { size: t.size } : {}) })]);
  }
  await q("insert into products(id,sku,title,category,status,business_group_id,metadata) values ($1,'OTHER-D','Trail Cap','Headwear','approved_for_sampling',$2,'{}')", [OTHER_DESIGN, GROUP2]);
  await q("insert into products(id,sku,title,category,status,business_group_id,parent_product_id,color,metadata) values ($1,'OTHER-OLV','Trail Cap Olive','Headwear','approved_for_sampling',$2,$3,'Olive','{\"colour\":\"Olive\"}')", [OTHER_PRODUCT, GROUP2, OTHER_DESIGN]);
  beforeUpgrade = await tableHash();
  for (const f of after) await db.query(await migrationText(f));
  assert.equal(await tableHash(), beforeUpgrade);
  return { productsHash: beforeUpgrade };
});

// ------------------------------------------------------------------ helpers mirroring lib/server/shopify-variant-confirmation.ts
const observe = async (account: string, variants: ObservationInput[], at: string, complete: boolean, client: pg.Client = db) =>
  (await client.query("select record_channel_variant_observations($1,'shopify',$2,$3,$4,$5) r", [BIZ, account, at, complete, JSON.stringify(variants)])).rows[0].r;
const readData = async (account: string, actor = OWNER, biz = BIZ, group = GROUP) =>
  (await q<{ r: ReviewData }>("select channel_variant_review_data($1,$2,$3,'shopify',$4) r", [biz, group, actor, account]))[0].r;
const review = async (account = SHOP) => buildReview(account, await readData(account));
type Item = { variant: string; action: "confirm" | "reject" | "unlink"; product?: string; fingerprint: string; revision: number; reason?: string };
const decide = async (items: Item[], op = randomUUID(), opts: { actor?: string; account?: string; client?: pg.Client; biz?: string; group?: string } = {}) => {
  const parsed = parseDecision({ operationId: op, account: opts.account ?? SHOP, items });
  return (await (opts.client ?? db).query("select decide_channel_variant_mappings($1,$2,$3,$4,'shopify',$5,$6) r",
    [opts.biz ?? BIZ, opts.group ?? GROUP, opts.actor ?? OWNER, parsed.operationId, parsed.account, JSON.stringify(parsed.items)])).rows[0].r as
    { applied: number; replayed?: boolean; results: Array<{ variant: string; outcome: string; revision: number | null }> };
};
// What GET /api/integrations/shopify/variant-mappings returns at chosen moments, for the screen's browser check.
const screens: Record<string, unknown> = {};
const snapshot = async (name: string, account = SHOP) => {
  const data = await readData(account);
  screens[name] = { accounts: data.accounts, account, review: buildReview(account, data), authority: data.authority,
    catalogue: data.catalogue.filter(t => !t.archived).map(({ id, design, colour, size, sku }) => ({ id, design, colour, size, sku })) };
};
const item = (r: Review, variant: string) => r.items.find(i => i.variant === variant)!;
const sections = (r: Review) => Object.fromEntries(r.items.map(i => [i.variant, i.section])) as Record<string, Section>;
const act = (r: Review, variant: string, action: Item["action"], product?: string): Item => ({ variant, action, ...(product ? { product } : {}), fingerprint: item(r, variant).fingerprint, revision: item(r, variant).revision });
const events = async (variant?: string) => q("select external_variant_id v, action, from_product_id f, to_product_id t from channel_variant_mapping_events where business_id=$1 and ($2::text is null or external_variant_id=$2) order by id", [BIZ, variant ?? null]);
const T0 = "2026-12-06T12:00:00Z", T1 = "2026-12-07T12:00:00Z", T2 = "2026-12-08T12:00:00Z", T3 = "2026-12-09T12:00:00Z", T4 = "2026-12-10T12:00:00Z";
const withVariant = (list: ObservationInput[], id: string, patch: Partial<ObservationInput>) => list.map(v => v.id === id ? { ...v, ...patch } : v);

// ------------------------------------------------------------------ suggestions
await check("first sync stores every Shopify variant once; the same sync replayed changes nothing", async () => {
  const first = await observe(SHOP, shopVariants, T0, true);
  assert.deepEqual(first, { inserted: 8, changed: 0, renamed: 0, restored: 0, deleted: 0, unchanged: 0, stale: 0 });
  const again = await observe(SHOP, shopVariants, T0, true);
  assert.equal(again.unchanged, 8);
  assert.equal((await events()).length, 0);
  return first;
});

let r = await review();
await snapshot("initial");
await check("suggestions are sorted into ready, check, ambiguous and mismatch, with reasons", () => {
  assert.deepEqual(sections(r), {
    [A.VARIANT.TRAIL_OLIVE]: "ready", [A.VARIANT.TRAIL_RUST]: "ready", [A.VARIANT.BEANIE]: "ready",          // design + colour + SKU agree
    [A.VARIANT.RIDGE_OLIVE_M]: "check", [A.VARIANT.RIDGE_OLIVE_L]: "check",                                   // colour x size, Threadflo SKU differs
    [A.VARIANT.TEE_TEAL]: "ambiguous",                                                                         // two Threadflo "Teal"
    [A.VARIANT.TRAIL_SAND]: "mismatch", [A.VARIANT.SOCKS]: "mismatch",                                         // archived, Shopify-only
  });
  assert.equal(item(r, A.VARIANT.TRAIL_OLIVE).suggestion, A.TF.TRAIL_OLIVE);
  assert.equal(item(r, A.VARIANT.RIDGE_OLIVE_L).suggestion, A.TF.RIDGE_OLIVE_L);
  assert.deepEqual(item(r, A.VARIANT.TEE_TEAL).candidates.map(c => c.id).sort(), [A.TF.TEE_TEAL_A, A.TF.TEE_TEAL_B]);
  assert.equal(item(r, A.VARIANT.TRAIL_SAND).reasons[0], "sku_names_an_archived_variant");
  assert.equal(item(r, A.VARIANT.SOCKS).reasons[0], "no_threadflo_design_named_like_this_product");
  return r.counts;
});

// ------------------------------------------------------------------ authority before confirmation
const locations = { [A.LOCATION.ONLINE]: A.TF.ONLINE_GODOWN, [A.LOCATION.SHOP_FLOOR]: A.TF.SHOP_FLOOR };
const threadfloOnHand = { [A.TF.TRAIL_OLIVE]: { [A.TF.ONLINE_GODOWN]: 7, [A.TF.SHOP_FLOOR]: 4 }, [A.TF.TRAIL_RUST]: { [A.TF.ONLINE_GODOWN]: 3 }, [A.TF.BEANIE_DEFAULT]: { [A.TF.ONLINE_GODOWN]: 10 } };
const healthy: SourceHealth[] = [{ provider: "shopify", providerAccountId: SHOP, status: "active", observedAt: "2026-12-06T10:00:00Z", valuePresent: true }];
const stock = async (health = healthy, rv?: Review) => {
  const data = await readData(SHOP);
  const policies: AuthorityPolicy[] = authorityPolicies(BIZ, data.authority);
  return stockView({ state: destination.state, businessId: BIZ, mappings: authoritativeMappings(rv ?? buildReview(SHOP, data)), threadfloOnHand, locations, policies, health, at: new Date().toISOString() });
};
const line = (lines: Awaited<ReturnType<typeof stock>>, v: string, l: string) => lines.find(x => x.threadfloVariant === v && x.location === l);
const setAuthority = (source: "threadflo" | "provider_account", fallback = false, location: string | null = null, actor = OWNER) =>
  q("select set_channel_stock_authority($1,$2,$3,$4,$5,$6,$7,$8) r", [BIZ, GROUP, actor, location, source, source === "provider_account" ? "shopify" : null, source === "provider_account" ? SHOP : null, fallback]);

await check("Shopify set as the stock owner, but nothing confirmed yet: no Shopify quantity is believed", async () => {
  await setAuthority("provider_account", false);
  const lines = await stock();
  assert.equal(line(lines, A.TF.TRAIL_OLIVE, A.TF.ONLINE_GODOWN)!.shopify, null);
  assert.equal(line(lines, A.TF.TRAIL_OLIVE, A.TF.ONLINE_GODOWN)!.shown, null);
  assert.equal(line(lines, A.TF.TRAIL_OLIVE, A.TF.ONLINE_GODOWN)!.reason, "no_shopify_quantity_for_this_variant");
});

// ------------------------------------------------------------------ bulk confirmation and replay
const bulkOp = randomUUID();
await check("bulk confirmation saves every high-confidence suggestion in one step, and only those", async () => {
  const items = bulkConfirmItems(r);
  assert.deepEqual(items.map(i => i.variant).sort(), [A.VARIANT.TRAIL_OLIVE, A.VARIANT.TRAIL_RUST, A.VARIANT.BEANIE].sort());
  const result = await decide(items, bulkOp);
  assert.equal(result.applied, 3);
  assert(result.results.every(x => x.outcome === "confirm" && x.revision === 1));
  r = await review();
  assert.deepEqual([A.VARIANT.TRAIL_OLIVE, A.VARIANT.TRAIL_RUST, A.VARIANT.BEANIE].map(v => item(r, v).section), ["confirmed", "confirmed", "confirmed"]);
  return result;
});
await check("a double tap or lost response replays the same saved result and writes nothing twice", async () => {
  const items = bulkConfirmItems(buildReview(SHOP, { ...(await readData(SHOP)), mappings: [] }));
  const replay = await decide(items.map(i => ({ ...i, revision: 0 })), bulkOp);
  assert.equal(replay.replayed, true);
  assert.equal(replay.applied, 3);
  assert.equal((await events()).length, 3);
  await assert.rejects(decide([act(r, A.VARIANT.SOCKS, "reject")], bulkOp), /operation_reused/);
});
await check("an unchanged Shopify variant is never asked again: re-sync keeps it confirmed; confirming again is a no-op", async () => {
  await observe(SHOP, shopVariants, T1, true);
  r = await review();
  assert.equal(item(r, A.VARIANT.TRAIL_OLIVE).section, "confirmed");
  const again = await decide([act(r, A.VARIANT.TRAIL_OLIVE, "confirm", A.TF.TRAIL_OLIVE)]);
  assert.deepEqual([again.applied, again.results[0].outcome], [0, "unchanged"]);
  assert.equal((await events()).length, 3);
});

await check("once confirmed and owned by Shopify, Shopify's quantity is believed for those colourways only", async () => {
  const lines = await stock();
  assert.deepEqual([line(lines, A.TF.TRAIL_OLIVE, A.TF.ONLINE_GODOWN)!.shown, line(lines, A.TF.TRAIL_OLIVE, A.TF.ONLINE_GODOWN)!.source], [6, "shopify"]);
  assert.equal(line(lines, A.TF.RIDGE_OLIVE_M, A.TF.ONLINE_GODOWN), undefined, "Ridge is not confirmed, so Shopify says nothing about it");
  return lines;
});

// ------------------------------------------------------------------ one at a time, ambiguous, rejection
await check("medium-confidence suggestions are confirmed one at a time", async () => {
  const res = await decide([act(r, A.VARIANT.RIDGE_OLIVE_M, "confirm", A.TF.RIDGE_OLIVE_M), act(r, A.VARIANT.RIDGE_OLIVE_L, "confirm", A.TF.RIDGE_OLIVE_L)]);
  assert.equal(res.applied, 2);
  r = await review();
  assert.equal(item(r, A.VARIANT.RIDGE_OLIVE_L).section, "confirmed");
});
await check("ambiguous Teal: the owner picks one of the two Threadflo records; the other stays free", async () => {
  await decide([act(r, A.VARIANT.TEE_TEAL, "confirm", A.TF.TEE_TEAL_B)]);
  r = await review();
  assert.deepEqual([item(r, A.VARIANT.TEE_TEAL).section, item(r, A.VARIANT.TEE_TEAL).current], ["confirmed", A.TF.TEE_TEAL_B]);
});
await check("a colourway can hold only one Shopify variant per shop, so stock is never counted twice", async () => {
  const res = await decide([act(r, A.VARIANT.SOCKS, "confirm", A.TF.TRAIL_OLIVE)]);
  assert.deepEqual([res.applied, res.results[0].outcome], [0, "colourway_already_mapped"]);
});
await check("rejecting a Shopify-only product keeps it out, and it is not asked again while unchanged", async () => {
  await decide([act(r, A.VARIANT.SOCKS, "reject")]);
  await observe(SHOP, shopVariants, T1, true);
  r = await review();
  assert.equal(item(r, A.VARIANT.SOCKS).section, "rejected");
});
await check("an archived or another business's product, or a design rather than a colourway, cannot be confirmed", async () => {
  await decide([act(r, A.VARIANT.TRAIL_SAND, "unlink")]);
  const outcomes = [];
  for (const target of [A.TF.TRAIL_SAND, OTHER_PRODUCT, A.TF.TRAIL]) outcomes.push((await decide([act(r, A.VARIANT.TRAIL_SAND, "confirm", target)])).results[0].outcome);
  assert.deepEqual(outcomes, ["not_an_active_colourway", "not_an_active_colourway", "not_an_active_colourway"]);
});

// ------------------------------------------------------------------ Shopify changes after a decision
await check("a renamed Shopify product keeps its confirmation and is recorded in history", async () => {
  const renamed = shopVariants.map(v => v.productTitle === "Trail Cap" ? { ...v, productTitle: "Trail Cap 2.0" } : v);
  const res = await observe(SHOP, renamed, T2, true);
  assert.equal(res.renamed, 3);
  r = await review();
  assert.deepEqual([item(r, A.VARIANT.TRAIL_OLIVE).section, item(r, A.VARIANT.TRAIL_OLIVE).renamed], ["confirmed", true]);
  assert.deepEqual((await events(A.VARIANT.TRAIL_OLIVE)).map(e => e.action), ["confirm", "shopify_renamed"]);
});
let changed: ObservationInput[] = [];
await check("a colour, size, SKU or inventory item change in Shopify needs a fresh decision and stops Shopify stock for it", async () => {
  changed = withVariant(shopVariants.map(v => v.productTitle === "Trail Cap" ? { ...v, productTitle: "Trail Cap 2.0" } : v), A.VARIANT.TRAIL_RUST, { options: { colour: "Brick" } });
  const res = await observe(SHOP, changed, T3, true);
  assert.equal(res.changed, 1);
  r = await review();
  const rust = item(r, A.VARIANT.TRAIL_RUST);
  assert.equal(rust.section, "changed");
  assert.deepEqual(rust.change, { before: { options: { colour: "rust" }, sku: "TRAIL-RST", inventoryItemId: rust.inventoryItemId }, after: { options: { colour: "Brick" }, sku: "TRAIL-RST", inventoryItemId: rust.inventoryItemId } });
  const lines = await stock();
  assert.equal(line(lines, A.TF.TRAIL_RUST, A.TF.ONLINE_GODOWN)!.shopify, null);
  await snapshot("after_shopify_change");
  return rust;
});
await check("a decision made on a screen shown before the Shopify change is refused, not applied to the new data", async () => {
  const stale = { ...act(r, A.VARIANT.TRAIL_RUST, "confirm", A.TF.TRAIL_RUST), fingerprint: (await readData(SHOP)).mappings.find(m => m.variant === A.VARIANT.TRAIL_RUST)!.fingerprint };
  const res = await decide([stale]);
  assert.deepEqual([res.applied, res.results[0].outcome], [0, "changed_since_shown"]);
});
await check("the owner re-confirms the changed variant; history keeps both decisions", async () => {
  const res = await decide([act(r, A.VARIANT.TRAIL_RUST, "confirm", A.TF.TRAIL_RUST)]);
  assert.equal(res.results[0].outcome, "reconfirm");
  r = await review();
  assert.equal(item(r, A.VARIANT.TRAIL_RUST).section, "confirmed");
  assert.deepEqual((await events(A.VARIANT.TRAIL_RUST)).map(e => e.action), ["confirm", "shopify_renamed", "shopify_changed", "reconfirm"]);
});
await check("remapping moves a variant to another colourway and records from and to", async () => {
  const res = await decide([{ ...act(r, A.VARIANT.TEE_TEAL, "confirm", A.TF.TEE_TEAL_A), reason: "Wrong Teal record" }]);
  assert.equal(res.results[0].outcome, "remap");
  const last = (await events(A.VARIANT.TEE_TEAL)).at(-1)!;
  assert.deepEqual([last.action, last.f, last.t], ["remap", A.TF.TEE_TEAL_B, A.TF.TEE_TEAL_A]);
  r = await review();
  assert.equal(item(r, A.VARIANT.TEE_TEAL).revision, 2);
});
await check("unlinking returns the variant to suggestions; a rejection can be undone the same way", async () => {
  await decide([act(r, A.VARIANT.SOCKS, "unlink")]);
  r = await review();
  assert.equal(item(r, A.VARIANT.SOCKS).section, "mismatch");
  assert.deepEqual((await events(A.VARIANT.SOCKS)).map(e => e.action), ["reject", "unlink"]);
});
await check("archiving a confirmed colourway in Threadflo moves its mapping to mismatches and stops Shopify stock for it", async () => {
  await q("update products set status='archived' where id=$1", [A.TF.RIDGE_OLIVE_L]);
  r = await review();
  assert.deepEqual([item(r, A.VARIANT.RIDGE_OLIVE_L).section, item(r, A.VARIANT.RIDGE_OLIVE_L).reasons[0]], ["mismatch", "confirmed_variant_archived"]);
  assert(!authoritativeMappings(r).some(m => m.shopifyVariant === A.VARIANT.RIDGE_OLIVE_L));
  await q("update products set status='approved_for_sampling' where id=$1", [A.TF.RIDGE_OLIVE_L]);
});

// ------------------------------------------------------------------ deleted, restored, replayed, reconnect
await check("a variant deleted in Shopify is shown as removed and its stock is no longer believed", async () => {
  const withoutBeanie = changed.filter(v => v.id !== A.VARIANT.BEANIE);
  const res = await observe(SHOP, withoutBeanie, T4, true);
  assert.equal(res.deleted, 1);
  r = await review();
  assert.equal(item(r, A.VARIANT.BEANIE).section, "deleted");
  assert(!authoritativeMappings(r).some(m => m.shopifyVariant === A.VARIANT.BEANIE));
  const res2 = await decide([act(r, A.VARIANT.BEANIE, "confirm", A.TF.BEANIE_DEFAULT)]);
  assert.equal(res2.results[0].outcome, "variant_deleted_in_shopify");
});
await check("a late webhook carrying older data is ignored; it neither restores the deleted variant nor undoes the change", async () => {
  const res = await observe(SHOP, shopVariants, T1, false);
  assert.equal(res.stale, 8);
  r = await review();
  assert.deepEqual([item(r, A.VARIANT.BEANIE).section, item(r, A.VARIANT.TRAIL_RUST).section], ["deleted", "confirmed"]);
});
await check("reconnecting the same shop and resyncing restores the variant with its earlier confirmation, unasked", async () => {
  const res = await observe(SHOP, changed, "2026-12-11T12:00:00Z", true);
  assert.equal(res.restored, 1);
  r = await review();
  assert.equal(item(r, A.VARIANT.BEANIE).section, "confirmed");
  assert.deepEqual((await events(A.VARIANT.BEANIE)).map(e => e.action), ["confirm", "shopify_deleted", "shopify_restored"]);
});
await check("a newly introduced Shopify variant appears as a new suggestion without disturbing confirmed ones", async () => {
  await q("insert into products(id,sku,title,category,status,business_group_id,parent_product_id,color,metadata) values ($1,'TRAIL-NVY','Trail Cap Navy','Headwear','approved_for_sampling',$2,$3,'Navy','{\"colour\":\"Navy\"}')", [NAVY, GROUP, A.TF.TRAIL]);
  const added = [...changed, { id: "gid://shopify/ProductVariant/3014", productId: "gid://shopify/Product/301", inventoryItemId: "gid://shopify/InventoryItem/3014", productTitle: "Trail Cap", options: { color: "Navy" }, sku: "TRAIL-NVY" }];
  const res = await observe(SHOP, added, "2026-12-12T12:00:00Z", true);
  assert.equal(res.inserted, 1);
  r = await review();
  assert.equal(item(r, "gid://shopify/ProductVariant/3014").section, "ready");
  assert.equal(r.counts.confirmed, 6);
});

// ------------------------------------------------------------------ a second shop: conflicting SKUs, duplicates, sizes, missing attributes
await check("a different shop starts empty: decisions never carry across shops", async () => {
  const other = shopVariants.slice(0, 2).map(v => ({ ...v, id: v.id + "-B", inventoryItemId: v.inventoryItemId + "-B" }));
  await observe(SHOP_B, other, T0, true);
  const rb = await review(SHOP_B);
  assert(rb.items.every(i => i.section !== "confirmed"));
  assert.equal(rb.items.find(i => i.variant === A.VARIANT.TRAIL_OLIVE + "-B")!.section, "ready", "the Olive colourway is free in shop B");
});
await check("conflicting SKUs, duplicate colours, missing sizes and missing attributes are never put up for bulk confirmation", async () => {
  const v = (id: string, title: string | null, options: Record<string, string>, sku: string | null): ObservationInput => ({ id: "gid://shopify/ProductVariant/" + id, productId: "gid://shopify/Product/" + id, inventoryItemId: "gid://shopify/InventoryItem/" + id, productTitle: title, options, sku });
  await observe(SHOP_B, [
    v("8001", "Ridge Cap", { color: "Olive", size: "M" }, "DUP-1"),     // same SKU on two Shopify variants
    v("8002", "Ridge Cap", { color: "Olive", size: "L" }, "DUP-1"),
    v("8003", "Ridge Cap", { color: "Olive" }, null),                     // size missing, design has M and L
    v("8004", "Pocket Tee", { color: "Teal", size: "M" }, null),          // Threadflo has two Teal records without size
    v("8005", null, {}, null),                                            // nothing to match on
    v("8006", "Trail Cap", { color: "Olive" }, "BEANIE-01"),              // SKU says Beanie, design and colour say Trail Olive
  ], T1, false);
  const rb = await review(SHOP_B);
  const s = (id: string) => rb.items.find(i => i.variant === "gid://shopify/ProductVariant/" + id)!;
  const got = Object.fromEntries(["8001", "8002", "8003", "8004", "8005", "8006"].map(id => [id, [s(id).section, s(id).reasons[0]]]));
  assert.deepEqual(got, {
    "8001": ["check", "design_and_options_match"], "8002": ["check", "design_and_options_match"],
    "8003": ["ambiguous", "more_than_one_threadflo_variant"], "8004": ["mismatch", "no_active_threadflo_variant"],
    "8005": ["mismatch", "no_threadflo_design_named_like_this_product"], "8006": ["ambiguous", "sku_and_options_disagree"],
  });
  assert(s("8001").reasons.includes("sku_repeated_in_shop"));
  assert(!bulkConfirmItems(rb).some(i => /800\d/.test(i.variant)));
  return got;
});

// ------------------------------------------------------------------ concurrency
await check("two phones confirming different Shopify variants to the same colourway at once: exactly one wins", async () => {
  const rb = await review(SHOP_B);
  const p1 = await cluster.connect(), p2 = await cluster.connect();
  const a = rb.items.find(i => i.variant === "gid://shopify/ProductVariant/8001")!, b = rb.items.find(i => i.variant === "gid://shopify/ProductVariant/8002")!;
  const results = await Promise.all([
    decide([{ variant: a.variant, action: "confirm", product: A.TF.RIDGE_OLIVE_M, fingerprint: a.fingerprint, revision: 0 }], randomUUID(), { account: SHOP_B, client: p1 }),
    decide([{ variant: b.variant, action: "confirm", product: A.TF.RIDGE_OLIVE_M, fingerprint: b.fingerprint, revision: 0 }], randomUUID(), { account: SHOP_B, client: p2, actor: ADMIN }),
  ]);
  assert.deepEqual(results.map(x => x.results[0].outcome).sort(), ["colourway_already_mapped", "confirm"]);
  return results.map(x => x.results[0]);
});
await check("two phones deciding the same variant from the same screen: the second is told someone else decided", async () => {
  const rb = await review(SHOP_B);
  const c = rb.items.find(i => i.variant === "gid://shopify/ProductVariant/8003")!;
  const p1 = await cluster.connect(), p2 = await cluster.connect();
  const results = await Promise.all([
    decide([{ variant: c.variant, action: "confirm", product: A.TF.RIDGE_OLIVE_L, fingerprint: c.fingerprint, revision: c.revision }], randomUUID(), { account: SHOP_B, client: p1 }),
    decide([{ variant: c.variant, action: "reject", fingerprint: c.fingerprint, revision: c.revision }], randomUUID(), { account: SHOP_B, client: p2, actor: ADMIN }),
  ]);
  assert.deepEqual(results.map(x => x.applied).sort(), [0, 1]);
  assert(results.some(x => x.results[0].outcome === "decided_elsewhere"));
});

// ------------------------------------------------------------------ permissions and tenant isolation
await check("staff below owner or admin cannot read or decide; another business cannot reach this one", async () => {
  await assert.rejects(readData(SHOP, STAFF), /access_denied/);
  await assert.rejects(decide([act(r, A.VARIANT.SOCKS, "reject")], randomUUID(), { actor: STAFF }), /access_denied/);
  await assert.rejects(readData(SHOP, OWNER2, BIZ2, GROUP), /access_denied/, "another owner naming this group");
  await assert.rejects(readData(SHOP, OWNER2, BIZ, GROUP), /access_denied/, "another owner naming this business");
  const theirs = await readData(SHOP, OWNER2, BIZ2, GROUP2);
  assert.deepEqual([theirs.accounts, theirs.observations, theirs.mappings], [[], [], []]);
  assert(!theirs.catalogue.some(c => c.id === A.TF.TRAIL_OLIVE));
  await assert.rejects(setAuthority("threadflo", false, null, STAFF), /access_denied/);
});
await check("browser roles have no access to the new tables or functions; only the server's service role does", async () => {
  const denied: string[] = [];
  for (const role of ["anon", "authenticated"]) {
    for (const sql of ["select * from channel_variant_mappings", "select * from channel_variant_observations", "select * from channel_stock_authority",
      `select channel_variant_review_data('${BIZ}','${GROUP}','${OWNER}','shopify','${SHOP}')`]) {
      await db.query("begin"); await db.query(`set local role ${role}`);
      await db.query(`set local request.jwt.claim.sub = '${OWNER}'`);
      try { await db.query(sql); assert.fail(`${role} could run ${sql}`); } catch (e) { assert.match((e as Error).message, /permission denied/); denied.push(`${role}: ${sql.slice(0, 48)}`); }
      finally { await db.query("rollback"); }
    }
  }
  const rls = await q("select relname, relrowsecurity from pg_class where relname like 'channel_%' and relkind='r' order by relname");
  assert(rls.every(x => x.relrowsecurity));
  return { denied: denied.length, rls };
});
await check("the request parser refuses malformed or duplicated decisions before they reach the database", () => {
  const ok = { variant: "v", action: "confirm", product: A.TF.TRAIL_OLIVE, fingerprint: "0".repeat(32), revision: 0 };
  for (const bad of [
    { operationId: "x", account: SHOP, items: [ok] }, { operationId: randomUUID(), account: SHOP, items: [] },
    { operationId: randomUUID(), account: SHOP, items: [{ ...ok, product: "not-a-uuid" }] }, { operationId: randomUUID(), account: SHOP, items: [{ ...ok, action: "delete" }] },
    { operationId: randomUUID(), account: SHOP, items: [ok, ok] }, { operationId: randomUUID(), account: "bad account!", items: [ok] },
  ]) assert.throws(() => parseDecision(bad));
});

// ------------------------------------------------------------------ configurable stock authority
await check("stock authority: Shopify primary with Threadflo fallback uses Threadflo while Shopify is disconnected", async () => {
  await setAuthority("provider_account", true);
  const down: SourceHealth[] = [{ ...healthy[0], status: "disconnected" }];
  const olive = line(await stock(down), A.TF.TRAIL_OLIVE, A.TF.ONLINE_GODOWN)!;
  assert.deepEqual([olive.status, olive.source, olive.shown], ["approved_fallback", "threadflo", 7]);
});
await check("stock authority: switching to Threadflo makes Threadflo's ledger the count; Shopify's difference stays visible", async () => {
  await setAuthority("threadflo");
  const olive = line(await stock(), A.TF.TRAIL_OLIVE, A.TF.ONLINE_GODOWN)!;
  assert.deepEqual([olive.source, olive.shown, olive.shopify, olive.difference], ["threadflo", 7, 6, -1]);
  const active = await q("select count(*)::int n from channel_stock_authority where business_id=$1 and revoked_at is null", [BIZ]);
  assert.equal(active[0].n, 1, "earlier policies are revoked, not deleted");
});
await check("stock authority per location: Shopify owns the online godown, Threadflo the shop floor", async () => {
  await setAuthority("provider_account", false, A.TF.ONLINE_GODOWN);
  const lines = await stock();
  assert.deepEqual([line(lines, A.TF.TRAIL_OLIVE, A.TF.ONLINE_GODOWN)!.source, line(lines, A.TF.TRAIL_OLIVE, A.TF.SHOP_FLOOR)!.source], ["shopify", "threadflo"]);
  await assert.rejects(q("select set_channel_stock_authority($1,$2,$3,$4,'threadflo',null,null,false)", [BIZ, GROUP, OWNER, randomUUID()]), /invalid_request/);
  return lines;
});
await check("no existing product, stock or other business data changed during the whole run (apart from the test's own Navy colourway)", async () => {
  await q("delete from channel_variant_mapping_events where to_product_id=$1 or from_product_id=$1", [NAVY]);
  await q("delete from channel_variant_mappings where product_id=$1", [NAVY]);
  await q("delete from products where id=$1", [NAVY]);
  assert.equal(await tableHash(), beforeUpgrade);
});

await snapshot("second_shop_edge_cases", SHOP_B);
const out = process.argv[2];
if (out) writeFileSync(out.replace(/\.json$/, "-screens.json"), JSON.stringify(screens, null, 2) + "\n");
if (out) writeFileSync(out, JSON.stringify({ ranAt: new Date().toISOString(), synthetic: true, postgres: (await q("select version() v"))[0].v, passed, evidence }, (_k, v) => typeof v === "bigint" ? v.toString() : v, 2) + "\n");
await cluster.stop();
console.log(`\n${passed.length} Shopify variant confirmation checks passed. Synthetic data on a throwaway local database only.`);

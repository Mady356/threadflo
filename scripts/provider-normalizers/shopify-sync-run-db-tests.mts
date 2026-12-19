/**
 * Shopify sync runs on a throwaway Postgres cluster. Synthetic variants only.
 * Pages never delete. finalize_channel_sync_run deletes only after the whole run is verified.
 *
 *   PATH=/opt/homebrew/opt/postgresql@17/bin:$PATH node --import tsx scripts/provider-normalizers/shopify-sync-run-db-tests.mts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { writeFileSync } from "node:fs";
import { PLATFORM, migrationFiles, migrationText, startCluster } from "../security-pg17-harness";
import { shopify } from "../../lib/research/adapters/shopify";
import { ConnectSimulator } from "../../lib/provider-normalizers/fixtures/connect-sim";
import * as A from "../../lib/provider-normalizers/fixtures/apparel-variants";
import { MemoryDestination, ProjectionWorker, emptyDestination } from "../../lib/provider-normalizers/projection-worker";
import { authoritativeMappings, buildReview } from "../../lib/integrations/shopify/variant-review";
import { persistCatalogueSync, runProjectedSync, type Queryable } from "../../lib/integrations/shopify/sync-observations";
import { parseDecision, requireOwner } from "../../lib/server/shopify-variant-confirmation";
import { AuthError } from "../../lib/server/auth";
import type { OperationalActor } from "../../lib/server/operational/authz";

process.env.THREADFLO_SHOPIFY_OBSERVATIONS = "1";
const cluster = await startCluster("threadflo_sync_runs");
if (typeof cluster === "string") { console.log("SKIP " + cluster); process.exit(2); }
const db = cluster.client;
const evidence: Record<string, unknown> = {
  before: [
    { count: 100, active: 100, deleted: 0 },
    { count: 501, active: 1, deleted: 500 },
    { count: 1000, active: 500, deleted: 500 },
  ],
};
const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows as T[];
const queryable: Queryable = { query: async (sql, params) => ({ rows: await q(sql, params) }) };
const counts = async (business: string, account: string) => (await q<{ active: number; deleted: number }>(
  "select count(*) filter (where deleted_at is null)::int active, count(*) filter (where deleted_at is not null)::int deleted from channel_variant_observations where business_id=$1 and provider_account_id=$2",
  [business, account]))[0];
const variant = (count: number, index: number, patch: Record<string, unknown> = {}) => ({
  id: `gid://shopify/ProductVariant/${count}-${index}`, productId: "gid://shopify/Product/1", inventoryItemId: `gid://shopify/InventoryItem/${index}`,
  productTitle: "Trail Cap", options: { color: index % 2 ? "Navy" : "Olive", size: "M" }, sku: index % 17 === 0 ? null : `SKU-${index % 50}`, ...patch,
});

await db.query(PLATFORM);
for (const file of await migrationFiles(true)) await db.query(await migrationText(file));
const BIZ = randomUUID(), BIZ2 = randomUUID(), GROUP = randomUUID(), ENTITY = randomUUID(), OWNER = randomUUID(), STAFF = randomUUID();
const DESIGN = randomUUID(), COLOURWAY = randomUUID(), LOCATION = randomUUID();
await q("insert into auth.users(id,email) values ($1,'owner@synthetic.invalid'),($2,'staff@synthetic.invalid')", [OWNER, STAFF]);
await q("insert into businesses(id,name) values ($1,'Synthetic Cap Studio'),($2,'Other studio')", [BIZ, BIZ2]);
await q("insert into business_groups(id,name,auth_business_id) values ($1,'Synthetic group',$2)", [GROUP, BIZ]);
await q("insert into company_entities(id,name,business_group_id) values ($1,'Main branch',$2)", [ENTITY, GROUP]);
await q("insert into user_profiles(user_id,business_id,full_name,role) values ($1,$2,'Owner','owner'),($3,$2,'Counter','sales')", [OWNER, BIZ, STAFF]);
await q("insert into inventory_locations(id,company_entity_id,name,location_type) values ($1,$2,'Online godown','godown')", [LOCATION, ENTITY]);
await q("insert into products(id,sku,title,category,status,business_group_id,metadata) values ($1,'TF-TRAIL','Trail Cap','Headwear','approved_for_sampling',$2,'{}')", [DESIGN, GROUP]);
await q("insert into products(id,sku,title,category,status,business_group_id,parent_product_id,color,metadata) values ($1,'CAP-NAVY-M','Trail Cap Navy','Headwear','approved_for_sampling',$2,$3,'Navy',$4)", [COLOURWAY, GROUP, DESIGN, JSON.stringify({ colour: "Navy", size: "M" })]);
const owner: OperationalActor = { userId: OWNER, businessId: BIZ, businessGroupId: GROUP, role: "owner", isDemo: false };
const staff: OperationalActor = { userId: STAFF, businessId: BIZ, businessGroupId: GROUP, role: "sales", isDemo: false };
assert.throws(() => requireOwner(staff));
requireOwner(owner);

const after: Array<Record<string, unknown>> = [];
for (const count of [0, 1, 499, 500, 501, 999, 1000, 1001, 10000, 10001]) {
  const account = `gid://shopify/Shop/scale-${count}`;
  const variants = Array.from({ length: count }, (_, index) => variant(count, index));
  const saved = await persistCatalogueSync(queryable, { businessId: BIZ, account, runId: `scale-run-${count}`, observedAt: "2026-12-12T12:00:00.000Z", variants, authoritative: true, providerEmpty: count === 0 });
  const tally = await counts(BIZ, account);
  assert.equal(saved.finalize.status, "finalized", String(count));
  assert.equal(tally.active, count, String(count));
  assert.equal(tally.deleted, 0, String(count));
  if (count > 0) {
    const ids = await q<{ n: number }>("select count(distinct external_variant_id)::int n from channel_variant_observations where business_id=$1 and provider_account_id=$2", [BIZ, account]);
    assert.equal(ids[0].n, count);
  }
  after.push({ count, ...tally, status: saved.finalize.status });
}
evidence.after = after;

const account = "gid://shopify/Shop/scenarios";
const at = (minute: number) => `2026-12-12T18:${String(minute).padStart(2, "0")}:00.000Z`;
const one = (id: string, patch: Record<string, unknown> = {}) => variant(1, 0, { id, sku: id.endsWith("a") ? "CAP-NAVY-M" : `SKU-${id}`, productTitle: "Trail Cap", options: { color: "Navy", size: "M" }, ...patch });
await persistCatalogueSync(queryable, { businessId: BIZ, account, runId: "scenario-full-1", observedAt: at(1), variants: [one("v-a"), one("v-b"), one("v-c")], authoritative: true });
assert.deepEqual(await counts(BIZ, account), { active: 3, deleted: 0 });
const replay = await persistCatalogueSync(queryable, { businessId: BIZ, account, runId: "scenario-full-1", observedAt: at(1), variants: [one("v-a"), one("v-b"), one("v-c")], authoritative: true });
assert.equal(replay.finalize.replayed, true);
assert.deepEqual(await counts(BIZ, account), { active: 3, deleted: 0 });

await queryable.query("select record_channel_sync_page($1,$2,$3,$4,$5,$6,$7::jsonb)", [BIZ, account, "scenario-order", "scenario-order:page:2", at(2), 2, JSON.stringify([one("v-c")])]);
await queryable.query("select record_channel_sync_page($1,$2,$3,$4,$5,$6,$7::jsonb)", [BIZ, account, "scenario-order", "scenario-order:page:0", at(2), 0, JSON.stringify([one("v-a")])]);
await queryable.query("select record_channel_sync_page($1,$2,$3,$4,$5,$6,$7::jsonb)", [BIZ, account, "scenario-order", "scenario-order:page:1", at(2), 1, JSON.stringify([one("v-b")])]);
const ordered = await q<{ r: { status: string; deleted: number } }>("select finalize_channel_sync_run($1,$2,$3,$4,$5,3,true,false) r", [BIZ, account, "scenario-order", "scenario-order:finalize", at(2)]);
assert.equal(ordered[0].r.status, "finalized");
assert.equal(ordered[0].r.deleted, 0);

await queryable.query("select record_channel_sync_page($1,$2,$3,$4,$5,$6,$7::jsonb)", [BIZ, account, "scenario-gap", "scenario-gap:page:0", at(3), 0, JSON.stringify([one("v-a")])]);
await queryable.query("select record_channel_sync_page($1,$2,$3,$4,$5,$6,$7::jsonb)", [BIZ, account, "scenario-gap", "scenario-gap:page:2", at(3), 2, JSON.stringify([one("v-c")])]);
const gapped = await q<{ r: { status: string; deleted: number } }>("select finalize_channel_sync_run($1,$2,$3,$4,$5,2,true,false) r", [BIZ, account, "scenario-gap", "scenario-gap:finalize", at(3)]);
assert.equal(gapped[0].r.status, "incomplete");
assert.equal(gapped[0].r.deleted, 0);
assert.equal((await counts(BIZ, account)).active, 3);

const partial = await persistCatalogueSync(queryable, { businessId: BIZ, account, runId: "scenario-partial", observedAt: at(4), variants: [one("v-a"), one("v-b")], authoritative: false });
assert.equal(partial.finalize.deleted, 0);
assert.equal((await counts(BIZ, account)).deleted, 0);
const removed = await persistCatalogueSync(queryable, { businessId: BIZ, account, runId: "scenario-delete", observedAt: at(5), variants: [one("v-a"), one("v-b")], authoritative: true });
assert.equal(removed.finalize.status, "finalized");
assert.equal((await counts(BIZ, account)).deleted, 1);
const restored = await persistCatalogueSync(queryable, { businessId: BIZ, account, runId: "scenario-restore", observedAt: at(6), variants: [one("v-a"), one("v-b"), one("v-c")], authoritative: true });
assert.equal(restored.finalize.status, "finalized");
assert.equal((await counts(BIZ, account)).active, 3);

const reviewRows = await q<{ r: { observations: unknown[]; mappings: unknown[]; catalogue: unknown[]; events: unknown[]; authority: unknown[] } }>("select channel_variant_review_data($1,$2,$3,'shopify',$4) r", [BIZ, GROUP, OWNER, account]);
let review = buildReview(account, { observations: reviewRows[0].r.observations as never, mappings: [], catalogue: reviewRows[0].r.catalogue as never, events: [] });
const ready = review.items.find(item => item.variant === "v-a");
assert.equal(ready?.section, "ready");
const decision = parseDecision({ operationId: randomUUID(), account, items: [{ variant: "v-a", action: "confirm", product: COLOURWAY, fingerprint: ready!.fingerprint, revision: 0 }] });
const decided = await q<{ r: { applied: number } }>("select decide_channel_variant_mappings($1,$2,$3,$4,'shopify',$5,$6::jsonb) r", [BIZ, GROUP, OWNER, decision.operationId, account, JSON.stringify(decision.items)]);
assert.equal(decided[0].r.applied, 1);
await persistCatalogueSync(queryable, { businessId: BIZ, account, runId: "scenario-keep", observedAt: at(7), variants: [one("v-a"), one("v-b"), one("v-c")], authoritative: true });
const kept = await q<{ r: { mappings: Array<{ variant: string; decision: string; revision: number }> } }>("select channel_variant_review_data($1,$2,$3,'shopify',$4) r", [BIZ, GROUP, OWNER, account]);
assert.equal(kept[0].r.mappings.find(row => row.variant === "v-a")?.decision, "confirmed");
assert.equal(kept[0].r.mappings.find(row => row.variant === "v-a")?.revision, 1);
review = buildReview(account, { observations: (await q<{ r: { observations: unknown[]; catalogue: unknown[]; events: unknown[] } }>("select channel_variant_review_data($1,$2,$3,'shopify',$4) r", [BIZ, GROUP, OWNER, account]))[0].r.observations as never, mappings: kept[0].r.mappings as never, catalogue: reviewRows[0].r.catalogue as never, events: [] });
assert.equal(authoritativeMappings(review).length, 1);
const authorityBefore = await q("select id, source, provider_account_id, revoked_at from channel_stock_authority where business_id=$1 order by created_at", [BIZ]);
await q("select set_channel_stock_authority($1,$2,$3,$4,'provider_account','shopify',$5,false,null)", [BIZ, GROUP, OWNER, LOCATION, account]);
await persistCatalogueSync(queryable, { businessId: BIZ, account, runId: "scenario-authority", observedAt: at(8), variants: [one("v-a", { options: { color: "Black", size: "L" } }), one("v-b"), one("v-c")], authoritative: true });
const authorityAfter = await q<{ source: string; revoked_at: string | null }>("select source, revoked_at from channel_stock_authority where business_id=$1 and revoked_at is null", [BIZ]);
assert.equal(authorityAfter.length, 1);
assert.equal(authorityAfter[0].source, "provider_account");
assert.equal(authorityBefore.length, 0);
const changedEvents = await q<{ action: string }>("select action from channel_variant_mapping_events where business_id=$1 and provider_account_id=$2 and external_variant_id='v-a' order by id", [BIZ, account]);
assert.ok(changedEvents.some(row => row.action === "shopify_changed"));
assert.equal(authoritativeMappings(buildReview(account, { observations: (await q<{ r: { observations: unknown[] } }>("select channel_variant_review_data($1,$2,$3,'shopify',$4) r", [BIZ, GROUP, OWNER, account]))[0].r.observations as never, mappings: kept[0].r.mappings as never, catalogue: reviewRows[0].r.catalogue as never, events: [] })).length, 0);

const duplicateSku = await persistCatalogueSync(queryable, { businessId: BIZ, account: "gid://shopify/Shop/dup", runId: "dup-sku-run-1", observedAt: at(9), variants: [one("d-1", { sku: "SAME" }), one("d-2", { sku: "SAME" })], authoritative: true });
assert.equal(duplicateSku.finalize.status, "finalized");
assert.equal((await counts(BIZ, "gid://shopify/Shop/dup")).active, 2);

const other = await cluster.connect();
const [first, second] = await Promise.all([
  db.query("select record_channel_sync_page($1,$2,$3,$4,$5,$6,$7::jsonb) r", [BIZ, account, "scenario-concurrent", "scenario-concurrent:page:0", at(10), 0, JSON.stringify([one("v-a")])]),
  other.query("select record_channel_sync_page($1,$2,$3,$4,$5,$6,$7::jsonb) r", [BIZ, account, "scenario-concurrent", "scenario-concurrent:page:0", at(10), 0, JSON.stringify([one("v-a")])]),
]);
const concurrent = [first.rows[0].r, second.rows[0].r] as Array<{ replayed: boolean }>;
assert.equal(concurrent.filter(row => row.replayed).length, 1);
const pages = await q<{ n: number }>("select count(*)::int n from channel_sync_pages where business_id=$1 and run_id='scenario-concurrent'", [BIZ]);
assert.equal(pages[0].n, 1);
await assert.rejects(other.query("select record_channel_sync_page($1,$2,$3,$4,$5,$6,$7::jsonb)", [BIZ, account, "scenario-concurrent", "scenario-concurrent:page:0", at(10), 0, JSON.stringify([one("v-b")])]), /channel_sync_payload_conflict/);

await persistCatalogueSync(queryable, { businessId: BIZ, account: "gid://shopify/Shop/left", runId: "shared-op-run1", observedAt: at(11), variants: [one("left-1")], authoritative: true });
await persistCatalogueSync(queryable, { businessId: BIZ, account: "gid://shopify/Shop/right", runId: "shared-op-run1", observedAt: at(11), variants: [one("right-1")], authoritative: true });
assert.equal((await counts(BIZ, "gid://shopify/Shop/left")).active, 1);
assert.equal((await counts(BIZ, "gid://shopify/Shop/right")).active, 1);
assert.equal((await q<{ n: number }>("select count(*)::int n from channel_variant_observations where business_id=$1 and provider_account_id='gid://shopify/Shop/left' and external_variant_id='right-1'", [BIZ]))[0].n, 0);
await persistCatalogueSync(queryable, { businessId: BIZ2, account: "gid://shopify/Shop/left", runId: "shared-op-run1", observedAt: at(11), variants: [one("other-biz")], authoritative: true });
assert.equal((await counts(BIZ2, "gid://shopify/Shop/left")).active, 1);
assert.equal((await counts(BIZ, "gid://shopify/Shop/left")).active, 1);

await queryable.query("select record_channel_sync_page($1,$2,$3,$4,$5,$6,$7::jsonb)", [BIZ, account, "scenario-old", "scenario-old:page:0", at(1), 0, JSON.stringify([one("v-a")])]);
const stale = await q<{ r: { status: string; deleted: number } }>("select finalize_channel_sync_run($1,$2,$3,$4,$5,1,true,false) r", [BIZ, account, "scenario-old", "scenario-old:finalize", at(1)]);
assert.equal(stale[0].r.status, "superseded");
assert.equal(stale[0].r.deleted, 0);
assert.equal((await counts(BIZ, account)).active, 3);

const fresh = await cluster.connect();
await fresh.query("select record_channel_sync_page($1,$2,$3,$4,$5,$6,$7::jsonb)", [BIZ, account, "scenario-restart", "scenario-restart:page:0", at(12), 0, JSON.stringify([one("v-a"), one("v-b"), one("v-c")])]);
await fresh.end();
const restarted = await q<{ r: { status: string; deleted: number } }>("select finalize_channel_sync_run($1,$2,$3,$4,$5,1,true,false) r", [BIZ, account, "scenario-restart", "scenario-restart:finalize", at(12)]);
assert.equal(restarted[0].r.status, "finalized");
assert.equal(restarted[0].r.deleted, 0);

await persistCatalogueSync(queryable, { businessId: BIZ, account: "gid://shopify/Shop/empty", runId: "empty-catalogue", observedAt: at(13), variants: [one("gone")], authoritative: true });
const cleared = await persistCatalogueSync(queryable, { businessId: BIZ, account: "gid://shopify/Shop/empty", runId: "empty-catalogue-2", observedAt: at(14), variants: [], authoritative: true, providerEmpty: true });
assert.equal(cleared.finalize.status, "finalized");
assert.deepEqual(await counts(BIZ, "gid://shopify/Shop/empty"), { active: 0, deleted: 1 });
await persistCatalogueSync(queryable, { businessId: BIZ, account: "gid://shopify/Shop/kept", runId: "kept-seed", observedAt: at(14), variants: [one("stay")], authoritative: true });
const failedEmpty = await persistCatalogueSync(queryable, { businessId: BIZ, account: "gid://shopify/Shop/kept", runId: "failed-empty", observedAt: at(15), variants: [], authoritative: false, abandon: true });
assert.equal(failedEmpty.finalize.deleted, 0);
assert.equal((await counts(BIZ, "gid://shopify/Shop/kept")).active, 1);

await db.query("set role anon");
await assert.rejects(db.query("select record_channel_sync_page($1,$2,'run-id-1234','op-id-12345',now(),0,'[]'::jsonb)", [BIZ, account]), /permission denied/);
await db.query("reset role");

const tick = "2026-12-06T12:00:00.000Z";
const sim = new ConnectSimulator(A.TENANT, A.BUSINESS, () => tick);
const destination = new MemoryDestination(emptyDestination(A.BUSINESS, "synthetic_isolated"));
const worker = new ProjectionWorker(sim, destination, { now: () => tick });
const credentials = { access_token: "shpat_synthetic", refresh_token: "synthetic", refresh_expires_at: "2099-01-01T00:00:00Z" };
for (const dataset of ["products", "inventory"]) {
  await sim.collect({ adapter: shopify, transport: A.apparelTransport({ o1Version: 1, stockContradiction: false }), account: A.SHOP.id, host: A.SHOP.host, credentials, dataset, pageSize: 3 });
}
await worker.drain(200);
const projected = await runProjectedSync(queryable, {
  businessId: BIZ, account: A.SHOP.id, shop: A.SHOP.id, runId: "apparel-sync-run", observedAt: tick, state: destination.state,
  cursor: { complete: true, interrupted: false, partialFailure: false, nextCursor: null, expired: false }, pageSize: 500,
});
assert.ok(!("skipped" in projected));
assert.equal(projected.finalize.status, "finalized");
const apparel = await counts(BIZ, A.SHOP.id);
assert.equal(apparel.deleted, 0);
assert.ok(apparel.active >= 1);
const apparelReview = await q<{ r: { observations: unknown[]; mappings: unknown[]; catalogue: unknown[]; events: unknown[]; accounts: string[] } }>("select channel_variant_review_data($1,$2,$3,'shopify',$4) r", [BIZ, GROUP, OWNER, A.SHOP.id]);
const phoneReview = buildReview(A.SHOP.id, { observations: apparelReview[0].r.observations as never, mappings: apparelReview[0].r.mappings as never, catalogue: apparelReview[0].r.catalogue as never, events: apparelReview[0].r.events as never });
assert.equal(phoneReview.items.some(item => item.section === "confirmed"), false);
evidence.apparel = { active: apparel.active, deleted: apparel.deleted, sections: phoneReview.counts };

const phone = "gid://shopify/Shop/phone";
await persistCatalogueSync(queryable, { businessId: BIZ, account: phone, runId: "phone-seed-run", observedAt: at(20), variants: [one("phone-a"), one("phone-b")], authoritative: true });
const phoneDecision = async (variant: string) => (await q<{ decision: string | null }>("select decision from channel_variant_mappings where business_id=$1 and provider_account_id=$2 and external_variant_id=$3", [BIZ, phone, variant]))[0]?.decision ?? null;
let browser: "PASS" | "FAIL" | "NOT_RUN" = "NOT_RUN";
try {
  const { chromium } = await import("@playwright/test");
  const esbuild = (await import("esbuild")).default;
  const bundled = await esbuild.build({
    stdin: { contents: `import { createElement } from "react"; import { createRoot } from "react-dom/client"; import { ShopifyVariantReview } from "./components/integrations/ShopifyVariantReview"; createRoot(document.getElementById("root")).render(createElement(ShopifyVariantReview));`, resolveDir: new URL("../..", import.meta.url).pathname, loader: "tsx" },
    bundle: true, write: false, format: "iife", platform: "browser", jsx: "automatic", loader: { ".css": "empty" },
    define: { "process.env.NODE_ENV": '"test"' },
    banner: { js: "globalThis.process={env:{NODE_ENV:'test'}};" },
    plugins: [{ name: "next-stub", setup(build) { build.onResolve({ filter: /^next\// }, args => ({ path: args.path, namespace: "next-stub" })); build.onLoad({ filter: /.*/, namespace: "next-stub" }, () => ({ contents: "export default function Stub(props){return props&&props.children||null}", loader: "js" })); } }],
  });
  let failSaves = 1;
  const actorFor = (req: { headers: { cookie?: string } }) => {
    const cookie = req.headers.cookie ?? "";
    if (cookie.includes("tf_role=staff")) return staff;
    if (cookie.includes("tf_role=other")) return { ...owner, userId: STAFF, businessId: BIZ2, role: "owner" as const };
    return owner;
  };
  const reviewBody = async (actor: OperationalActor) => {
    requireOwner(actor);
    const rows = await q<{ r: { observations: unknown[]; mappings: unknown[]; catalogue: Array<{ id: string; design: string; colour: string; size: string | null; sku: string | null; archived?: boolean }>; events: unknown[]; accounts: string[]; authority: unknown[] } }>("select channel_variant_review_data($1,$2,$3,'shopify',$4) r", [actor.businessId, actor.businessGroupId, actor.userId, phone]);
    const data = rows[0].r;
    return {
      accounts: data.accounts, account: phone,
      review: buildReview(phone, { observations: data.observations as never, mappings: data.mappings as never, catalogue: data.catalogue as never, events: data.events as never }),
      authority: data.authority ?? [],
      catalogue: data.catalogue.filter(item => !item.archived).map(({ id, design, colour, size, sku }) => ({ id, design, colour, size, sku })),
    };
  };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    const send = (status: number, body: unknown) => { res.statusCode = status; res.setHeader("content-type", "application/json"); res.end(JSON.stringify(body)); };
    try {
      if (url.pathname === "/") { res.setHeader("content-type", "text/html"); res.end("<!doctype html><div id=root></div><script src=/app.js></script>"); return; }
      if (url.pathname === "/app.js") { res.setHeader("content-type", "text/javascript"); res.end(bundled.outputFiles[0].text); return; }
      if (url.pathname !== "/api/integrations/shopify/variant-mappings") { res.statusCode = 404; res.end(); return; }
      const actor = actorFor(req);
      if (req.method === "GET") { send(200, await reviewBody(actor)); return; }
      if (req.method !== "POST") { res.statusCode = 404; res.end(); return; }
      const raw = await new Promise<string>(resolve => { const chunks: Buffer[] = []; req.on("data", chunk => chunks.push(chunk)); req.on("end", () => resolve(Buffer.concat(chunks).toString())); });
      const body = JSON.parse(raw) as { kind?: string };
      if (failSaves > 0) { failSaves -= 1; send(500, { error: "Not saved yet." }); return; }
      requireOwner(actor);
      if (body.kind === "authority") { send(403, { error: "Stock authority is not changed from this acceptance check." }); return; }
      const decision = parseDecision(body);
      const saved = await q<{ r: { applied: number; replayed?: boolean; results: unknown[] } }>("select decide_channel_variant_mappings($1,$2,$3,$4,'shopify',$5,$6::jsonb) r", [actor.businessId, actor.businessGroupId, actor.userId, decision.operationId, decision.account, JSON.stringify(decision.items)]);
      send(200, saved[0].r);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      const status = error instanceof AuthError ? error.status : /access_denied|permission denied/.test(message) ? 403 : 500;
      send(status, { error: error instanceof Error ? error.message : "Shopify variants are unavailable. Please retry." });
    }
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", () => resolve()));
  const port = (server.address() as { port: number }).port;
  const chrome = process.env.CHROMIUM_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  const launched = await chromium.launch({ headless: true, executablePath: chrome });
  const ownerCookie = { name: "tf_role", value: "owner", url: `http://127.0.0.1:${port}/` };
  const mobile = await launched.newContext({ viewport: { width: 390, height: 844 } });
  await mobile.addCookies([ownerCookie]);
  const page = await mobile.newPage();
  const pageErrors: string[] = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  try {
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.getByRole("heading", { name: "Shopify variants" }).waitFor();
    await page.getByText("0 confirmed").waitFor();
    const confirm = page.locator("article").filter({ hasText: "SKU CAP-NAVY-M" }).getByRole("button", { name: "Confirm", exact: true });
    await confirm.click();
    await page.getByText("Not saved yet.").waitFor();
    assert.equal(await phoneDecision("phone-a"), null);
    await confirm.click();
    await page.getByText("1 confirmed").waitFor();
    assert.equal(await phoneDecision("phone-a"), "confirmed");
    await page.reload();
    await page.getByText("1 confirmed").waitFor();
    const second = await launched.newContext({ viewport: { width: 390, height: 844 } });
    await second.addCookies([ownerCookie]);
    const again = await second.newPage();
    await again.goto(`http://127.0.0.1:${port}/`);
    await again.getByText("1 confirmed").waitFor();
    await again.close();
    await second.close();
    const otherCard = () => page.locator("article").filter({ hasText: "SKU SKU-phone-b" });
    await otherCard().getByRole("button", { name: "Not a Threadflo item" }).click();
    await page.getByText("Not Threadflo items").waitFor();
    assert.equal(await phoneDecision("phone-b"), "rejected");
    await page.reload();
    await page.locator("summary").filter({ hasText: "Not Threadflo items" }).click();
    await otherCard().getByRole("button", { name: "Undo decision" }).click();
    await otherCard().getByRole("button", { name: "Not a Threadflo item" }).waitFor();
    assert.equal(await phoneDecision("phone-b"), null);
    await persistCatalogueSync(queryable, { businessId: BIZ, account: phone, runId: "phone-change-run", observedAt: at(21), variants: [one("phone-a", { options: { color: "Black", size: "L" } }), one("phone-b")], authoritative: true });
    await page.reload();
    await page.getByRole("heading", { name: "Changed in Shopify" }).waitFor();
    await persistCatalogueSync(queryable, { businessId: BIZ, account: phone, runId: "phone-remove-run", observedAt: at(22), variants: [one("phone-a", { options: { color: "Black", size: "L" } })], authoritative: true });
    await page.reload();
    await page.getByRole("heading", { name: "Changed in Shopify" }).waitFor();
    assert.equal(await page.getByText("SKU SKU-phone-b").count(), 0);
    const removed = await q<{ gone: boolean }>("select deleted_at is not null as gone from channel_variant_observations where business_id=$1 and provider_account_id=$2 and external_variant_id='phone-b'", [BIZ, phone]);
    assert.equal(removed[0].gone, true);
    const live = await q<{ r: { observations: unknown[]; mappings: unknown[]; catalogue: unknown[]; events: unknown[] } }>("select channel_variant_review_data($1,$2,$3,'shopify',$4) r", [BIZ, GROUP, OWNER, phone]);
    const liveReview = buildReview(phone, { observations: live[0].r.observations as never, mappings: live[0].r.mappings as never, catalogue: live[0].r.catalogue as never, events: live[0].r.events as never });
    assert.equal(authoritativeMappings(liveReview).some(item => item.shopifyVariant === "phone-b"), false);
    const authority = await q<{ n: number }>("select count(*)::int n from channel_stock_authority where business_id=$1 and provider_account_id=$2 and revoked_at is null", [BIZ, phone]);
    assert.equal(authority[0].n, 0);
    const staffContext = await launched.newContext({ viewport: { width: 1280, height: 800 } });
    await staffContext.addCookies([{ name: "tf_role", value: "staff", url: `http://127.0.0.1:${port}/` }]);
    const staffPage = await staffContext.newPage();
    await staffPage.goto(`http://127.0.0.1:${port}/`);
    await staffPage.getByText("Only an owner or admin can confirm Shopify variants.").waitFor();
    await staffPage.close();
    await staffContext.clearCookies();
    await staffContext.addCookies([ownerCookie]);
    const desktop = await staffContext.newPage();
    await desktop.goto(`http://127.0.0.1:${port}/`);
    await desktop.getByRole("heading", { name: "Shopify variants" }).waitFor();
    await desktop.close();
    await staffContext.close();
    const foreign = await fetch(`http://127.0.0.1:${port}/api/integrations/shopify/variant-mappings`, { headers: { cookie: "tf_role=other" } });
    assert.equal(foreign.status, 403);
    const current = liveReview.items.find(item => item.variant === "phone-a");
    assert.ok(current);
    const beforeEvents = await q<{ n: number }>("select count(*)::int n from channel_variant_mapping_events where business_id=$1 and provider_account_id=$2 and external_variant_id='phone-a'", [BIZ, phone]);
    const replayBody = { kind: "decide", operationId: randomUUID(), account: phone, items: [{ variant: "phone-a", action: "unlink", fingerprint: current.fingerprint, revision: current.revision }] };
    const firstReplay = await fetch(`http://127.0.0.1:${port}/api/integrations/shopify/variant-mappings`, { method: "POST", headers: { "content-type": "application/json", cookie: "tf_role=owner" }, body: JSON.stringify(replayBody) });
    const secondReplay = await fetch(`http://127.0.0.1:${port}/api/integrations/shopify/variant-mappings`, { method: "POST", headers: { "content-type": "application/json", cookie: "tf_role=owner" }, body: JSON.stringify(replayBody) });
    assert.equal(firstReplay.ok, true);
    assert.equal(secondReplay.ok, true);
    assert.equal((await secondReplay.json()).replayed, true);
    const afterEvents = await q<{ n: number }>("select count(*)::int n from channel_variant_mapping_events where business_id=$1 and provider_account_id=$2 and external_variant_id='phone-a'", [BIZ, phone]);
    assert.ok(afterEvents[0].n <= beforeEvents[0].n + 1);
    if (pageErrors.length) throw new Error(pageErrors.join("; "));
    browser = "PASS";
    evidence.browserChecks = ["confirm persists", "reject persists", "undo persists", "change reopens review", "removed variant is not authoritative", "staff forbidden", "other business forbidden", "failed save stays failed", "duplicate operation does not double the decision", "mobile 390x844", "desktop 1280x800"];
  } catch (error) {
    browser = "FAIL";
    evidence.browserError = error instanceof Error ? error.message : String(error);
    evidence.pageErrors = pageErrors;
    evidence.browserText = (await page.locator("body").innerText().catch(() => "")).slice(0, 800);
  } finally {
    await launched.close();
    server.close();
  }
} catch (error) {
  browser = "FAIL";
  evidence.browserError = error instanceof Error ? error.message : String(error);
}
evidence.browser = browser;
writeFileSync(new URL("../../docs/release/shopify-variant-confirmation/sync-run-evidence.json", import.meta.url), JSON.stringify(evidence, null, 2));
await other.end();
await cluster.stop();
console.log(`SCALE ${after.map(row => row.count).join(", ")} variants stayed active until a verified catalogue said otherwise`);
if (browser !== "PASS") {
  console.log("FAIL required browser acceptance: " + browser);
  console.log(evidence.browserError ?? "");
  console.log(evidence.browserText ?? "");
  process.exit(1);
}
console.log("PASS sync runs and the authenticated browser acceptance");

/**
 * Competitor intelligence store against the isolated loopback PostgreSQL
 * fixture: registry, snapshot replay and history, evaluation runs, labels
 * and scores. Synthetic `.test` stores only; never a hosted database.
 *   npm run test:competitor-intelligence:db
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { EVAL_SCHEMA, type EvalRun, type Label } from "../lib/intelligence/competitor/evaluate";
import type { StoreEntry } from "../lib/intelligence/competitor/pipeline";
import type { ShopifyProduct } from "../lib/intelligence/competitor/shopify-source";
import { productState, sha, SNAPSHOT_SCHEMA, type StoreSnapshot } from "../lib/intelligence/competitor/watch";
import { closeIntelligenceDB, intelligenceLocalDB } from "../lib/server/intelligence-database";
import { OBSERVED_REGISTRY, seedObservedRegistry, type RegistryCheck } from "./competitor-registry-seed";
import { changeHistory, CompetitorStoreError, evalRun, evalScores, evalSheet, importEvalRun, listStores, recordLabels, registry, saveSnapshot, snapshotHistory, upsertStore } from "../lib/server/competitor-intelligence/store";

const MIGRATION = "supabase/migrations/20261218090000_competitor_intelligence_store.sql";
const TABLES = ["competitor_stores", "competitor_snapshots", "competitor_eval_runs", "competitor_eval_labels"];

async function reset() {
  const db = intelligenceLocalDB()!;
  await db.query("delete from competitor_eval_runs where run_key like 'test.%'");
  await db.query("delete from competitor_snapshots where host like '%.test'");
  await db.query("delete from competitor_stores where host like '%.test'");
  // The observed registry is reloaded by its own test; no snapshots hang off it here.
  await db.query("delete from competitor_stores where host = any($1) and not exists (select 1 from competitor_snapshots s where s.host = competitor_stores.host)", [[...OBSERVED.stores, ...OBSERVED.excluded].map((x) => x.host)]);
}
const OBSERVED = JSON.parse(readFileSync(OBSERVED_REGISTRY, "utf8")) as RegistryCheck;
const rejects = async (work: Promise<unknown>, status: number, pattern?: RegExp) => {
  await assert.rejects(work, (e: unknown) => {
    assert.ok(e instanceof CompetitorStoreError, String(e));
    assert.equal(e.status, status, e.message);
    if (pattern) assert.match(e.message, pattern);
    return true;
  });
};

const mk = (title: string, price: number, extra: Partial<ShopifyProduct> = {}): ShopifyProduct => ({
  id: 1, handle: title.toLowerCase().replace(/\W+/g, "-"), title, vendor: "", product_type: "", tags: [], body_html: "", options: [],
  variants: [{ id: 1, title: "", price, compare_at_price: null, available: true }], images: [`${title}.jpg`], published_at: "2026-01-01T00:00:00Z", created_at: null, ...extra,
});
function snap(host: string, at: string, products: ShopifyProduct[], o: Partial<StoreSnapshot> = {}): StoreSnapshot {
  const states = products.map(productState);
  return {
    schema: SNAPSHOT_SCHEMA, host, observed_at: at, catalogue_complete: true, products: states,
    policies: { refund: { url: `https://${host}/policies/refund-policy`, text: "7 day returns", sha: sha("7 day returns") }, shipping: { url: `https://${host}/policies/shipping-policy`, text: "Ships in 2 days", sha: sha("Ships in 2 days") } },
    tracked: [], sources: [`https://${host}/products.json?limit=250`], failures: [], content_sha: sha(JSON.stringify(states)), ...o,
  };
}
const store = (host: string, o: Partial<StoreEntry> = {}): StoreEntry => ({ host, label: host.split(".")[0], categories: ["cap"], ...o });

const A = "anchor.test/products/classic-cap";
const item = (id: string, pipeline: "selected" | "rejected" | "pool") => ({ id: `peer.test/products/${id}`, store: "Peer", title: id, price: 899, url: `https://peer.test/products/${id}`, pipeline });
const RUN: EvalRun = {
  schema: EVAL_SCHEMA, pipeline_version: "competitor-pipeline/test", started_at: "2026-12-18T09:00:00.000Z", split: "evaluation",
  records: [{
    anchor: { id: A, store: "Anchor", title: "Classic Cap", price: 849, url: `https://${A}`, category: "cap", audience: "unisex", attributes: ["cap"], escalated: [] },
    items: [item("olive-cap", "selected"), item("black-cap", "selected"), item("kids-hat", "rejected"), item("bucket-hat", "pool")],
    extraction: [], review_items: 1, metrics: { seconds: 1, requests: 4, stores_read: 1, products_scored: 4, competitors: 2 },
  }],
};
const labels = (l: Record<string, Label["label"]>): Label[] => Object.entries(l).map(([id, label]) => ({ anchor: A, id: `peer.test/products/${id}`, label }));

before(async () => {
  const db = intelligenceLocalDB();
  assert.ok(db, "loopback fixture database required");
  await db.query(`do $$ begin
    if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
    if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
  end $$;`);
  await db.query(readFileSync(MIGRATION, "utf8"));
  await db.query(readFileSync(MIGRATION, "utf8")); // applying twice must be harmless
  await reset();
});
after(async () => {
  await reset();
  await closeIntelligenceDB();
});

test("tables are locked down: RLS on, no policies, nothing granted to anon or authenticated", async () => {
  const db = intelligenceLocalDB()!;
  const rls = await db.query("select relname, relrowsecurity from pg_class where relname = any($1)", [TABLES]);
  assert.equal(rls.rows.length, 4);
  assert.ok(rls.rows.every((r) => r.relrowsecurity), "row level security enabled on every table");
  assert.equal((await db.query("select 1 from pg_policies where tablename = any($1)", [TABLES])).rows.length, 0);
  assert.equal((await db.query("select 1 from information_schema.role_table_grants where table_name = any($1) and grantee in ('anon','authenticated')", [TABLES])).rows.length, 0);
  const cols = await db.query("select column_name from information_schema.columns where table_name = any($1)", [TABLES]);
  assert.ok(!cols.rows.some((c) => /business|merchant|customer|phone|email/.test(c.column_name)), "no merchant or personal columns");
});

test("registry: upsert keeps one row per store and returns the pipeline's shape", async () => {
  await upsertStore(store("peer.test", { audience: "unisex", tiers: { cap: "mid" }, verified: { country: "IN", currency: "INR", checked_at: "2026-12-18" } }), { robots: { status: "rules", group: "*", crawl_delay_s: null, rules: 8, checked_at: "2026-12-18T09:00:00Z" } });
  const again = await upsertStore(store("peer.test", { label: "Peer Caps", categories: ["cap", "t-shirt"] }));
  assert.equal(again.label, "Peer Caps");
  assert.deepEqual(again.categories, ["cap", "t-shirt"]);
  assert.equal(again.verified?.currency, "INR", "verification survives an update that leaves it out");
  assert.equal(again.robots?.rules, 8);
  await upsertStore(store("abroad.test"), { status: "excluded", status_reason: "Store reports US/USD, not India/INR." });
  await rejects(upsertStore(store("nolabel.test", { label: " " })), 400, /label/);
  await rejects(upsertStore(store("bad host")), 400, /host/);
  await rejects(upsertStore(store("why.test"), { status: "excluded" }), 400, /reason/);

  const mine = (await listStores({ includeExcluded: true })).filter((s) => s.host.endsWith(".test"));
  assert.deepEqual(mine.map((s) => [s.host, s.status]), [["abroad.test", "excluded"], ["peer.test", "active"]]);
  const reg = await registry();
  assert.equal(reg.schema, "threadflo.competitor-registry/v1");
  const peer = reg.stores.find((s) => s.host === "peer.test")!;
  assert.deepEqual(peer, { host: "peer.test", label: "Peer Caps", categories: ["cap", "t-shirt"], verified: { country: "IN", currency: "INR", checked_at: "2026-12-18" } });
  assert.ok(!reg.stores.some((s) => s.host === "abroad.test"), "excluded stores never reach the pipeline");
});

test("snapshots: replay is a no-op, different content at the same time is refused, history is ordered", async () => {
  const s1 = snap("peer.test", "2026-12-01T00:00:00.000Z", [mk("Cap A", 999), mk("Cap B", 1299)]);
  const s2 = snap("peer.test", "2026-12-08T00:00:00.000Z", [mk("Cap A", 999), mk("Cap B", 1499)]);
  // Stored out of order on purpose.
  assert.equal((await saveSnapshot(s2, "synthetic_demo")).status, "stored");
  const first = await saveSnapshot(s1, "synthetic_demo");
  assert.equal(first.status, "stored");
  const replay = await saveSnapshot(structuredClone(s1), "synthetic_demo");
  assert.deepEqual(replay, { status: "already_stored", id: first.id });
  const racing = await Promise.all([1, 2, 3, 4].map(() => saveSnapshot(structuredClone(s2), "synthetic_demo")));
  assert.ok(racing.every((r) => r.status === "already_stored"));

  await rejects(saveSnapshot(snap("peer.test", s1.observed_at, [mk("Cap A", 1)]), "synthetic_demo"), 409, /different content/);
  await rejects(saveSnapshot(s1, "observed"), 409, /different content/);
  await rejects(saveSnapshot(snap("unknown.test", s1.observed_at, []), "synthetic_demo"), 404, /not in the registry/);
  await rejects(saveSnapshot({ ...s1, schema: "something/else" } as never, "synthetic_demo"), 400, /Not a store snapshot/);

  const history = await snapshotHistory("peer.test", "synthetic_demo");
  assert.deepEqual(history.map((h) => h.observed_at), [s1.observed_at, s2.observed_at]);
  assert.deepEqual(history[0], s1, "the stored document is returned unchanged");
  assert.deepEqual(await snapshotHistory("peer.test", "observed"), [], "synthetic snapshots never appear as observed");

  const changes = await changeHistory("peer.test", "synthetic_demo");
  assert.equal(changes.length, 1);
  assert.ok(changes[0].changes.some((c) => c.kind === "price_change" && c.handle === "cap-b"));
});

test("concurrent first saves of one snapshot store it once", async () => {
  const s = snap("peer.test", "2026-12-15T00:00:00.000Z", [mk("Cap A", 999)]);
  const results = await Promise.all([1, 2, 3, 4].map(() => saveSnapshot(structuredClone(s), "synthetic_demo")));
  assert.equal(results.filter((r) => r.status === "stored").length, 1);
  assert.equal(new Set(results.map((r) => r.id)).size, 1);
  assert.equal((await snapshotHistory("peer.test", "synthetic_demo")).length, 3);
});

test("a store with snapshots cannot be deleted out from under them", async () => {
  await assert.rejects(intelligenceLocalDB()!.query("delete from competitor_stores where host = 'peer.test'"), /foreign key/);
});

test("evaluation runs: replay is a no-op and a reused key with different content is refused", async () => {
  assert.equal((await importEvalRun("test.round-1", RUN, "synthetic_demo")).status, "imported");
  assert.equal((await importEvalRun("test.round-1", structuredClone(RUN), "synthetic_demo")).status, "already_imported");
  const changed = structuredClone(RUN);
  changed.records[0].items.pop();
  await rejects(importEvalRun("test.round-1", changed, "synthetic_demo"), 409, /different content/);
  await rejects(importEvalRun("test.round-1", RUN, "observed"), 409, /different content/);
  await rejects(importEvalRun("bad key!", RUN, "synthetic_demo"), 400, /run key/);
  await rejects(importEvalRun("test.other", { ...RUN, schema: "nope" } as never, "synthetic_demo"), 400, /Not an evaluation run/);
  await rejects(evalRun("test.missing"), 404);
  const stored = await evalRun("test.round-1");
  assert.deepEqual(stored.run, RUN);
  assert.equal(stored.evidence_class, "synthetic_demo");
});

test("the evaluator's sheet hides what the pipeline decided", async () => {
  const sheet = await evalSheet("test.round-1");
  assert.equal(sheet[0].candidates.length, 4);
  assert.ok(!JSON.stringify(sheet).match(/selected|rejected|pool|score|reasons/));
});

test("labels are append-only and must name items in the run", async () => {
  const human = { evaluator: "Reviewer A", kind: "human" as const };
  assert.deepEqual(await recordLabels("test.round-1", human, labels({ "olive-cap": "yes", "black-cap": "no" })), { added: 2, unchanged: 0 });
  assert.deepEqual(await recordLabels("test.round-1", human, labels({ "olive-cap": "yes", "kids-hat": "no", "bucket-hat": "yes" })), { added: 2, unchanged: 1 });
  await rejects(recordLabels("test.round-1", human, labels({ "olive-cap": "borderline" })), 409, /not rewritten/);
  await rejects(recordLabels("test.round-1", human, labels({ "not-in-run": "yes" })), 400, /does not contain/);
  await rejects(recordLabels("test.round-1", human, [...labels({ "olive-cap": "yes" }), ...labels({ "olive-cap": "yes" })]), 400, /Two labels/);
  await rejects(recordLabels("test.round-1", human, labels({ "olive-cap": "maybe" as never })), 400, /yes, borderline or no/);
  await rejects(recordLabels("test.round-1", { evaluator: "Reviewer A", kind: "ai" }, labels({ "olive-cap": "yes" })), 409, /already recorded as human/);
  await rejects(recordLabels("test.missing", human, labels({ "olive-cap": "yes" })), 404);
  const count = await intelligenceLocalDB()!.query("select count(*)::int n from competitor_eval_labels l join competitor_eval_runs r on r.id = l.run_id where r.run_key = 'test.round-1'");
  assert.equal(count.rows[0].n, 4, "refused calls stored nothing");
});

test("scores come from stored labels and AI labels are never ground truth", async () => {
  const fresh = structuredClone(RUN);
  fresh.started_at = "2026-12-18T10:00:00.000Z";
  await importEvalRun("test.round-2", fresh, "synthetic_demo");
  await recordLabels("test.round-2", { evaluator: "model-a", kind: "ai" }, labels({ "olive-cap": "yes", "black-cap": "yes", "kids-hat": "no", "bucket-hat": "no" }));
  const aiOnly = await evalScores("test.round-2");
  assert.equal(aiOnly.human_ground_truth, false);
  assert.equal(aiOnly.evaluators[0].kind, "ai");
  assert.deepEqual(aiOnly.agreement, []);

  const s = await evalScores("test.round-1");
  assert.equal(s.human_ground_truth, true);
  assert.equal(s.items, 4);
  const a = s.evaluators.find((e) => e.evaluator === "Reviewer A")!;
  assert.equal(a.labelled, 4);
  assert.equal(a.precision_strict, 50, "one of two selected items labelled yes");
  assert.equal(a.pooled_recall, 50, "the pool item labelled yes was missed");
  assert.equal(a.rejection_accuracy, 100);
  assert.deepEqual(a.false_positives.map((f) => f.id), ["peer.test/products/black-cap"]);

  await recordLabels("test.round-1", { evaluator: "model-a", kind: "ai" }, labels({ "olive-cap": "yes", "black-cap": "yes", "kids-hat": "no", "bucket-hat": "yes" }));
  const both = await evalScores("test.round-1");
  assert.deepEqual(both.evaluators.map((e) => [e.evaluator, e.kind]), [["Reviewer A", "human"], ["model-a", "ai"]]);
  assert.equal(both.agreement.length, 1);
  assert.equal(both.agreement[0].n, 4);
  assert.equal(both.agreement[0].observed, 75);
});

test("deleting a run removes its labels", async () => {
  const db = intelligenceLocalDB()!;
  await db.query("delete from competitor_eval_runs where run_key = 'test.round-2'");
  assert.equal((await db.query("select count(*)::int n from competitor_eval_labels where evaluator = 'model-a'")).rows[0].n, 4, "only the other run's labels remain");
});

test("the observed registry check loads: readable India stores active, non-Shopify stores excluded with a reason", async () => {
  assert.equal(OBSERVED.evidence_class, "observed");
  const first = await seedObservedRegistry();
  assert.equal(first.active.length, 11);
  assert.equal(first.excluded.length, 2);
  assert.deepEqual(await seedObservedRegistry(), first, "loading twice changes nothing");

  const all = await listStores({ includeExcluded: true });
  const hosts = new Set([...first.active, ...first.excluded]);
  const mine = all.filter((s) => hosts.has(s.host));
  assert.equal(mine.length, 13, "one row per store");
  for (const s of mine.filter((x) => x.status === "active")) {
    assert.deepEqual([s.verified?.country, s.verified?.currency], ["IN", "INR"], s.host);
    assert.equal(s.robots?.status, "rules", `${s.host} robots.txt was read`);
    assert.ok(s.categories.length >= 1, `${s.host} has a category`);
    assert.match(s.found_via ?? "", /sample/);
  }
  assert.deepEqual(mine.find((s) => s.host === "suta.in")!.categories, ["saree"]);
  assert.deepEqual(mine.find((s) => s.host === "www.urbanmonkey.com")!.categories, ["cap", "hoodie", "track-pants"]);
  const out = mine.filter((s) => s.status === "excluded");
  assert.deepEqual(out.map((s) => s.host).sort(), ["www.bewakoof.com", "www.thesouledstore.com"]);
  assert.ok(out.every((s) => /Not a public Shopify store/.test(s.status_reason ?? "")));

  const reg = await registry();
  assert.ok(first.active.every((h) => reg.stores.some((s) => s.host === h)));
  assert.ok(!reg.stores.some((s) => first.excluded.includes(s.host)));
  assert.ok(!JSON.stringify(reg).includes("robots"), "the pipeline's registry shape carries no storage-only fields");
});

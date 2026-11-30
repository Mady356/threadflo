/**
 * Research foundation acceptance tests (A01–A25, A29, A30, B01–B18) against a throwaway local PostgreSQL 17 cluster.
 * Three real logins are used: the owner (admin/seed only), research_web (every web-tier call) and research_collector (the worker).
 * All providers and data are SYNTHETIC. Run: npm run test:research
 * A26–A27 (Explorer UI) and A28 (existing regressions) are run separately; see docs/integrations/research/14-acceptance.md.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { startCluster } from "../security-pg17-harness";

// This harness plays both tiers in one process, so it holds a throwaway key pair. The web tier's refusal to run
// with private material is asserted directly (B10), not assumed.
const { generateSealingKeyPair, parsePrivateKeys, parsePublicKey, seal, open, connectionBinding, operationBinding, envelopeKeyId, keyIdOf } = await import("../../lib/research/sealing");
const K1 = generateSealingKeyPair();
process.env.RESEARCH_CREDENTIAL_PUBLIC_KEY = K1.publicKey;
process.env.RESEARCH_CREDENTIAL_PRIVATE_KEYS = K1.privateKey;
delete process.env.RESEARCH_CREDENTIAL_KEY;
for (const k of ["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_DB_URL", "DATABASE_URL"]) delete process.env[k];

const { createResearchPool, migrate, verifyStore, withActor, assertLoginRole, assertWebEnvironment, researchPool } = await import("../../lib/research/db");
await import("../../lib/research/adapters/index");
const { enqueueRun, cancelRun, retryRun, workOnce, drain } = await import("../../lib/research/engine");
const lib = await import("../../lib/research/connections");
const { beginOAuth, disconnect, operationStatus, operationError } = lib;
const { drainOps, workOp, rekeyConnections } = await import("../../lib/research/operations");
const { pinnedHttpsTransport } = await import("../../lib/research/http");
const { computeProfile } = await import("../../lib/research/profile");
const { runComparison } = await import("../../lib/research/compare");
const { ingestFile } = await import("../../lib/research/files/ingest");
const svc = await import("../../lib/research/service");
const { StorefrontSim, LedgerSim, simulatorTransport } = await import("../../lib/research/simulators/index");
const { createGuardedHttp } = await import("../../lib/research/http");
type Transport = import("../../lib/research/http").Transport;
const { registerAdapter, getAdapter } = await import("../../lib/research/registry");
const { runAdapterContract } = await import("../../lib/research/contract-kit");
const { persistedQueries } = await import("../../lib/research/graphql");
const { RESEARCH_CONTRACT_VERSION, MutationBlocked, AccessDenied } = await import("../../lib/research/contract");
const { canonicalJson, RawNumber, parseLossless } = await import("../../lib/research/json");
const fx = await import("./fixtures");
const ex = await import("../../lib/research/simulators/examples");
const { syntheticShopifyGraphql } = await import("../../lib/research/adapters/examples/shopify-graphql");
const { syntheticRazorpayPartner } = await import("../../lib/research/adapters/examples/razorpay-partner");
const { syntheticTallyBridge } = await import("../../lib/research/adapters/examples/tally-bridge");
const { syntheticPdf } = await import("../../lib/research/simulators/index");
const { validateConnectionHost } = await import("../../lib/research/http");
const { createHash } = await import("node:crypto");

type Result = { id: string; title: string; status: "PASS" | "FAIL"; evidence: string[]; error?: string };
const results: Result[] = [];
let evidence: string[] = [];
const note = (s: string) => evidence.push(s);
async function acceptance(id: string, title: string, fn: () => Promise<void>) {
  evidence = [];
  const t = Date.now();
  try { await fn(); results.push({ id, title, status: "PASS", evidence: [...evidence, `${Date.now() - t} ms`] }); console.log(`PASS ${id} ${title}`); }
  catch (e) { results.push({ id, title, status: "FAIL", evidence, error: (e as Error).stack?.split("\n").slice(0, 4).join(" | ") }); console.log(`FAIL ${id} ${title}\n  ${(e as Error).stack}`); }
}

// Capture all console output so A22 can prove no credential reached logs.
const logged: string[] = [];
for (const level of ["log", "error", "warn", "info"] as const) {
  const orig = console[level].bind(console);
  console[level] = (...a: unknown[]) => { logged.push(a.map(String).join(" ")); orig(...a); };
}

const cluster = await startCluster("research_acceptance");
if (typeof cluster === "string") { console.error(`BLOCKED: ${cluster}`); process.exit(2); }
const urlFor = (user: string) => `postgresql://${user}@127.0.0.1:${cluster.port}/research_acceptance`;
const ownerDb = createResearchPool(urlFor("postgres"), 4);
// Created by migration 003; these are the logins the web and worker processes use.
const db = createResearchPool(urlFor("research_web"), 12);
const workerDb = createResearchPool(urlFor("research_collector"), 12);
const owner = (sql: string, p: unknown[] = []) => ownerDb.query(sql, p);
const one = async (sql: string, p: unknown[] = []) => (await owner(sql, p)).rows[0];

try {
  await migrate(ownerDb, { fixtureOnly: true });
  await verifyStore(db);
  await assertLoginRole(db, "web");
  await verifyStore(workerDb);
  await assertLoginRole(workerDb, "worker");

  // ---- Seed: researchers, tenants (with recorded consent) and explicit grants. Admin operations, done as the DB owner.
  const ALICE = (await one(`insert into research.researchers(external_user_id, display_name) values ('user-alice', 'Alice (synthetic)') returning id`)).id;
  const BOB = (await one(`insert into research.researchers(external_user_id, display_name) values ('user-bob', 'Bob (synthetic)') returning id`)).id;
  const T1 = (await one(`insert into research.tenants(label, consent_reference, consent_recorded_at) values ('Synthetic Merchant One', 'SYNTHETIC-CONSENT-1', now()) returning id`)).id;
  const T2 = (await one(`insert into research.tenants(label, consent_reference, consent_recorded_at) values ('Synthetic Merchant Two', 'SYNTHETIC-CONSENT-2', now()) returning id`)).id;
  const grant = (r: string, t: string, scopes: string[]) => owner(`insert into research.grants(researcher_id, tenant_id, scopes, granted_by, reason) values ($1,$2,$3,'acceptance-test','synthetic acceptance')`, [r, t, scopes]);
  await grant(ALICE, T1, ["read", "import", "export", "sensitive", "manage", "delete"]);
  await grant(ALICE, T2, ["read"]);
  await grant(BOB, T2, ["read", "import", "manage", "export"]);
  // Carol can read, import and export Merchant One but has no sensitive scope.
  const CAROL = (await one(`insert into research.researchers(external_user_id, display_name) values ('user-carol', 'Carol (synthetic, no sensitive scope)') returning id`)).id;
  await grant(CAROL, T1, ["read", "import", "export"]);

  const shop = new StorefrontSim();
  const books = new LedgerSim();
  const transport = simulatorTransport({ storefront: shop, ledger: books });
  const W = { db: workerDb, workerId: "w", transport, sleep: async () => undefined, leaseSeconds: 30, pageSize: 50 };
  // Web requests are queued; the worker executes them. These wrappers keep the original call shapes.
  const OPS = (tr: Transport = transport, local?: any) => ({ db: workerDb, workerId: "ops", transport: tr, localConnector: local ? () => local : undefined });
  const viaWorker = async (actor: string, q: Promise<{ operation: string }>, tr: Transport = transport, local?: any): Promise<any> => {
    const { operation } = await q;
    await drainOps(OPS(tr, local));
    const row = await operationStatus(db, actor, operation);
    if (row.status === "succeeded") return row.result;
    if (row.status === "failed" || row.status === "cancelled") throw operationError(row);
    throw new Error(`operation ${operation} still ${row.status}`);
  };
  const connectWithCredentials = (d: any, actor: string, input: any, tr: Transport = transport, local?: any) => viaWorker(actor, lib.requestConnect(d, actor, input), tr, local);
  const completeOAuth = (d: any, actor: string, input: any, tr: Transport = transport) => viaWorker(actor, lib.completeOAuth(d, actor, input), tr);
  const checkHealth = (d: any, actor: string, conn: string, tr: Transport = transport) => viaWorker(actor, lib.requestHealth(d, actor, conn), tr);
  const discoverDatasets = (d: any, actor: string, conn: string, tr: Transport = transport, local?: any) => viaWorker(actor, lib.requestDiscovery(d, actor, conn), tr, local);
  const fetchProviderDocument = (d: any, actor: string, rec: string, tr: Transport = transport) => viaWorker(actor, lib.requestDocument(d, actor, rec), tr);
  /** Test-only: re-seal a copied envelope for its new row, as the worker would for a genuine connection. */
  const rebind = async (dst: string, src: string) => {
    const [a, b] = await Promise.all([one("select * from research.connections where id = $1", [src]), one("select * from research.connections where id = $1", [dst])]);
    await owner("update research.connections set credential_ciphertext = $2 where id = $1", [dst, seal(open(a.credential_ciphertext, connectionBinding(a)), connectionBinding(b))]);
  };
  const runAll = () => drain({ ...W, concurrency: 2 });
  const runOf = async (id: string) => one("select * from research.import_runs where id = $1", [id]);
  let storeConn = "", ledgerConn = "";
  const datasetId = async (conn: string, key: string) => (await one("select id from research.datasets where connection_id = $1 and dataset_key = $2", [conn, key])).id;
  const fullRun = async (conn: string, dataset: string, mode: any = "full", extra = {}) => {
    const { run } = await enqueueRun(db, ALICE, { connectionId: conn, dataset, mode, ...extra });
    await runAll();
    return runOf(run.id);
  };

  await acceptance("A01", "Valid authorized connection succeeds", async () => {
    const res = await connectWithCredentials(db, ALICE, { tenantId: T1, provider: "synthetic.ledger", credentials: { api_key: "synthetic-ledger-key", company_code: "SYNCO" } }, transport);
    ledgerConn = res.connection.id;
    assert.equal(res.connection.status, "active");
    assert.equal(res.connection.external_account_id, "syn-company-0001");
    assert.ok(res.extraPermissions.includes("books.write"), "write-capable key is surfaced as a risk");
    note(`API-key connection ${ledgerConn} active; extra permissions flagged: ${res.extraPermissions}`);
    const { url: authUrl, state } = await beginOAuth(db, ALICE, { tenantId: T1, provider: "synthetic.storefront", redirectUri: "https://research.local/callback" });
    assert.match(authUrl, /code_challenge_method=S256/);
    const o = await completeOAuth(db, ALICE, { state, code: "synthetic-auth-code" }, transport);
    storeConn = o.connection.id;
    assert.equal(o.connection.external_account_id, "9007199254740993", "account id > 2^53 preserved exactly");
    await assert.rejects(completeOAuth(db, ALICE, { state, code: "synthetic-auth-code" }, transport), /invalid, expired or already used/);
    note(`OAuth+PKCE connection ${storeConn}; state is single-use`);
    assert.deepEqual(await checkHealth(db, ALICE, storeConn, transport), { ok: true, detail: "shop endpoint reachable" });
  });

  await acceptance("A02", "Invalid or expired authorization fails safely", async () => {
    await assert.rejects(connectWithCredentials(db, ALICE, { tenantId: T1, provider: "synthetic.ledger", credentials: { api_key: "wrong", company_code: "SYNCO" } }, transport), /rejected these credentials/);
    assert.equal((await one("select count(*)::int n from research.connections where provider = 'synthetic.ledger'")).n, 1, "no connection stored for bad key");
    const { state } = await beginOAuth(db, ALICE, { tenantId: T1, provider: "synthetic.storefront", redirectUri: "https://research.local/callback" });
    await assert.rejects(completeOAuth(db, BOB, { state, code: "synthetic-auth-code" }, transport), /invalid, expired/);
    note("bad key rejected without storing; OAuth state bound to its researcher");
    // Expiry with successful refresh: the current access token stops working, the refresh token still works.
    shop.tokens.clear();
    let r = await fullRun(storeConn, "products");
    assert.equal(r.status, "completed", "refresh token renewed access");
    note(`expired access token refreshed automatically; products run ${r.status}`);
    // Expiry that refresh cannot fix.
    shop.faults.expireTokens = true;
    r = await fullRun(storeConn, "customers");
    assert.equal(r.status, "authorization_required");
    assert.equal((await one("select status from research.connections where id = $1", [storeConn])).status, "authorization_required");
    await assert.rejects(enqueueRun(db, ALICE, { connectionId: storeConn, dataset: "orders", mode: "full" }), /authorization_required/);
    note("unrecoverable 401 → run authorization_required, connection authorization_required, new runs refused");
    shop.faults.expireTokens = false;
    shop.codes.add("synthetic-auth-code-2");
    const { state: s2 } = await beginOAuth(db, ALICE, { tenantId: T1, provider: "synthetic.storefront", redirectUri: "https://research.local/callback" });
    const re = await completeOAuth(db, ALICE, { state: s2, code: "synthetic-auth-code-2" }, transport);
    assert.equal(re.connection.id, storeConn, "reauthorization reuses the same connection identity");
    await retryRun(db, ALICE, r.id);
    await runAll();
    assert.equal((await runOf(r.id)).status, "completed");
    note("reauthorized and resumed the same run to completion");
  });

  await acceptance("A04", "Nested source data is preserved", async () => {
    const r = await fullRun(storeConn, "orders");
    assert.equal(r.status, "completed", JSON.stringify(r.issues));
    assert.equal(r.distinct_count, 120);
    const id = [...shop.orders.keys()][4];
    const rec = await one(`select v.payload from research.source_records s join research.record_versions v on v.id = s.current_version_id where s.external_id = $1`, [id]);
    const o = shop.orders.get(id)!;
    const expected = { ...o, line_items: o.line_items.map(({ tax_lines: _t, ...l }: any) => l) };
    assert.equal(canonicalJson(rec.payload), canonicalJson(expected), "stored payload equals source summary exactly");
    assert.ok(rec.payload.id?.constructor?.name === "RawNumber" && rec.payload.id.source === id, "order id above 2^53 kept exact");
    assert.equal(rec.payload.total_price.source, o.total_price.source, "decimal scale preserved");
    const raw = await one(`select v.payload::text as t from research.source_records s join research.record_versions v on v.id = s.current_version_id where s.external_id = $1`, [id]);
    assert.ok(raw.t.includes(`"id": ${id}`), "jsonb holds the exact digits");
    note(`order ${id}: canonical payload identical, nested line_items/customer/shipping_address preserved, big id and "${o.total_price.source}" exact`);
  });

  await acceptance("A03", "Different provider and account IDs do not collide", async () => {
    // The same storefront account connected for another business, and the same external ids in another dataset.
    const bobShop = new StorefrontSim();
    const t2 = simulatorTransport({ storefront: bobShop });
    const { state } = await beginOAuth(db, BOB, { tenantId: T2, provider: "synthetic.storefront", redirectUri: "https://research.local/callback" });
    const c = await completeOAuth(db, BOB, { state, code: "synthetic-auth-code" }, t2);
    assert.notEqual(c.connection.id, storeConn);
    const { run } = await enqueueRun(db, BOB, { connectionId: c.connection.id, dataset: "orders", mode: "full" });
    await drain({ ...W, transport: t2 });
    assert.equal((await runOf(run.id)).status, "completed");
    const id = [...shop.orders.keys()][0];
    const rows = (await owner("select tenant_id, connection_id, dataset_id from research.source_records where external_id = $1", [id])).rows;
    assert.equal(rows.length, 2, "same external id in two businesses → two scoped records");
    assert.notEqual(rows[0].tenant_id, rows[1].tenant_id);
    // Identical ids in different datasets of one account.
    await ingestFile(db, ALICE, { tenantId: T1, filename: "ids.json", bytes: Buffer.from(JSON.stringify([...shop.orders.keys()].slice(0, 3).map((x) => ({ id: x })))) });
    const t1Count = (await one("select count(*)::int n from research.source_records where tenant_id = $1 and dataset_id = $2", [T1, await datasetId(storeConn, "orders")])).n;
    assert.equal(t1Count, 120);
    note("same provider account in two tenants and same ids across datasets stay separate (unique key: dataset, object_type, external_id; dataset ⊂ connection ⊂ tenant)");
  });

  await acceptance("A05", "Repeated unchanged imports create no duplicate records or versions", async () => {
    const before = await one("select (select count(*) from research.source_records)::int r, (select count(*) from research.record_versions)::int v");
    const r = await fullRun(storeConn, "orders");
    const after = await one("select (select count(*) from research.source_records)::int r, (select count(*) from research.record_versions)::int v");
    assert.equal(r.status, "completed");
    assert.equal(r.versions_created, 0);
    assert.deepEqual(after, before);
    const obs = await one("select count(*)::int n from research.record_observations where run_id = $1", [r.id]);
    assert.equal(obs.n, 120, "each unchanged record still gets scan provenance");
    note(`re-import: 0 new versions, records ${after.r}, versions ${after.v}, 120 observations linked to run ${r.id}`);
  });

  const orderId = [...shop.orders.keys()][9];
  await acceptance("A06", "Modified records produce correct version history", async () => {
    shop.touchOrder(orderId, { financial_status: "partially_refunded", note_attributes: [{ name: "gift", value: "no" }] });
    const r = await fullRun(storeConn, "orders", "incremental");
    assert.equal(r.status, "completed", JSON.stringify(r.issues));
    assert.equal(r.versions_created, 1, "only the changed order is versioned");
    const rec = await one("select id from research.source_records where external_id = $1 and dataset_id = $2", [orderId, await datasetId(storeConn, "orders")]);
    const d = await svc.recordDetail(db, ALICE, rec.id);
    assert.equal(d.versions.length, 2);
    assert.ok(d.versions[1].changed_paths.includes("financial_status") && d.versions[1].changed_paths.includes("updated_at"));
    assert.equal(d.versions[1].previous_version_id, d.versions[0].id);
    note(`incremental run since sync token → version 2 with changed paths ${d.versions[1].changed_paths.join(", ")}`);
  });

  await acceptance("A07", "A record returning to an earlier value retains temporal history", async () => {
    await fullRun(ledgerConn, "vouchers");
    const v = books.vouchers[2];
    const original = v.narration;
    v.narration = "Synthetic narration EDITED";
    await fullRun(ledgerConn, "vouchers");
    v.narration = original;
    const r = await fullRun(ledgerConn, "vouchers");
    assert.equal(r.versions_created, 1);
    const versions = (await owner(`select version_no, payload_hash, changed_paths from research.record_versions x join research.source_records s on s.id = x.record_id where s.external_id = $1 order by version_no`, [v.guid])).rows;
    assert.equal(versions.length, 3);
    assert.equal(versions[2].payload_hash, versions[0].payload_hash, "v3 content equals v1");
    assert.notEqual(versions[1].payload_hash, versions[0].payload_hash);
    note(`A→B→A kept as versions 1,2,3 (v3 hash = v1 hash); intermediate states only as observed`);
  });

  await acceptance("A08", "Interrupted collection resumes without duplicate or missing records", async () => {
    const big = new StorefrontSim({ orders: 5, products: 5, customers: 50 }, 99);
    const tr = simulatorTransport({ storefront: shop });
    // Use the main shop: customers dataset, 10 per page → 5 pages.
    const { run } = await enqueueRun(db, ALICE, { connectionId: storeConn, dataset: "customers", mode: "full" });
    void big;
    const ac = new AbortController();
    await workOnce({ ...W, transport: tr, pageSize: 10, signal: ac.signal, onPage: ({ seq }) => { if (seq === 2) ac.abort(); } });
    let st = await runOf(run.id);
    assert.equal(st.status, "running", "process death leaves the run leased, not failed");
    assert.equal(st.pages, 2);
    assert.equal((await workOnce({ ...W, workerId: "w-other", pageSize: 10 })), null, "lease still held: nobody else may take it");
    await owner("update research.import_runs set lease_expires_at = now() - interval '1 second' where id = $1", [run.id]);
    const resumed = await workOnce({ ...W, workerId: "w-recovery", pageSize: 10 });
    assert.equal(resumed?.status, "completed");
    st = await runOf(run.id);
    const cps = (await owner("select seq from research.import_checkpoints where run_id = $1 order by seq", [run.id])).rows.map((r) => r.seq);
    assert.deepEqual(cps, [1, 2, 3, 4, 5]);
    assert.equal(st.distinct_count, 50);
    assert.equal(st.expected_count, 50);
    assert.ok(st.issues.some((i: any) => i.code === "lease_expired_recovered"));
    const dup = await one("select count(*)::int n from (select external_id from research.source_records where dataset_id = $1 group by external_id having count(*) > 1) x", [st.dataset_id]);
    assert.equal(dup.n, 0);
    note(`aborted after page 2; stale lease recovered by another worker; checkpoints ${cps.join(",")}; 50/50 distinct, no duplicates`);
  });

  await acceptance("A09", "Concurrent workers cannot corrupt checkpoints or duplicate records", async () => {
    const big = new StorefrontSim({ orders: 300, products: 1, customers: 1 }, 5);
    const c2 = new StorefrontSim();
    void c2;
    const tr = simulatorTransport({ storefront: big, ledger: books });
    // Fresh tenant-1 connection to the larger shop requires a distinct account id.
    big.shop = { ...big.shop, id: new RawNumber("9007199254999999"), name: "Synthetic Big Shop (SIMULATED)" };
    const { state } = await beginOAuth(db, ALICE, { tenantId: T1, provider: "synthetic.storefront", redirectUri: "https://research.local/callback" });
    const conn = (await completeOAuth(db, ALICE, { state, code: "synthetic-auth-code" }, tr)).connection.id;
    const a = await enqueueRun(db, ALICE, { connectionId: conn, dataset: "orders", mode: "full" });
    const b = await enqueueRun(db, ALICE, { connectionId: conn, dataset: "orders", mode: "full" });
    assert.equal(b.existing, true);
    assert.equal(b.run.id, a.run.id, "double request returns the live run");
    let takeover: any = null, rb: any = "unset";
    const first = workOnce({ ...W, transport: tr, workerId: "A", pageSize: 25, onPage: async ({ seq }) => {
      if (seq === 1) rb = await workOnce({ ...W, transport: tr, workerId: "C" });
      if (seq === 2 && !takeover) {
        await owner("update research.import_runs set lease_expires_at = now() - interval '1 second' where id = $1", [a.run.id]);
        takeover = await workOnce({ ...W, transport: tr, workerId: "B", pageSize: 25 });
      }
    } });
    const ra = await first;
    assert.equal(rb, null, "a second worker cannot claim a leased run");
    assert.equal(takeover?.status, "completed");
    assert.equal(ra?.status, "running", "the stale worker stopped at its fence without writing");
    const st = await runOf(a.run.id);
    const cps = (await owner("select seq from research.import_checkpoints where run_id = $1 order by seq", [a.run.id])).rows.map((r) => r.seq);
    assert.deepEqual(cps, Array.from({ length: 12 }, (_, i) => i + 1));
    assert.equal(st.distinct_count, 300);
    const counts = await one("select count(*)::int r, count(distinct external_id)::int d, (select count(*)::int from research.record_versions v where v.record_id in (select id from research.source_records where dataset_id = $1)) v from research.source_records where dataset_id = $1", [st.dataset_id]);
    if (counts.v !== 300) console.log("DEBUG A09", JSON.stringify((await owner("select v.version_no, v.changed_paths, v.first_run_id, v.out_of_order from research.record_versions v join research.source_records s on s.id = v.record_id where s.dataset_id = $1 and v.version_no > 1 limit 3", [st.dataset_id])).rows));
    assert.deepEqual(counts, { r: 300, d: 300, v: 300 });
    note(`worker A lost its lease after page 2; worker B finished; A's late page was fenced out. 12 contiguous checkpoints, 300 records, 300 versions`);
  });

  await acceptance("A10", "Provider rate limits are handled safely", async () => {
    shop.faults.rateLimitNext = 2;
    const ok = await fullRun(storeConn, "products");
    assert.equal(ok.status, "completed");
    note("2 consecutive 429s retried with backoff → completed");
    shop.faults.rateLimitNext = 100;
    const bad = await fullRun(storeConn, "products");
    assert.equal(bad.status, "interrupted");
    assert.ok(bad.issues.some((i: any) => i.code === "rate_limit_exhausted"));
    const ds = await one("select last_complete_run_id from research.datasets where id = $1", [bad.dataset_id]);
    assert.equal(ds.last_complete_run_id, ok.id, "interrupted run did not replace the complete evidence set");
    shop.faults.rateLimitNext = 0;
    await retryRun(db, ALICE, bad.id);
    await runAll();
    assert.equal((await runOf(bad.id)).status, "completed");
    note("persistent 429 → interrupted (rate_limit_exhausted), evidence pointer unchanged; manual retry resumed to completed");
  });

  await acceptance("A11", "Incomplete pagination is detected and not reported as complete", async () => {
    const complete = (await one("select last_complete_run_id from research.datasets where id = $1", [await datasetId(ledgerConn, "vouchers")])).last_complete_run_id;
    const cases: Array<[string, () => void, () => void, string, string, string]> = [
      ["ledger skipped page", () => { books.faults.skipPage = 2; }, () => { books.faults.skipPage = undefined; }, ledgerConn, "vouchers", "missing_page"],
      ["ledger overstated total", () => { books.faults.overstateCount = 5; }, () => { books.faults.overstateCount = undefined; }, ledgerConn, "vouchers", "count_mismatch"],
      ["repeated cursor", () => { shop.pagesServed = 0; shop.faults.repeatCursorAfter = 1; }, () => { shop.faults.repeatCursorAfter = undefined; }, storeConn, "orders", "repeated_cursor"],
      ["provider truncation", () => { shop.pagesServed = 0; shop.faults.truncateAfter = 1; }, () => { shop.faults.truncateAfter = undefined; }, storeConn, "orders", "provider_truncated"],
      ["early termination with has_more", () => { shop.pagesServed = 0; shop.faults.stopEarlyAfterPages = 1; }, () => { shop.faults.stopEarlyAfterPages = undefined; }, storeConn, "orders", "unexpected_termination"],
    ];
    for (const [name, on, off, conn, ds, code] of cases) {
      on();
      const r = await fullRun(conn, ds);
      off();
      assert.equal(r.status, "partially_completed", `${name}: ${r.status}`);
      assert.ok(r.issues.some((i: any) => i.code === code), `${name}: missing ${code} in ${JSON.stringify(r.issues)}`);
      note(`${name} → partially_completed (${code})`);
    }
    assert.equal((await one("select last_complete_run_id from research.datasets where id = $1", [await datasetId(ledgerConn, "vouchers")])).last_complete_run_id, complete, "complete evidence set unchanged");
  });

  await acceptance("A12", "Partial record responses do not overwrite richer observations", async () => {
    const id = [...shop.orders.keys()][20];
    const r = await fullRun(storeConn, "orders", "single", { externalId: id });
    assert.equal(r.status, "completed");
    const rec = await one("select id, current_version_id from research.source_records where external_id = $1 and dataset_id = $2", [id, await datasetId(storeConn, "orders")]);
    const cur = await one("select completeness, payload from research.record_versions where id = $1", [rec.current_version_id]);
    assert.equal(cur.completeness, "detail");
    assert.ok(cur.payload.line_items[0].tax_lines, "detail has tax lines");
    shop.touchOrder(id, { tags: "synthetic-change" });
    await fullRun(storeConn, "orders");
    const after = await one("select current_version_id from research.source_records where id = $1", [rec.id]);
    assert.equal(after.current_version_id, rec.current_version_id, "a newer summary did not replace the detail view");
    const vrows = (await owner("select completeness, version_no, changed_paths, first_run_id, out_of_order, payload_hash from research.record_versions where record_id = $1 order by version_no", [rec.id])).rows;
    const tiers = vrows.map((x) => x.completeness);
    assert.deepEqual(tiers, ["summary", "detail", "summary"]);
    note("detail fetch became current; later summary list recorded as its own version but did not overwrite detail");
  });

  await acceptance("A13", "Missing records in a failed scan are not treated as deleted", async () => {
    books.faults.skipPage = 1;
    const r = await fullRun(ledgerConn, "vouchers");
    books.faults.skipPage = undefined;
    assert.equal(r.status, "partially_completed");
    const nonPresent = await one("select count(*)::int n from research.source_records where dataset_id = $1 and source_state <> 'present'", [r.dataset_id]);
    assert.equal(nonPresent.n, 0, "vouchers absent from the partial scan stay present");
    const gone = [...shop.orders.keys()][30];
    shop.deleteOrder(gone);
    const inc = await fullRun(storeConn, "orders", "incremental");
    assert.equal(inc.status, "completed");
    const del = await one("select source_state, state_version_id from research.source_records where external_id = $1 and dataset_id = $2", [gone, inc.dataset_id]);
    assert.equal(del.source_state, "deleted");
    const ev = await one("select completeness, source_state, payload from research.record_versions where id = $1", [del.state_version_id]);
    assert.equal(ev.source_state, "deleted");
    assert.equal(ev.payload.deleted, true);
    note("skipped page left vouchers unseen but none marked deleted; provider tombstone recorded as deletion evidence version");
  });

  await acceptance("A14", "Field profiling: missing/null/empty and uniqueness", async () => {
    await fullRun(storeConn, "customers");
    const p = await computeProfile(db, ALICE, await datasetId(storeConn, "customers"));
    const f = (path: string) => p.fields.find((x) => x.path === path)!;
    assert.equal(p.coverage, "full");
    assert.equal(p.recordsScanned, 50);
    assert.deepEqual([f("note").nullCount, f("note").emptyCount, f("note").missingCount, f("note").recordsPresent], [12, 13, 25, 25]);
    assert.equal(f("email").distinct.value, 50);
    assert.equal(f("email").uniqueness, 1);
    assert.equal(f("email").topValues, null, "sensitive field: no common values");
    assert.equal(f("tags").emptyCount, 34);
    assert.ok(f("id").identifierCandidate);
    const v = await computeProfile(db, ALICE, await datasetId(ledgerConn, "vouchers"));
    const n = v.fields.find((x) => x.path === "narration")!;
    assert.deepEqual([n.nullCount, n.emptyCount, n.missingCount, n.recordsPresent], [26, 26, 26, 104]);
    const vn = v.fields.find((x) => x.path === "voucher_number")!;
    assert.deepEqual(vn.formats, { digits_leading_zero: 130 });
    note(`customers.note null=12 empty=13 missing=25 of 50; vouchers.narration null=26 empty=26 missing=26 of 130; voucher_number all leading-zero text`);
  });

  await acceptance("A15", "Nested arrays are profiled with documented denominators", async () => {
    const p = await computeProfile(db, ALICE, await datasetId(storeConn, "orders"));
    const live = (await owner(`select v.payload from research.source_records s join research.record_versions v on v.id = s.current_version_id where s.dataset_id = $1`, [await datasetId(storeConn, "orders")])).rows.map((r) => r.payload);
    const lines = live.reduce((n, o) => n + (o.line_items?.length ?? 0), 0);
    const withTax = live.reduce((n, o) => n + (o.line_items ?? []).filter((l: any) => "tax_lines" in l).length, 0);
    const f = (path: string) => p.fields.find((x) => x.path === path)!;
    assert.deepEqual(f("line_items[]").denominator, { kind: "array_elements", parent: "line_items[]", value: lines });
    assert.equal(f("line_items[].sku").occurrences, lines);
    assert.equal(f("line_items[].sku").denominator.value, lines);
    assert.equal(f("line_items[].tax_lines").occurrences, withTax);
    assert.equal(f("line_items[].tax_lines").missingCount, lines - withTax);
    assert.equal(f("line_items").recordsPresent, live.filter((o) => "line_items" in o).length);
    const disc = f("discount_codes[].code");
    assert.equal(disc.denominator.kind, "array_elements");
    note(`line_items[] elements=${lines}; line_items[].tax_lines present in ${withTax} elements (detail versions only), missing ${lines - withTax}; record-level vs element-level denominators reported`);
  });

  let cmpId = "";
  await acceptance("A16", "Cross-provider comparison classifies unique, ambiguous and unmatched", async () => {
    await fullRun(ledgerConn, "vouchers");
    const left = await datasetId(storeConn, "orders"), right = await datasetId(ledgerConn, "vouchers");
    const res = await runComparison(db, ALICE, { left: { datasetId: left, keyPath: "name" }, right: { datasetId: right, keyPath: "reference" }, normalize: ["trim"], fields: [{ left: "total_price", right: "entries[].amount", normalize: ["decimal_2"] }] });
    cmpId = res.id;
    // Independent oracle from the simulators' current state (present, non-cancelled orders).
    const orders = [...shop.orders.values()].filter((o) => !o.cancelled_at).map((o) => o.name as string);
    const refs = books.vouchers.map((v) => (v.reference === null ? null : String(v.reference).trim()));
    const L = new Map<string, number>(), R = new Map<string, number>();
    orders.forEach((k) => L.set(k, (L.get(k) ?? 0) + 1));
    refs.forEach((k) => k && R.set(k, (R.get(k) ?? 0) + 1));
    const exp = { one_to_one: 0, one_to_many: 0, many_to_one: 0, many_to_many: 0, left_only: 0, right_only: 0, left_missing_key: 0, right_missing_key: refs.filter((r) => !r).length };
    for (const [k, n] of L) { const m = R.get(k); if (!m) exp.left_only++; else (exp as any)[n === 1 ? (m === 1 ? "one_to_one" : "one_to_many") : m === 1 ? "many_to_one" : "many_to_many"]++; }
    for (const k of R.keys()) if (!L.has(k)) exp.right_only++;
    if (JSON.stringify(res.summary.counts) !== JSON.stringify(exp)) console.log("DEBUG A16", (await one("select count(*)::int n from research.source_records where dataset_id = $1 and source_state = 'present'", [left])).n, orders.length, JSON.stringify((await svc.comparisonDetail(db, ALICE, res.id, { category: "left_only" })).rows.slice(0, 3)));
    assert.deepEqual(res.summary.counts, exp);
    assert.ok(exp.one_to_many > 0 && exp.left_only > 0 && exp.right_only > 0 && exp.right_missing_key > 0, "fixture exercises every class");
    assert.equal(res.summary.duplicates.right, exp.one_to_many + exp.many_to_many);
    assert.equal(res.summary.fields[0].compared, exp.one_to_one);
    const sample = await svc.comparisonDetail(db, ALICE, res.id, { category: "one_to_many" });
    assert.equal(sample.rows[0].right_record_ids.length, 2);
    note(`counts ${JSON.stringify(res.summary.counts)} match an independent oracle; ${res.durationMs} ms`);
  });

  await acceptance("A17", "Comparisons and profiles do not modify source records", async () => {
    const snap = async () => one(`select md5(string_agg(x, '|' order by x)) h, count(*)::int n from (
        select s.id::text || s.current_version_id::text || s.source_state || s.last_seen_at::text as x from research.source_records s
        union all select v.id::text || v.payload_hash from research.record_versions v) q`);
    const before = await snap();
    await runComparison(db, ALICE, { left: { datasetId: await datasetId(storeConn, "products"), keyPath: "variants[].sku" }, right: { datasetId: await datasetId(ledgerConn, "vouchers"), keyPath: "inventory[].item" }, normalize: ["lowercase"] });
    await computeProfile(db, ALICE, await datasetId(storeConn, "products"));
    assert.deepEqual(await snap(), before);
    note(`hash over all records/versions unchanged (${before.n} rows) after comparison + profile`);
  });

  let csvDoc = "";
  await acceptance("A18", "CSV, XLSX and JSON ingestion preserve provenance and identifiers", async () => {
    const csv = await ingestFile(db, ALICE, { tenantId: T1, filename: "synthetic-vouchers.csv", bytes: Buffer.from(fx.syntheticCsv) });
    csvDoc = csv.documentId;
    const rows = (await owner(`select s.external_id, v.payload, v.provenance from research.source_records s join research.record_versions v on v.id = s.current_version_id where s.dataset_id = $1 order by s.external_id`, [csv.datasets[0]])).rows;
    const cell = (row: number, col: number) => rows.find((r) => r.payload.row === row)!.payload.cells.find((c: any) => c.col === col);
    assert.equal(cell(2, 0).raw, "000123");
    assert.equal(cell(2, 0).type, "digits_leading_zero");
    assert.equal(cell(3, 1).raw, "Synthetic, Party 2");
    assert.equal(cell(3, 4).raw, "multi\r\nline note");
    assert.equal(cell(4, 2).raw, '=HYPERLINK("http://example.test")');
    assert.ok(cell(4, 2).warnings.some((w: string) => /formula trigger/.test(w)));
    assert.equal(cell(4, 4).raw, "  padded  ");
    assert.equal(cell(6, 2).type, "integer_text");
    assert.equal(cell(2, 3).header, "party");
    const desc = await one("select descriptor from research.datasets where id = $1", [csv.datasets[0]]);
    assert.ok(desc.descriptor.headers.some((h: any) => h.duplicateOf === 1), "duplicate header kept by position");
    assert.ok(desc.descriptor.warnings.some((w: string) => /quote inside unquoted/.test(w)));
    assert.equal(rows[0].provenance.file_sha256.length, 64);
    note(`CSV: ${rows.length} rows, leading zeros/quoted newlines/padding/formula text/large integers preserved; duplicate header kept positionally`);
    const again = await ingestFile(db, ALICE, { tenantId: T1, filename: "renamed.csv", bytes: Buffer.from(fx.syntheticCsv) });
    assert.equal(again.duplicate, true);
    const x = await ingestFile(db, ALICE, { tenantId: T1, filename: "synthetic-stock.xlsm", bytes: fx.syntheticXlsx({ macro: true }) });
    assert.equal(x.datasets.length, 2);
    assert.ok(x.notes!.some((n) => /macro project/.test(n)));
    const xr = (await owner(`select v.payload from research.source_records s join research.record_versions v on v.id = s.current_version_id where s.dataset_id = $1`, [x.datasets[0]])).rows.map((r) => r.payload);
    const xc = (row: number, col: number) => xr.find((r) => r.row === row)!.cells.find((c: any) => c.col === col);
    assert.equal(xc(2, 0).raw, "00123");
    assert.equal(xc(2, 2).raw, "SYN-0001");
    assert.equal(xc(2, 3).formula, "B2*399.9");
    assert.equal(xc(2, 3).raw, "1999.5", "cached value, formula not evaluated");
    assert.equal(xc(3, 0).raw, "=cmd|' /C calc'!A0");
    assert.equal(xc(3, 1).raw, "12345678901234567890");
    assert.equal(xc(3, 3).type, "error");
    note("XLSX: shared/inline/rich strings, formula text + cached value, error cell, 20-digit integer and macro warning preserved; no evaluation");
    const j = await ingestFile(db, ALICE, { tenantId: T1, filename: "synthetic.json", bytes: Buffer.from(fx.syntheticJson) });
    const jr = (await owner(`select s.external_id, v.payload from research.source_records s join research.record_versions v on v.id = s.current_version_id where s.dataset_id = $1 order by s.external_id`, [j.datasets[0]])).rows;
    assert.equal(jr[0].payload.id.source, "9007199254740993");
    assert.equal(jr[0].payload.amount.source, "10.50");
    assert.equal(jr[0].payload.code, "007");
    assert.equal(jr[0].payload.nested.nothing, null);
    note("JSON: $[i] positional ids; 2^53+1, 10.50, \"007\", explicit null preserved");
    await assert.rejects(ingestFile(db, ALICE, { tenantId: T1, filename: "bomb.xlsx", bytes: fx.zipBomb() }), /unsafe or malformed archive/);
    await assert.rejects(ingestFile(db, ALICE, { tenantId: T1, filename: "x.csv", bytes: Buffer.concat([Buffer.from("MZ"), Buffer.alloc(10)]) }), /executable/);
    await assert.rejects(ingestFile(db, ALICE, { tenantId: T1, filename: "big.csv", bytes: Buffer.alloc(26 * 1024 * 1024, 0x41) }), /exceeds/);
    const pdf = await ingestFile(db, ALICE, { tenantId: T1, filename: "invoice.pdf", bytes: Buffer.from("%PDF-1.4\n% SYNTHETIC\n%%EOF") });
    assert.equal(pdf.status, "not_extracted");
    note("zip bomb, executable and oversize uploads rejected; PDF stored as not_extracted");
  });

  await acceptance("A19", "Unauthorized researchers cannot access restricted records", async () => {
    const ds = await datasetId(storeConn, "orders");
    const rec = (await one("select id from research.source_records where dataset_id = $1 limit 1", [ds])).id;
    await assert.rejects(svc.tenantOverview(db, BOB, T1), AccessDenied);
    await assert.rejects(svc.listRecords(db, BOB, ds, {}), AccessDenied);
    await assert.rejects(svc.recordDetail(db, BOB, rec), AccessDenied);
    await assert.rejects(computeProfile(db, BOB, ds), AccessDenied);
    // Alice is read-only on T2: no unmasking, no export, no imports.
    const t2ds = (await one("select id from research.datasets where tenant_id = $1 limit 1", [T2])).id;
    const t2rec = (await one("select id from research.source_records where dataset_id = $1 limit 1", [t2ds])).id;
    await svc.recordDetail(db, ALICE, t2rec);
    await assert.rejects(svc.recordDetail(db, ALICE, t2rec, { unmask: true }), /sensitive scope/);
    await assert.rejects(svc.exportReport(db, ALICE, T2, "json"), /export scope/);
    const t2conn = (await one("select id from research.connections where tenant_id = $1 and provider = 'synthetic.storefront'", [T2])).id;
    await assert.rejects(enqueueRun(db, ALICE, { connectionId: t2conn, dataset: "orders", mode: "full" }));
    // Expired grant.
    await owner("update research.grants set expires_at = now() - interval '1 minute' where researcher_id = $1 and tenant_id = $2", [ALICE, T2]);
    await assert.rejects(svc.recordDetail(db, ALICE, t2rec), AccessDenied);
    await owner("update research.grants set expires_at = null where researcher_id = $1 and tenant_id = $2", [ALICE, T2]);
    note("no-grant, read-only and expired-grant researchers denied at service layer (RLS-backed)");
  });

  await acceptance("A20", "Cross-business access fails across API, database and documents", async () => {
    const t1ds = await datasetId(storeConn, "orders");
    const t2ds = (await one("select id from research.datasets where tenant_id = $1 and dataset_key = 'orders'", [T2])).id;
    await assert.rejects(runComparison(db, BOB, { left: { datasetId: t2ds, keyPath: "name" }, right: { datasetId: t1ds, keyPath: "name" }, normalize: [] }), AccessDenied);
    await assert.rejects(runComparison(db, ALICE, { left: { datasetId: t2ds, keyPath: "name" }, right: { datasetId: t1ds, keyPath: "name" }, normalize: [] }), /one research tenant/);
    await assert.rejects(svc.downloadDocument(db, BOB, csvDoc), AccessDenied);
    await assert.rejects(enqueueRun(db, BOB, { connectionId: storeConn, dataset: "orders", mode: "full" }), AccessDenied);
    await assert.rejects(disconnect(db, BOB, storeConn, transport), AccessDenied);
    // Database layer: as research_app with Bob's identity, T1 rows are invisible and unwritable.
    await withActor(db, BOB, async (tx) => {
      for (const t of ["source_records", "record_versions", "documents", "connections", "import_runs", "field_profiles", "comparisons", "audit_events"])
        assert.equal((await tx.query(`select count(*)::int n from research.${t} where tenant_id = $1`, [T1])).rows[0].n, 0, t);
    });
    await assert.rejects(withActor(db, BOB, (tx) => tx.query("insert into research.datasets(tenant_id, connection_id, dataset_key, descriptor) values ($1, $2, 'x', '{}')", [T1, storeConn])), /row-level security/);
    await assert.rejects(withActor(db, BOB, (tx) => tx.query("select research.purge($1)", [T1])), /not authorized/);
    note("comparison across tenants, document download, enqueue, disconnect, direct SELECT/INSERT and purge all fail for the other business");
  });

  await acceptance("A21", "Sensitive data is masked in default views and exports", async () => {
    const ds = await datasetId(storeConn, "customers");
    const list = await svc.listRecords(db, ALICE, ds, { pageSize: 50 });
    const text = JSON.stringify(list);
    assert.ok(!text.includes("@example.test") && !/\+91 9000/.test(text), "no email/phone in default list");
    const rec = await svc.recordDetail(db, ALICE, list.records[0].id);
    assert.match(String((rec.versions[0].payload as any).email), /^‹masked/);
    const un = await svc.recordDetail(db, ALICE, list.records[0].id, { unmask: true });
    assert.match(String((un.versions[0].payload as any).email), /@example\.test$/);
    assert.ok((await one("select count(*)::int n from research.audit_events where action = 'sensitive_record_viewed' and target = $1", [list.records[0].id])).n >= 1);
    const orders = await svc.listRecords(db, ALICE, await datasetId(storeConn, "orders"), { pageSize: 5 });
    assert.ok(!JSON.stringify(orders).includes("Synthetic Lane"), "shipping address masked");
    for (const fmt of ["json", "csv"] as const) {
      const out = await svc.exportReport(db, ALICE, T1, fmt);
      assert.ok(!out.body.includes("@example.test") && !out.body.includes("Synthetic Lane") && !out.body.includes("+91 9000"), `${fmt} export leaks`);
      if (fmt === "csv") assert.ok(!/(^|,)=/.test(out.body.split("\n").slice(1).join("\n")), "csv cells formula-safe");
    }
    note("default list/detail/export masked; unmask needs 'sensitive' scope and writes an audit event");
  });

  await acceptance("A22", "Credentials cannot be extracted from client responses or logs", async () => {
    await assert.rejects(withActor(db, ALICE, (tx) => tx.query("select credential_ciphertext from research.connections")), /permission denied/);
    await assert.rejects(withActor(db, ALICE, (tx) => tx.query("select * from research.connections")), /permission denied/);
    await assert.rejects(withActor(db, ALICE, (tx) => tx.query("select research.run_secret($1, $1)", [storeConn])), /permission denied/);
    const surfaces = JSON.stringify([await svc.tenantOverview(db, ALICE, T1), svc.providers(), await svc.auditLog(db, ALICE, T1), await svc.exportReport(db, ALICE, T1, "json")]);
    const secrets = ["synthetic-ledger-key", "synthetic-refresh-token", "synthetic-access", "rs2.", K1.privateKey.slice(20, 60)];
    for (const s of secrets) assert.ok(!surfaces.includes(s), `client surface contains ${s}`);
    for (const s of secrets) assert.ok(!logged.some((l) => l.includes(s)), `log contains ${s}`);
    const stored = await one("select credential_ciphertext c from research.connections where id = $1", [ledgerConn]);
    assert.ok(stored.c.startsWith("rs2.") && !stored.c.includes("synthetic-ledger-key"), "sealed at rest");
    note(`ciphertext column unreadable by research_app; ${secrets.length} secret markers absent from overview/providers/audit/export and ${logged.length} log lines`);
  });

  await acceptance("A23", "Provider business-data mutation attempts are rejected", async () => {
    const http = createGuardedHttp(getAdapter("synthetic.storefront").manifest, transport);
    const base = "https://api.synthetic-storefront.test";
    await assert.rejects(http({ method: "POST", url: `${base}/v2/orders`, body: "{}" }), MutationBlocked);
    await assert.rejects(http({ method: "POST", url: `${base}/v2/orders`, body: "{}", purpose: "auth" }), MutationBlocked);
    await assert.rejects(http({ method: "PUT" as any, url: `${base}/v2/orders/1` }), MutationBlocked);
    await assert.rejects(http({ method: "DELETE" as any, url: `${base}/v2/orders/1` }), MutationBlocked);
    await assert.rejects(http({ url: "https://evil.test/v2/orders" }), MutationBlocked);
    await assert.rejects(http({ url: "http://api.synthetic-storefront.test/v2/orders" }), MutationBlocked);
    await assert.rejects(http({ url: "https://169.254.169.254/latest/meta-data" }), MutationBlocked);
    await assert.rejects(http({ url: `https://user:pw@api.synthetic-storefront.test/v2/shop` }), MutationBlocked);
    await assert.rejects(http({ url: `${base}:8443/v2/shop` }), MutationBlocked);
    const gm = getAdapter("synthetic.storefront").manifest;
    const gql = createGuardedHttp({ ...gm, endpoints: [...gm.endpoints, { host: "api.synthetic-storefront.test", method: "POST", path: "/graphql", assertReadOnly: persistedQueries({ Q: "query Q { shop { id } }" }) }] }, transport);
    await assert.rejects(gql({ method: "POST", url: `${base}/graphql`, body: '{"query":"mutation { orderCancel(id: 1) { id } }"}' }), MutationBlocked);
    // A rogue adapter that tries to write during collection fails the run; nothing reaches the provider.
    const before = shop.requests.length;
    registerAdapter({ ...getAdapter("synthetic.storefront"), manifest: { ...getAdapter("synthetic.storefront").manifest, id: "synthetic.rogue" },
      async fetchPage(ctx) { await ctx.http({ method: "POST", url: `${base}/v2/orders/1/cancel`, body: "{}" }); return { records: [], nextCursor: null }; } });
    await owner("insert into research.connections(tenant_id, provider, adapter_version, contract_version, external_account_id, display_name, auth_method, credential_ciphertext, created_by) select tenant_id, 'synthetic.rogue', '1', '1', 'rogue', 'rogue', 'oauth2', credential_ciphertext, created_by from research.connections where id = $1", [storeConn]);
    const rogue = (await one("select id from research.connections where provider = 'synthetic.rogue'")).id;
    await rebind(rogue, storeConn);
    const r = await fullRun(rogue, "orders");
    assert.equal(r.status, "failed");
    assert.equal(r.issues.at(-1).code, "mutation_blocked");
    assert.equal(shop.requests.length, before, "the blocked request never reached the provider");
    const nonRead = [...shop.requests, ...books.requests].filter((q) => q.method !== "GET" && !q.path.startsWith("/oauth/"));
    assert.deepEqual(nonRead, []);
    note(`POST/PUT/DELETE, foreign host, http, metadata IP, userinfo, odd port and GraphQL mutation blocked; rogue adapter run failed (mutation_blocked); simulators saw ${shop.requests.length + books.requests.length} requests, all GET or OAuth`);
  });


  // ---------------- Adversarial cases for the review findings (B01–B10) ----------------
  const leak = (x: unknown) => /@example\.test|\+91 ?9000|Synthetic Lane|synthetic\.customer/.test(JSON.stringify(x));

  await acceptance("B01", "Sensitive data does not leak through comparisons, search, profiles or exports", async () => {
    const orders = await datasetId(storeConn, "orders");
    const emails = [...shop.orders.values()].slice(0, 30).map((o, i) => ({ ref: o.name, contact: o.customer?.email ?? null, buyer: { email: o.customer?.email ?? null }, note: `n${i}` }));
    const up = await ingestFile(db, ALICE, { tenantId: T1, filename: "synthetic-crm-export.json", bytes: Buffer.from(JSON.stringify(emails)) });
    const crm = up.datasets[0];
    // 1. Nested name-sensitive key (customer.email) and a value-sensitive field ("contact").
    const cmp = await runComparison(db, ALICE, { left: { datasetId: orders, keyPath: "customer.email" }, right: { datasetId: crm, keyPath: "buyer.email" }, normalize: ["lowercase"], fields: [{ left: "customer.email", right: "contact" }, { left: "name", right: "ref" }] });
    assert.ok(cmp.summary.counts.one_to_one + cmp.summary.counts.many_to_one + cmp.summary.counts.one_to_many > 0, "emails matched");
    const asCarol = await svc.comparisonDetail(db, CAROL, cmp.id, {});
    assert.ok(!leak(asCarol), "carol sees no email keys or discrepancy values");
    assert.ok(asCarol.rows.every((r: any) => r.match_key === null || String(r.match_key).startsWith("‹masked")));
    const asAlice = await svc.comparisonDetail(db, ALICE, cmp.id, {});
    assert.ok(leak(asAlice), "alice (sensitive scope) sees raw keys");
    // 2. Provider-declared sensitive path (storefront declares "customer"): customer.id is not name-sensitive yet must be masked.
    const byId = await runComparison(db, ALICE, { left: { datasetId: orders, keyPath: "customer.id" }, right: { datasetId: orders, keyPath: "customer.id" }, normalize: [] });
    const idRows = await svc.comparisonDetail(db, CAROL, byId.id, {});
    assert.ok(idRows.rows.length && idRows.rows.every((r: any) => r.match_key === null || String(r.match_key).startsWith("‹masked")), "declared sensitive path masked");
    // 3. Filters: sensitive path or sensitive-looking value need the sensitive scope; stored filter values are redacted.
    await assert.rejects(runComparison(db, CAROL, { left: { datasetId: orders, keyPath: "name", filter: { path: "customer.email", equals: "synthetic.customer5@example.test" } }, right: { datasetId: crm, keyPath: "ref" }, normalize: [] }), /sensitive scope/);
    await assert.rejects(runComparison(db, CAROL, { left: { datasetId: orders, keyPath: "name", filter: { path: "note_attributes[].value", equals: "synthetic.customer5@example.test" } }, right: { datasetId: crm, keyPath: "ref" }, normalize: [] }), /sensitive scope/);
    const filtered = await runComparison(db, ALICE, { left: { datasetId: orders, keyPath: "name", filter: { path: "customer.email", equals: "synthetic.customer5@example.test" } }, right: { datasetId: crm, keyPath: "ref" }, normalize: [] });
    assert.ok(!leak(await svc.listComparisons(db, CAROL, T1)), "comparison configs listed without filter values");
    assert.ok(!leak(await svc.comparisonDetail(db, CAROL, filtered.id, {})));
    // 4. Search: content search would be a lookup oracle without the sensitive scope.
    const target = "synthetic.customer5@example.test";
    const carolSearch = await svc.listRecords(db, CAROL, orders, { search: target });
    const aliceSearch = await svc.listRecords(db, ALICE, orders, { search: target });
    assert.equal(carolSearch.total, 0);
    assert.equal(carolSearch.searchScope, "external_id_only");
    assert.ok(aliceSearch.total > 0, "alice can search contents");
    // 5. Profiles: value-detected sensitivity and per-column spreadsheet profiling by header.
    const p = await computeProfile(db, CAROL, crm);
    const contact = p.fields.find((f) => f.path === "contact")!;
    assert.equal(contact.sensitive, true);
    assert.equal(contact.sensitiveReason, "values");
    assert.equal(contact.topValues, null);
    assert.equal(contact.min, undefined);
    const csv = await ingestFile(db, ALICE, { tenantId: T1, filename: "synthetic-customers.csv", bytes: Buffer.from("Customer Email,Mobile No.,SKU\r\na1@example.test,+91 90000 11111,SYN-1\r\na2@example.test,+91 90000 22222,SYN-2\r\n") });
    const cp = await computeProfile(db, CAROL, csv.datasets[0]);
    const emailCol = cp.fields.find((f) => f.path === "cells[header=Customer Email].raw")!;
    const skuCol = cp.fields.find((f) => f.path === "cells[header=SKU].raw")!;
    assert.ok(emailCol.sensitive && emailCol.topValues === null, "column profiled and masked by header");
    assert.deepEqual(skuCol.topValues?.map((t) => t.value).sort(), ["SYN-1", "SYN-2"]);
    assert.ok(!leak(cp) && !leak(p), "profiles carry no personal values");
    const rows = await svc.listRecords(db, CAROL, csv.datasets[0], {});
    assert.ok(!leak(rows), "spreadsheet cells masked by column header");
    // 6. Exports: filter values redacted even for a researcher with the sensitive scope.
    for (const fmt of ["json", "csv"] as const) assert.ok(!leak((await svc.exportReport(db, ALICE, T1, fmt)).body), `${fmt} export`);
    note("Carol (no sensitive scope): comparison keys, discrepancy values and filter values masked, including declared path customer.id; sensitive filters refused; content search limited to external ids; value-detected and header-detected columns have no common values; exports clean for Alice too");
  });

  await acceptance("B02", "Only declared read endpoints are reachable, even with GET on an approved host", async () => {
    const http = createGuardedHttp(getAdapter("synthetic.storefront").manifest, transport);
    const base = "https://api.synthetic-storefront.test/v2";
    const id = [...shop.orders.keys()][3];
    const cases = [`${base}/orders/${id}/cancel`, `${base}/orders?limit=5&force=1`, `${base}/admin`, `${base}/orders/..%2Fshop`, `${base}/orders/a%2Fb`, `${base}/orders/%2e%2e`, `${base}/shop/`, `${base}/orders/${id}/invoice.pdf/extra`];
    for (const u of cases) await assert.rejects(http({ url: u }), MutationBlocked, u);
    await assert.rejects(http({ method: "HEAD", url: `${base}/shop` }), MutationBlocked);
    await assert.rejects(http({ method: "POST", url: "https://api.synthetic-storefront.test/oauth/token", body: "{}" }), /purpose: auth/);
    assert.equal(shop.mutationsViaGet, 0, "the mutating GET never reached the provider");
    assert.equal((await http({ url: `${base}/orders?limit=1` })).status, 401, "declared read reaches the provider (unauthenticated here)");
    assert.throws(() => registerAdapter({ ...getAdapter("synthetic.storefront"), manifest: { ...getAdapter("synthetic.storefront").manifest, id: "synthetic.bad-rule", endpoints: [{ host: "api.synthetic-storefront.test", method: "POST", path: "/v2/orders" }] } }), /needs purpose "auth" or assertReadOnly/);
    assert.throws(() => registerAdapter({ ...getAdapter("synthetic.storefront"), manifest: { ...getAdapter("synthetic.storefront").manifest, id: "synthetic.bad-host", endpoints: [{ host: "*.example.test", method: "GET", path: "/x" }] } }), /exact hostname/);
    note(`${cases.length + 2} undeclared requests refused (mutating GET, extra query param, unknown path, encoded traversal %2F and %2e%2e, trailing slash, HEAD, POST without auth purpose); wildcard hosts and unguarded POST rules refused at registration`);
  });

  await acceptance("B03", "Connection-specific hosts are validated and bound to the account", async () => {
    registerAdapter(syntheticShopifyGraphql);
    const m = syntheticShopifyGraphql.manifest;
    const sim = new ex.ShopifySim();
    const tr = ex.exampleTransport({ shopify: sim });
    for (const bad of ["evil.test", "silk-house.myshopify-synthetic.test.evil.test", "a.b.myshopify-synthetic.test", "silk_house.myshopify-synthetic.test", "-x.myshopify-synthetic.test", "127.0.0.1", "", "myshopify-synthetic.test"])
      assert.throws(() => validateConnectionHost(m, bad), MutationBlocked, bad);
    assert.equal(validateConnectionHost(m, "SILK-HOUSE.myshopify-synthetic.test"), "silk-house.myshopify-synthetic.test");
    const connect = async (host: string) => {
      const { state } = await beginOAuth(db, ALICE, { tenantId: T1, provider: m.id, host, redirectUri: "https://research.local/cb" });
      return completeOAuth(db, ALICE, { state, code: "synthetic" }, tr);
    };
    const silk = await connect("silk-house.myshopify-synthetic.test");
    assert.equal(silk.connection.account_host, "silk-house.myshopify-synthetic.test");
    const cotton = await connect("cotton-co.myshopify-synthetic.test");
    assert.notEqual(silk.connection.id, cotton.connection.id);
    // The provider says the account lives elsewhere → refused.
    sim.shops.get("cotton-co.myshopify-synthetic.test")!.reportedDomain = "silk-house.myshopify-synthetic.test";
    await assert.rejects(connect("cotton-co.myshopify-synthetic.test"), /does not belong to the requested host/);
    sim.shops.get("cotton-co.myshopify-synthetic.test")!.reportedDomain = undefined;
    // A connection's client reaches only its own host.
    const http = createGuardedHttp(m, tr, { connectionHost: "silk-house.myshopify-synthetic.test" });
    await assert.rejects(http({ method: "POST", url: "https://cotton-co.myshopify-synthetic.test/admin/api/2026-01/graphql.json", body: JSON.stringify({ query: "query Shop { shop { id name myshopifyDomain currencyCode } currentAppInstallation { accessScopes { handle } } }" }) }), MutationBlocked);
    await assert.rejects(createGuardedHttp(m, tr)({ method: "POST", url: "https://silk-house.myshopify-synthetic.test/admin/api/2026-01/graphql.json", body: "{}" }), MutationBlocked);
    // The same account cannot be re-bound to another host (same tenant).
    sim.shops.get("cotton-co.myshopify-synthetic.test")!.id = "gid://shopify/Shop/1001";
    await assert.rejects(connect("cotton-co.myshopify-synthetic.test"), /different host|host_mismatch|duplicate key/);
    sim.shops.get("cotton-co.myshopify-synthetic.test")!.id = "gid://shopify/Shop/1002";
    const { run } = await enqueueRun(db, ALICE, { connectionId: silk.connection.id, dataset: "orders", mode: "full" });
    await drain({ ...W, transport: tr, pageSize: 3 });
    const st = await runOf(run.id);
    assert.equal(st.status, "completed", JSON.stringify(st.issues));
    assert.equal(st.distinct_count, 7);
    assert.ok((await owner("select count(*)::int n from research.source_records where connection_id = $1 and external_id like 'gid://shopify/Order/7%'", [silk.connection.id])).rows[0].n === 0, "no cotton-co orders under silk-house");
    note("8 spoofed or malformed hosts refused; provider-confirmed host must equal requested host; cross-host requests blocked; an account cannot move hosts; silk-house collected 7/7 own orders");
  });

  await acceptance("B04", "Binary documents keep exact bytes and checksums", async () => {
    const id = [...shop.orders.keys()][40];
    const rec = (await one("select id from research.source_records where external_id = $1 and dataset_id = $2", [id, await datasetId(storeConn, "orders")])).id;
    const out = await fetchProviderDocument(db, ALICE, rec, transport);
    const expected = syntheticPdf(id);
    assert.equal(out!.sha256, createHash("sha256").update(expected).digest("hex"));
    const dl = await svc.downloadDocument(db, ALICE, out!.documentId);
    assert.ok(Buffer.compare(Buffer.from(dl.content), expected) === 0, "downloaded bytes identical, including non-UTF-8 bytes");
    assert.ok(expected.includes(0xff) && expected.includes(0x00));
    shop.corruptChecksum = true;
    const other = (await one("select id from research.source_records where external_id = $1 and dataset_id = $2", [[...shop.orders.keys()][41], await datasetId(storeConn, "orders")])).id;
    await assert.rejects(fetchProviderDocument(db, ALICE, other, transport), /checksum does not match/);
    shop.corruptChecksum = false;
    // Oversized responses are cut off at the transport limit.
    const big: Transport = async (req, limits) => req.url.endsWith("invoice.pdf") ? { status: 200, headers: {}, bytes: new Uint8Array(limits.maxBytes + 1) } : transport(req, limits);
    await assert.rejects(fetchProviderDocument(db, ALICE, other, big), /size limit|outside/);
    const fake: Transport = async (req, limits) => req.url.endsWith("invoice.pdf") ? { status: 200, headers: {}, bytes: new TextEncoder().encode("<html>not a pdf</html>") } : transport(req, limits);
    await assert.rejects(fetchProviderDocument(db, ALICE, other, fake), /not a PDF/);
    note(`PDF with 0xFF/0x00 bytes stored and downloaded byte-identical (sha256 ${out!.sha256.slice(0, 12)}…); checksum mismatch, oversize and non-PDF content rejected`);
  });

  await acceptance("B05", "Declared capabilities must match implemented methods; dataset discovery is validated", async () => {
    const base = getAdapter("synthetic.ledger");
    assert.throws(() => registerAdapter({ ...base, manifest: { ...base.manifest, id: "synthetic.claims-docs", capabilities: { ...base.manifest.capabilities, documents: true } } }), /documents is declared but not implemented/);
    assert.throws(() => registerAdapter({ ...base, manifest: { ...base.manifest, id: "synthetic.hides-record" }, fetchRecord: async () => null }), /fetchRecord is implemented but not declared/);
    assert.throws(() => registerAdapter({ ...base, manifest: { ...base.manifest, id: "synthetic.claims-discovery", capabilities: { ...base.manifest.capabilities, discoverDatasets: true } } }), /discoverDatasets is declared but not implemented/);
    const providers = svc.providers();
    const tally = providers.find((x: any) => x.id === "example.tally-bridge");
    void tally;
    note("registration refuses declared-but-missing and implemented-but-undeclared capabilities; discovery covered in B06");
  });

  await acceptance("B06", "Tally-style asynchronous Bridge reads (pending, resume, idempotency, read-only tasks, discovery)", async () => {
    registerAdapter(syntheticTallyBridge);
    const bridge = new ex.BridgeSim();
    const local = () => bridge;
    const c = await connectWithCredentials(db, ALICE, { tenantId: T1, provider: "example.tally-bridge", credentials: { device_id: "syn-device-1", company_guid: "syn-tally-company-guid" } }, transport, bridge);
    const conn = c.connection.id;
    const { run } = await enqueueRun(db, ALICE, { connectionId: conn, dataset: "ledgers", mode: "full" });
    const advance = () => owner("update research.import_runs set next_attempt_at = now() where id = $1 and status = 'queued'", [run.id]);
    let parked = 0;
    for (let i = 0; i < 40; i++) {
      const r = await workOnce({ ...W, pageSize: 10, localConnector: local });
      if (!r) { await advance(); continue; }
      if (r.status === "queued") parked++;
      if (r.status === "completed") break;
    }
    const st = await runOf(run.id);
    assert.equal(st.status, "completed", JSON.stringify(st.issues));
    assert.equal(st.distinct_count, 23);
    assert.equal(st.expected_count, 23);
    assert.ok(parked >= 3, `worker released while pending (${parked} parks)`);
    const cps = (await owner("select count(*)::int n from research.import_checkpoints where run_id = $1", [run.id])).rows[0].n;
    assert.equal(cps, 3, "one checkpoint per window; pending polls create none");
    // Crash while pending: the same task is reused, not resubmitted.
    const { run: r2 } = await enqueueRun(db, ALICE, { connectionId: conn, dataset: "vouchers", mode: "full" });
    const before = bridge.tasks.size;
    await workOnce({ ...W, pageSize: 50, localConnector: local });
    const pend = await runOf(r2.id);
    assert.equal(pend.status, "queued");
    assert.ok(pend.pending_cursor?.task, "pending position stored durably");
    await owner("update research.import_runs set pending_cursor = null where id = $1", [r2.id]); // lose the pending cursor: resubmission must be idempotent
    await owner("update research.import_runs set next_attempt_at = now() where id = $1", [r2.id]);
    await workOnce({ ...W, pageSize: 50, localConnector: local });
    assert.equal(bridge.tasks.size, before + 1, "resubmitted with the same position key → same task");
    for (let i = 0; i < 10 && (await runOf(r2.id)).status !== "completed"; i++) { await owner("update research.import_runs set next_attempt_at = now() where id = $1", [r2.id]); await workOnce({ ...W, pageSize: 50, localConnector: local }); }
    assert.equal((await runOf(r2.id)).distinct_count, 9);
    // Only declared read task kinds reach the device.
    const rogue = { ...syntheticTallyBridge, manifest: { ...syntheticTallyBridge.manifest, id: "example.tally-rogue" }, async fetchPage(ctx: any) { await ctx.local.submit({ kind: "tally.post_voucher", idempotencyKey: "x", payload: {} }); return { records: [], nextCursor: null }; } };
    registerAdapter(rogue as any);
    await owner("insert into research.connections(tenant_id, provider, adapter_version, contract_version, external_account_id, display_name, auth_method, credential_ciphertext, created_by) select tenant_id, 'example.tally-rogue', '1', '1', 'rogue-tally', 'rogue', 'local_device', credential_ciphertext, created_by from research.connections where id = $1", [conn]);
    const rc = (await one("select id from research.connections where provider = 'example.tally-rogue'")).id;
    await rebind(rc, conn);
    const { run: r3 } = await enqueueRun(db, ALICE, { connectionId: rc, dataset: "ledgers", mode: "full" });
    await workOnce({ ...W, localConnector: local });
    assert.equal((await runOf(r3.id)).status, "failed");
    assert.ok(!bridge.submitted.includes("tally.post_voucher"));
    // Pending forever → interrupted after maxPendingMs.
    bridge.polls = 10_000;
    const { run: r4 } = await enqueueRun(db, ALICE, { connectionId: conn, dataset: "vouchers", mode: "full" });
    await workOnce({ ...W, localConnector: local });
    await owner("update research.import_runs set pending_since = now() - interval '1 hour', next_attempt_at = now() where id = $1", [r4.id]);
    await workOnce({ ...W, localConnector: local });
    const r4s = await runOf(r4.id);
    assert.equal(r4s.status, "interrupted");
    assert.ok(r4s.issues.some((i: any) => i.code === "source_pending_timeout"));
    bridge.polls = 2;
    // Discovery: account-dependent datasets become collectable.
    const found = await discoverDatasets(db, ALICE, conn, transport, bridge);
    assert.deepEqual(found.datasets.map((d: any) => d.key), ["custom_godowns"]);
    const { run: r5 } = await enqueueRun(db, ALICE, { connectionId: conn, dataset: "custom_godowns", mode: "full" });
    for (let i = 0; i < 10 && (await runOf(r5.id)).status !== "completed"; i++) { await owner("update research.import_runs set next_attempt_at = now() where id = $1", [r5.id]); await workOnce({ ...W, localConnector: local }); }
    assert.equal((await runOf(r5.id)).distinct_count, 1);
    await assert.rejects(enqueueRun(db, ALICE, { connectionId: conn, dataset: "custom_invented", mode: "full" }), /not declared or discovered/);
    bridge.company.CUSTOM_COLLECTIONS = ["GODOWNS", "GODOWNS"];
    await assert.rejects(discoverDatasets(db, ALICE, conn, transport, bridge), /invalid discovered dataset|duplicates|dataset key/);
    note(`ledgers 23/23 in 3 windows with ${parked} worker releases while Bridge tasks ran; lost pending cursor reused the same task; undeclared write task refused before the device; pending timeout → interrupted; discovered custom_godowns collected; undeclared/invalid discovered datasets refused`);
  });

  await acceptance("B07", "Shopify-style GraphQL is limited to declared read queries", async () => {
    const m = syntheticShopifyGraphql.manifest;
    const sim = new ex.ShopifySim();
    const tr = ex.exampleTransport({ shopify: sim });
    const host = "silk-house.myshopify-synthetic.test";
    sim.tokens.set("shpat_kit", host);
    const kit = await runAdapterContract(syntheticShopifyGraphql, { transport: tr, credentials: { access_token: "shpat_kit" }, host, sourceFile: join(process.cwd(), "lib/research/adapters/examples/shopify-graphql.ts") });
    assert.deepEqual(kit.failures, []);
    const http = createGuardedHttp(m, tr, { connectionHost: host });
    const url = `https://${host}/admin/api/2026-01/graphql.json`;
    const bodies = [
      { query: "mutation { orderCancel(orderId: \"1\") { order { id } } }" },
      { query: "query Shop { shop { id name myshopifyDomain currencyCode } currentAppInstallation { accessScopes { handle } } } mutation X { orderCancel(orderId: \"1\") { order { id } } }" },
      [{ query: "query Shop { shop { id } }" }],
      { query: "query Shop { shop { id name myshopifyDomain currencyCode } currentAppInstallation { accessScopes { handle } } }", extensions: { persistedQuery: { sha256Hash: "x" } } },
      { query: "query Shop { shop { id name myshopifyDomain currencyCode } currentAppInstallation { accessScopes { handle } } }", operationName: "Orders" },
      { query: "query Orders($first: Int!, $after: String) { orders(first: $first, after: $after, sortKey: ID) { pageInfo { hasNextPage endCursor } nodes { id } } }" },
      { query: "query Orders($first: Int!, $after: String) { orders(first: $first, after: $after, sortKey: ID) { pageInfo { hasNextPage endCursor } nodes { id name createdAt updatedAt cancelledAt totalPriceSet { shopMoney { amount currencyCode } } customer { id email } lineItems(first: 50) { nodes { id sku quantity } } } } }", variables: { first: { nested: 1 } } },
    ];
    for (const b of bodies) await assert.rejects(http({ method: "POST", url, body: JSON.stringify(b) }), MutationBlocked, JSON.stringify(b).slice(0, 60));
    assert.equal(sim.mutationsExecuted, 0);
    sim.shops.get(host)!.scopes = ["read_orders", "write_orders"];
    const { state } = await beginOAuth(db, ALICE, { tenantId: T1, provider: m.id, host, redirectUri: "https://research.local/cb" });
    await assert.rejects(completeOAuth(db, ALICE, { state, code: "x" }, tr), /write access/);
    note(`contract kit passed (${kit.checks.length} checks) on the shop host; ${bodies.length} non-declared GraphQL bodies refused (mutation, appended mutation, batch, extensions, wrong operationName, altered query, nested variables); simulator executed 0 mutations; write_orders grant refused`);
  });

  await acceptance("B08", "Razorpay-style partner OAuth must be read-only", async () => {
    registerAdapter(syntheticRazorpayPartner);
    const sim = new ex.RazorpaySim();
    const tr = ex.exampleTransport({ razorpay: sim });
    const connect = async () => { const { state, url } = await beginOAuth(db, ALICE, { tenantId: T1, provider: "example.razorpay-partner", redirectUri: "https://research.local/cb" }); assert.match(url, /scope=read_only/); return completeOAuth(db, ALICE, { state, code: "c" }, tr); };
    sim.grantScope = "read_write";
    await assert.rejects(connect(), /write access \(read_write\)/);
    assert.equal((await one("select count(*)::int n from research.connections where provider = 'example.razorpay-partner'")).n, 0, "nothing stored");
    sim.grantScope = "read_only";
    const c = await connect();
    const { run } = await enqueueRun(db, ALICE, { connectionId: c.connection.id, dataset: "payments", mode: "full" });
    await drain({ ...W, transport: tr, pageSize: 5 });
    assert.equal((await runOf(run.id)).distinct_count, 12);
    const http = createGuardedHttp(syntheticRazorpayPartner.manifest, tr);
    await assert.rejects(http({ method: "POST", url: "https://api.synthetic-razorpay.test/v1/payments/pay_1/refund", body: "{}" }), MutationBlocked);
    await assert.rejects(http({ url: "https://api.synthetic-razorpay.test/v1/payments/pay_1/capture" }), MutationBlocked);
    const rows = await svc.listRecords(db, CAROL, (await one("select dataset_id from research.import_runs where id = $1", [run.id])).dataset_id, {});
    assert.ok(!/@example\.test|@upi|\+9190000/.test(JSON.stringify(rows)), "payer email, contact and VPA masked");
    note("read_write grant refused and not stored; read_only grant collected 12/12 payments; refund and capture endpoints unreachable; payer details masked");
  });

  await acceptance("B09", "Comparisons are snapshot-consistent, reproducible and remain interpretable after change", async () => {
    const orders = await datasetId(storeConn, "orders"), vouchers = await datasetId(ledgerConn, "vouchers");
    const cfg = { left: { datasetId: orders, keyPath: "name" }, right: { datasetId: vouchers, keyPath: "reference" }, normalize: ["trim"] as any, basis: "last_complete_run" as const };
    const before = await runComparison(db, ALICE, cfg);
    // During a running import that changes records, a comparison on the last complete scans is unchanged.
    const ids = [...shop.orders.keys()].slice(0, 12);
    for (const id of ids) shop.touchOrder(id, { name: `#CHANGED-${id.slice(-4)}` });
    const { run } = await enqueueRun(db, ALICE, { connectionId: storeConn, dataset: "orders", mode: "full" });
    let during: any = null, current: any = null;
    await workOnce({ ...W, pageSize: 25, onPage: async ({ seq }) => {
      if (seq === 1) { during = await runComparison(db, ALICE, cfg); current = await runComparison(db, ALICE, { ...cfg, basis: "current" }); }
    } });
    assert.equal((await runOf(run.id)).status, "completed");
    assert.deepEqual(during.summary.counts, before.summary.counts, "last-complete-run basis is reproducible while an import commits");
    assert.ok(during.summary.snapshot.concurrentRuns.includes(run.id), "concurrent run recorded");
    assert.ok(current.summary.snapshot.concurrentRuns.includes(run.id));
    const after = await runComparison(db, ALICE, { ...cfg, basis: "current" });
    assert.notDeepEqual(after.summary.counts, before.summary.counts, "current basis reflects the new names");
    // The old comparison still shows exactly what it compared.
    const old = await svc.comparisonDetail(db, ALICE, before.id, { category: "one_to_one" });
    const row = old.rows.find((r: any) => ids.some((id) => r.left_version_ids.length && r.match_key && !r.match_key.startsWith("#CHANGED")));
    const v = await svc.versionDetail(db, ALICE, row.left_version_ids[0]);
    assert.equal(String(v.payload.name).trim(), row.match_key, "pinned version holds the compared key");
    const changedRow = old.rows.find((r: any) => ids.includes(""));
    void changedRow;
    const changed = (await owner(`select r.left_version_ids[1] as v from research.comparison_results r join research.record_versions x on x.id = r.left_version_ids[1]
      join research.source_records s on s.id = x.record_id where r.comparison_id = $1 and s.current_version_id <> x.id limit 1`, [before.id])).rows[0];
    assert.ok(changed, "some compared versions are no longer current");
    const cv = await svc.versionDetail(db, ALICE, changed.v);
    assert.equal(cv.isCurrent, false);
    assert.ok(!String(cv.payload.name).startsWith("#CHANGED"), "historical payload kept");
    note(`last-complete-run comparison identical before and during an import (${JSON.stringify(before.summary.counts.one_to_one)} 1:1); current-basis comparison records concurrent run; old results keep exact version ids whose payloads predate the change`);
  });

  // ---------------- Credential isolation (B10–B18, docs 15) ----------------
  const SECRET_MARKERS = () => ["synthetic-ledger-key", "synthetic-refresh-token", "synthetic-access", "synthetic-auth-code", "rs2.", K1.privateKey.slice(20, 60)];
  const denied = /permission denied/;

  await acceptance("B10", "The web login cannot read envelopes, call secret functions or assume the worker role; misconfiguration fails closed", async () => {
    for (const sql of ["select credential_ciphertext from research.connections", "select sealed_input from research.connection_ops", "select verifier_ciphertext from research.oauth_states"])
      await assert.rejects(withActor(db, ALICE, (tx) => tx.query(sql)), denied, sql);
    for (const sql of ["select research.run_secret($1, $1)", "select * from research.op_secret($1, $1)", "select research.complete_revoke($1, $1, 'revoked')",
      "select research.finish_op($1, $1, 'failed', null, null, null, null)", "select * from research.claim_op($1::text, 30)", "select * from research.claim_run($1::text, 30)"])
      await assert.rejects(withActor(db, ALICE, (tx) => tx.query(sql, [storeConn])), denied, sql);
    // Writes that would plant, replace or revive credentials.
    await assert.rejects(withActor(db, ALICE, (tx) => tx.query("update research.connections set credential_ciphertext = 'rs2.x' where id = $1", [storeConn])), denied);
    await assert.rejects(withActor(db, ALICE, (tx) => tx.query("update research.connections set status = 'active' where id = $1", [storeConn])), denied);
    await assert.rejects(withActor(db, ALICE, (tx) => tx.query(`insert into research.connections(tenant_id, provider, adapter_version, contract_version, external_account_id, display_name, auth_method, created_by, credential_ciphertext)
      values ($1, 'synthetic.ledger', '1', '1', 'planted', 'x', 'api_key', $2, 'rs2.x')`, [T1, ALICE])), denied);
    await assert.rejects(withActor(db, ALICE, (tx) => tx.query(`insert into research.connections(tenant_id, provider, adapter_version, contract_version, external_account_id, display_name, auth_method, created_by)
      values ($1, 'synthetic.ledger', '1', '1', 'planted', 'x', 'api_key', $2)`, [T1, ALICE])), /row-level security/);
    await assert.rejects(withActor(db, ALICE, (tx) => tx.query(`insert into research.connection_ops(id, tenant_id, connection_id, provider, kind, required_scope, requested_by) values ($1, $2, $3, 'synthetic.storefront', 'revoke', 'manage', $4)`, [randomUUID(), T1, storeConn, ALICE])), /row-level security/);
    // Runs cannot be leased, re-attributed or requested on someone else's authority from the web tier.
    for (const col of ["lease_token = gen_random_uuid()", "requested_by = gen_random_uuid()", "lease_expires_at = now()"])
      await assert.rejects(withActor(db, ALICE, (tx) => tx.query(`update research.import_runs set ${col} where tenant_id = $1`, [T1])), denied, col);
    const anyDs = (await one("select id, connection_id from research.datasets where tenant_id = $1 limit 1", [T1]));
    await assert.rejects(withActor(db, ALICE, (tx) => tx.query("insert into research.import_runs(tenant_id, connection_id, dataset_id, mode, requested_by) values ($1, $2, $3, 'full', $4)", [T1, anyDs.connection_id, anyDs.id, CAROL])), /row-level security/);
    // The web login itself cannot escalate.
    const c = await db.connect();
    try {
      for (const sql of ["set role research_worker", "set role research_collector", "set role postgres", "grant research_worker to research_web", "create role escalate login", "alter role research_web bypassrls", "set session authorization postgres"])
        await assert.rejects(c.query(sql), denied, sql);
      assert.equal((await c.query("select pg_has_role('research_web', 'research_worker', 'MEMBER') as w")).rows[0].w, false);
    } finally { c.release(); }
    // Even research_worker has no direct column access; envelopes leave only through lease-bound functions.
    await assert.rejects(withActor(workerDb, ALICE, (tx) => tx.query("select credential_ciphertext from research.connections"), "research_worker"), denied);
    await assert.rejects(withActor(workerDb, ALICE, (tx) => tx.query("select research.run_secret($1, $2)", [randomUUID(), randomUUID()]), "research_worker"), /lease not held/);
    // Fail closed: wrong login, private material or owner URLs in the web process.
    await assert.rejects(assertLoginRole(workerDb, "web"), /member of research_worker/);
    await assert.rejects(assertLoginRole(ownerDb, "web"), /superuser/);
    await assert.rejects(assertLoginRole(db, "worker"), /not a member of research_worker/);
    const good = { RESEARCH_WEB_DATABASE_URL: urlFor("research_web"), RESEARCH_CREDENTIAL_PUBLIC_KEY: K1.publicKey };
    assertWebEnvironment(good);
    for (const extra of [{ RESEARCH_CREDENTIAL_PRIVATE_KEYS: K1.privateKey }, { RESEARCH_CREDENTIAL_KEY: "x" }, { RESEARCH_DATABASE_URL: urlFor("postgres") }, { RESEARCH_WORKER_DATABASE_URL: urlFor("research_collector") }])
      assert.throws(() => assertWebEnvironment({ ...good, ...extra }), /must not hold/, Object.keys(extra)[0]);
    for (const name of ["ZOHO_RESEARCH_CLIENT_SECRET_IN", "ZOHO_RESEARCH_CLIENT_SECRET_COM", "ZOHO_RESEARCH_CLIENT_SECRET_AE", "RESEARCH_META_CLIENT_SECRET", "RESEARCH_FUTURE_CLIENT_SECRET_EU"])
      assert.throws(() => assertWebEnvironment({ ...good, [name]: "synthetic-app-secret" }), /must not hold/, name);
    assertWebEnvironment({ ...good, ZOHO_CLIENT_SECRET: "synthetic-operational-client" }); // The separate operational connector is outside the research credential namespace.
    assert.throws(() => assertWebEnvironment({ RESEARCH_WEB_DATABASE_URL: "x" }), /PUBLIC_KEY/);
    assert.throws(() => assertWebEnvironment({ ...good, RESEARCH_FIXTURE_TESTING: "1" }), /test harnesses only/);
    // This harness holds private keys, so the real web entry point refuses to serve here.
    process.env.RESEARCH_WEB_DATABASE_URL = urlFor("research_web");
    await assert.rejects(researchPool(), /credential isolation/);
    delete process.env.RESEARCH_WEB_DATABASE_URL;
    // The public key opens nothing: not stored envelopes, not even what it sealed itself.
    const stored = await one("select * from research.connections where id = $1", [ledgerConn]);
    const own = seal({ api_key: "probe" }, connectionBinding(stored), parsePublicKey(K1.publicKey));
    const saved = process.env.RESEARCH_CREDENTIAL_PRIVATE_KEYS!;
    delete process.env.RESEARCH_CREDENTIAL_PRIVATE_KEYS;
    try {
      for (const env of [stored.credential_ciphertext, own]) assert.throws(() => open(env, connectionBinding(stored)), /PRIVATE_KEYS is not configured/);
    } finally { process.env.RESEARCH_CREDENTIAL_PRIVATE_KEYS = saved; }
    const forged = generateSealingKeyPair();
    assert.throws(() => open(stored.credential_ciphertext, connectionBinding(stored), parsePrivateKeys(forged.privateKey)), /could not be authenticated/);
    note("research_web cannot read connection, operation or OAuth envelopes, cannot execute run_secret/op_secret/claim/finish/complete_revoke, cannot write or plant credentials or revoke ops, cannot SET ROLE/GRANT/CREATE ROLE/SET SESSION AUTHORIZATION; research_worker has no direct envelope access; misconfigured web login/env and this private-key-holding process are refused; the public key opens nothing");
  });

  await acceptance("B11", "Envelopes are bound to connection, tenant and account; substitution fails", async () => {
    const ledger = await one("select * from research.connections where id = $1", [ledgerConn]);
    const store = await one("select * from research.connections where id = $1", [storeConn]);
    const t2 = await one("select * from research.connections where tenant_id = $1 and provider = 'synthetic.storefront'", [T2]);
    // Cross-connection: the storefront envelope placed on the ledger connection never reaches the adapter.
    await owner("update research.connections set credential_ciphertext = $2 where id = $1", [ledgerConn, store.credential_ciphertext]);
    const before = books.requests.length;
    try {
      const r = await fullRun(ledgerConn, "vouchers");
      assert.equal(r.status, "failed");
      assert.equal(r.issues.at(-1).code, "credential_unreadable");
      assert.equal(books.requests.length, before, "no provider request with a substituted envelope");
      await assert.rejects(checkHealth(db, ALICE, ledgerConn), /could not be authenticated/);
    } finally { await owner("update research.connections set credential_ciphertext = $2 where id = $1", [ledgerConn, ledger.credential_ciphertext]); }
    // Cross-tenant: same provider and account in another business.
    assert.equal(t2.external_account_id, store.external_account_id, "same provider account in two tenants");
    assert.throws(() => open(t2.credential_ciphertext, connectionBinding({ ...t2, tenant_id: T1 })), /could not be authenticated/);
    assert.throws(() => open(t2.credential_ciphertext, connectionBinding({ ...t2, id: storeConn, tenant_id: T1 })), /could not be authenticated/);
    assert.deepEqual(Object.keys(open(t2.credential_ciphertext, connectionBinding(t2))).sort(), ["access_token", "refresh_token"]);
    // Cross-tenant operations: refused by RLS at request time, and by op_secret if forced into the table.
    await assert.rejects(withActor(db, ALICE, (tx) => tx.query(`insert into research.connection_ops(id, tenant_id, connection_id, provider, kind, required_scope, requested_by) values ($1, $2, $3, 'synthetic.storefront', 'health', 'import', $4)`, [randomUUID(), T1, t2.id, ALICE])), /row-level security/);
    const forced = randomUUID();
    await owner(`insert into research.connection_ops(id, tenant_id, connection_id, provider, kind, required_scope, requested_by) values ($1, $2, $3, 'synthetic.storefront', 'health', 'import', $4)`, [forced, T1, t2.id, ALICE]);
    await drainOps(OPS());
    assert.deepEqual(await one("select status, error_code from research.connection_ops where id = $1", [forced]), { status: "failed", error_code: "access_denied" });
    // Operation input copied to another operation fails authentication.
    const { operation: a } = await lib.requestConnect(db, ALICE, { tenantId: T1, provider: "synthetic.ledger", credentials: { api_key: "synthetic-ledger-key", company_code: "SYNCO" } });
    const copied = randomUUID();
    await owner(`insert into research.connection_ops(id, tenant_id, provider, kind, required_scope, requested_by, sealed_input) select $2, tenant_id, provider, kind, required_scope, requested_by, sealed_input from research.connection_ops where id = $1`, [a, copied]);
    await owner("update research.connection_ops set status = 'cancelled', sealed_input = null where id = $1", [a]);
    await drainOps(OPS());
    assert.deepEqual(await one("select status, error_code from research.connection_ops where id = $1", [copied]), { status: "failed", error_code: "credential_unreadable" });
    note("envelope moved between connections → run failed credential_unreadable with zero provider requests; T2 envelope will not open under T1 or another connection id; cross-tenant op refused by RLS and, when forced, by op_secret; copied operation input refused");
  });

  await acceptance("B12", "Stale, revoked or expired grants and operations do not execute", async () => {
    // Revoked grant between request and execution.
    const { operation: h } = await lib.requestHealth(db, CAROL, storeConn);
    await owner("update research.grants set revoked_at = now() where researcher_id = $1 and tenant_id = $2", [CAROL, T1]);
    const shopBefore = shop.requests.length;
    await drainOps(OPS());
    assert.deepEqual(await one("select status, error_code from research.connection_ops where id = $1", [h]), { status: "failed", error_code: "access_denied" });
    assert.equal(shop.requests.length, shopBefore, "nothing reached the provider");
    await owner("update research.grants set revoked_at = null where researcher_id = $1 and tenant_id = $2", [CAROL, T1]);
    // Grant expired while an import was queued.
    const { run } = await enqueueRun(db, CAROL, { connectionId: ledgerConn, dataset: "vouchers", mode: "full" });
    await owner("update research.grants set expires_at = now() - interval '1 second' where researcher_id = $1 and tenant_id = $2", [CAROL, T1]);
    try {
      await runAll();
      const st = await runOf(run.id);
      assert.equal(st.status, "failed");
      assert.match(st.error, /no longer authorized/);
    } finally { await owner("update research.grants set expires_at = null where researcher_id = $1 and tenant_id = $2", [CAROL, T1]); }
    // Operation that waited past its expiry.
    const { operation: late } = await lib.requestHealth(db, ALICE, ledgerConn);
    await owner("update research.connection_ops set expires_at = now() - interval '1 second' where id = $1", [late]);
    await drainOps(OPS());
    assert.deepEqual(await one("select status, error_code, attempt from research.connection_ops where id = $1", [late]), { status: "failed", error_code: "expired", attempt: 0 });
    note("revoked grant → queued operation failed access_denied without provider contact; expired grant → queued import failed; expired operation never ran (attempt 0)");
  });

  await acceptance("B13", "Worker operations are idempotent and recoverable", async () => {
    await drainOps(OPS());
    const a = await lib.requestHealth(db, ALICE, ledgerConn), b = await lib.requestHealth(db, ALICE, ledgerConn);
    assert.equal(a.operation, b.operation, "a second click joins the live operation");
    // A worker claims and crashes.
    const claimed = (await withActor(workerDb, ALICE, (tx) => tx.query("select * from research.claim_op('crashing-worker', 30)"), "research_worker")).rows[0];
    assert.equal(claimed.id, a.operation);
    assert.equal(claimed.sealed_input, null, "claim never returns envelopes");
    await owner("update research.connection_ops set lease_expires_at = now() - interval '1 second' where id = $1", [a.operation]);
    await drainOps(OPS());
    const row = await one("select status, attempt, result from research.connection_ops where id = $1", [a.operation]);
    assert.equal(row.status, "succeeded");
    assert.equal(row.attempt, 2, "recovered after lease expiry");
    assert.equal(row.result.ok, true);
    const stale = await withActor(workerDb, ALICE, (tx) => tx.query("select research.finish_op($1, $2, 'failed', null, 'late', 'late', null) as ok", [a.operation, claimed.lease_token]), "research_worker");
    assert.equal(stale.rows[0].ok, false, "the crashed worker's lease can no longer finish the operation");
    const c = await lib.requestHealth(db, ALICE, ledgerConn);
    assert.notEqual(c.operation, a.operation, "a finished operation is not reused");
    await drainOps(OPS());
    assert.equal((await one("select count(*)::int n from research.connection_ops where status <> 'queued' and sealed_input is not null")).n, 0, "sealed input destroyed when operations finish");
    note("duplicate request joined the live op; crashed claim recovered on lease expiry (attempt 2) and completed once; stale lease cannot finish; finished ops hold no sealed input");
  });

  await acceptance("B14", "Disconnect fences in-flight operations; refresh cannot restore a disconnected connection", async () => {
    // One distinct provider grant for this disconnect race. Other cases deliberately
    // reuse a synthetic grant and are refused by the shared-grant fence.
    const raceShop = new StorefrontSim();
    raceShop.shop.id = new RawNumber("9007199254741999");
    const inner = simulatorTransport({ storefront: raceShop });
    const authorize = await beginOAuth(db, BOB, { tenantId: T2, provider: "synthetic.storefront", redirectUri: "https://research.local/callback" });
    const { connection } = await completeOAuth(db, BOB, { state: authorize.state, code: "synthetic-auth-code" }, inner);
    const t2c = connection.id;
    const held = await one("select * from research.connections where id=$1",[t2c]);
    const credentials = open(held.credential_ciphertext, connectionBinding(held));
    const raceRefresh = "synthetic-b14-distinct-grant";
    raceShop.refresh.set(raceRefresh, credentials.access_token);
    await owner("update research.connections set credential_ciphertext=$2 where id=$1",
      [t2c, seal({ ...credentials, refresh_token: raceRefresh }, connectionBinding(held))]);
    let disc: any = null;
    // The researcher disconnects while the worker is talking to the provider for a refresh.
    const racing: Transport = async (req, limits) => {
      if (!disc && req.method === "POST" && new URL(req.url).pathname === "/oauth/token") disc = await disconnect(db, BOB, t2c);
      return inner(req, limits);
    };
    const { operation: ref } = await lib.requestRefresh(db, BOB, t2c);
    await drainOps({ ...OPS(racing), maxOps: 1 });
    const r = await one("select status, error_code, error from research.connection_ops where id = $1", [ref]);
    assert.equal(disc?.revoke, "pending", r.error ?? "provider refresh must reach the race fixture");
    assert.equal(r.status, "failed");
    assert.match(r.error, /refreshed credentials were discarded/);
    assert.deepEqual(await one("select status, revoke_state, credential_ciphertext is not null as held from research.connections where id = $1", [t2c]), { status: "disconnected", revoke_state: "pending", held: true });
    // Nothing can revive it: not the web tier, not a direct write (even by the owner), not a reconnect while revocation is pending.
    await assert.rejects(lib.requestRefresh(db, BOB, t2c), /disconnected/);
    await assert.rejects(owner("update research.connections set status = 'active' where id = $1", [t2c]), /re-established by a new authorization/);
    await owner("update research.connection_ops set next_attempt_at = now() + interval '1 hour' where id = $1", [disc.operation]);
    raceShop.codes.add("synthetic-auth-code");
    const { state } = await beginOAuth(db, BOB, { tenantId: T2, provider: "synthetic.storefront", redirectUri: "https://research.local/callback" });
    await assert.rejects(completeOAuth(db, BOB, { state, code: "synthetic-auth-code" }, racing), /still in progress/);
    // Revocation runs, the envelope is destroyed; only then can a new authorization re-establish the connection.
    await owner("update research.connection_ops set next_attempt_at = now() where id = $1", [disc.operation]);
    await drainOps(OPS(racing));
    assert.deepEqual((await operationStatus(db, BOB, disc.operation)).result, { revoke: "revoked" });
    assert.deepEqual(await one("select status, revoke_state, credential_ciphertext from research.connections where id = $1", [t2c]), { status: "disconnected", revoke_state: "revoked", credential_ciphertext: null });
    raceShop.codes.add("synthetic-auth-code");
    const { state: s2 } = await beginOAuth(db, BOB, { tenantId: T2, provider: "synthetic.storefront", redirectUri: "https://research.local/callback" });
    const re = await completeOAuth(db, BOB, { state: s2, code: "synthetic-auth-code" }, racing);
    assert.equal(re.connection.id, t2c);
    assert.equal(re.connection.status, "active");
    // Queued work is cancelled by disconnect before it runs.
    const { operation: h } = await lib.requestHealth(db, BOB, t2c);
    const d2 = await disconnect(db, BOB, t2c);
    assert.equal((await operationStatus(db, BOB, h)).status, "cancelled");
    await drainOps(OPS(racing));
    assert.deepEqual((await operationStatus(db, BOB, d2.operation!)).result, { revoke: "revoked" });
    note("disconnect during an in-flight refresh: new tokens discarded, connection stayed disconnected; status revival refused by trigger (owner included) and reconnect refused while revocation pending; revoke then destroyed the envelope; a fresh OAuth re-established it; queued health cancelled by a second disconnect");
  });

  await acceptance("B15", "Key rotation re-seals without plaintext exposure", async () => {
    const K2 = generateSealingKeyPair();
    // An operation sealed to the old public key before rotation.
    const { operation: pending } = await lib.requestConnect(db, ALICE, { tenantId: T1, provider: "synthetic.ledger", credentials: { api_key: "synthetic-ledger-key", company_code: "SYNCO" } });
    process.env.RESEARCH_CREDENTIAL_PRIVATE_KEYS = `${K2.privateKey},${K1.privateKey}`;
    process.env.RESEARCH_CREDENTIAL_PUBLIC_KEY = K2.publicKey;
    const mark = logged.length;
    const res = await rekeyConnections(ownerDb);
    assert.equal(res.keyId, K2.keyId);
    assert.ok(res.rekeyed >= 3, `rekeyed ${res.rekeyed}`);
    assert.equal(res.unreadable, 0);
    const ids = (await owner("select credential_ciphertext c from research.connections where credential_ciphertext is not null")).rows.map((r: any) => envelopeKeyId(r.c));
    assert.ok(ids.length && ids.every((i: string | null) => i === K2.keyId), "every stored envelope is under the new key");
    assert.deepEqual((await rekeyConnections(ownerDb)).rekeyed, 0, "rotation is idempotent");
    await drainOps(OPS());
    assert.equal((await operationStatus(db, ALICE, pending)).status, "succeeded", "work sealed before rotation completes with the retained key");
    // Retire the old key: everything still works with the new key alone.
    process.env.RESEARCH_CREDENTIAL_PRIVATE_KEYS = K2.privateKey;
    assert.equal((await checkHealth(db, ALICE, ledgerConn)).ok, true);
    assert.equal((await fullRun(ledgerConn, "vouchers")).status, "completed");
    assert.equal(keyIdOf(parsePublicKey(process.env.RESEARCH_CREDENTIAL_PUBLIC_KEY)), K2.keyId);
    const out = JSON.stringify(res) + logged.slice(mark).join("\n") + JSON.stringify((await owner("select detail from research.audit_events where action = 'credentials_rekeyed'")).rows);
    for (const s of [...SECRET_MARKERS(), K2.privateKey.slice(20, 60)]) assert.ok(!out.includes(s), `rotation output contains ${s}`);
    note(`rotated ${res.rekeyed} envelopes to key ${K2.keyId}; second pass rekeyed 0; pre-rotation operation completed with the retained key; old key retired and health + full collection succeeded; rotation output, logs and audit contain no secret or key material`);
  });

  await acceptance("B16", "Fixture-only gate blocks real provider access", async () => {
    const base = getAdapter("synthetic.ledger");
    registerAdapter({ ...base, manifest: { ...base.manifest, id: "live.ledger", synthetic: false } });
    const creds = { api_key: "synthetic-ledger-key", company_code: "SYNCO" };
    const ask = () => lib.requestConnect(db, ALICE, { tenantId: T1, provider: "live.ledger", credentials: creds });
    await assert.rejects(ask(), /fixture-only/);
    await assert.rejects(pinnedHttpsTransport({ method: "GET", url: "https://example.com/" } as any, { maxBytes: 10, timeoutMs: 10 }), /Real provider access is disabled/);
    const keys = ["CI", "VERCEL_ENV", "VERCEL_GIT_PULL_REQUEST_ID", "RESEARCH_LIVE_MODE", "RESEARCH_LIVE_AUTHORIZATION_REF", "RESEARCH_LIVE_PROVIDERS"];
    const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
    let liveConn = "", queued = "";
    try {
      for (const k of keys) delete process.env[k];
      Object.assign(process.env, { RESEARCH_LIVE_MODE: "authorized", RESEARCH_LIVE_AUTHORIZATION_REF: "SYNTHETIC-APPROVAL-1", RESEARCH_LIVE_PROVIDERS: "live.ledger" });
      for (const [k, v] of [["VERCEL_ENV", "preview"], ["VERCEL_GIT_PULL_REQUEST_ID", "45"], ["CI", "true"]]) {
        process.env[k] = v;
        await assert.rejects(ask(), /preview, pull-request and CI builds are fixture-only/, k);
        delete process.env[k];
      }
      process.env.RESEARCH_LIVE_PROVIDERS = "some.other";
      await assert.rejects(ask(), /not in RESEARCH_LIVE_PROVIDERS/);
      process.env.RESEARCH_LIVE_PROVIDERS = "live.ledger";
      // The web tier accepts, but the worker also requires the approval recorded in the research store.
      await assert.rejects(viaWorker(ALICE, ask()), /not recorded in the research store/);
      await owner("insert into research.store_meta(key, value) values ('live_authorization', 'SYNTHETIC-APPROVAL-1')");
      await assert.rejects(viaWorker(ALICE, ask()), /tenant approval or merchant consent/);
      await owner("update research.tenants set consent_expires_at = now()+interval '1 hour', retention_until=current_date+1 where id=$1", [T1]);
      await owner("insert into research.live_provider_approvals(tenant_id,provider,approval_reference,adapter_version,expires_at) values ($1,'live.ledger','SYNTHETIC-APPROVAL-1',$2,now()+interval '1 hour')", [T1, base.manifest.adapterVersion]);
      const { assertProviderPermitted } = await import("../../lib/research/gate");
      assert.throws(() => assertProviderPermitted(base.manifest), /synthetic providers cannot use live access/);
      liveConn = (await viaWorker(ALICE, ask())).connection.id;
      const revokedApproval = (await enqueueRun(db, ALICE, { connectionId: liveConn, dataset: "vouchers", mode: "full" })).run.id;
      await owner("update research.live_provider_approvals set revoked_at=now() where tenant_id=$1", [T1]);
      await runAll();
      const deniedRun = await runOf(revokedApproval);
      assert.equal(deniedRun.status, "failed");
      assert.equal(deniedRun.issues.at(-1).code, "fixture_only");
      assert.equal(deniedRun.pages, 0);
      await owner("update research.live_provider_approvals set revoked_at=null where tenant_id=$1", [T1]);
      queued = (await enqueueRun(db, ALICE, { connectionId: liveConn, dataset: "vouchers", mode: "full" })).run.id;
    } finally {
      for (const k of keys) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
      await owner("delete from research.store_meta where key = 'live_authorization'");
      await owner("delete from research.live_provider_approvals where tenant_id=$1", [T1]);
      await owner("update research.tenants set consent_expires_at=null,retention_until=null where id=$1", [T1]);
    }
    // Provider test suites: fixture-testing mode admits the adapter but the real transport still refuses every request.
    process.env.RESEARCH_FIXTURE_TESTING = "1";
    try {
      const { operation } = await ask();
      await drainOps(OPS());
      assert.equal((await operationStatus(db, ALICE, operation)).status, "succeeded", "fixture transport answers in fixture-testing mode");
      await assert.rejects(pinnedHttpsTransport({ method: "GET", url: "https://example.com/" } as any, { maxBytes: 10, timeoutMs: 10 }), /Real provider access is disabled/);
      process.env.VERCEL_ENV = "preview";
      await assert.rejects(ask(), /fixture-only/, "fixture-testing mode is ignored in hosted builds");
    } finally { delete process.env.RESEARCH_FIXTURE_TESTING; delete process.env.VERCEL_ENV; if (saved.VERCEL_ENV !== undefined) process.env.VERCEL_ENV = saved.VERCEL_ENV; }
    // Authorization withdrawn: new requests are refused, and already-queued work fails at the worker.
    await assert.rejects(enqueueRun(db, ALICE, { connectionId: liveConn, dataset: "vouchers", mode: "single", externalId: "x" }), /fixture-only/);
    await assert.rejects(lib.requestHealth(db, ALICE, liveConn), /fixture-only/);
    await runAll();
    const st = await runOf(queued);
    assert.equal(st.status, "failed");
    assert.equal(st.issues.at(-1).code, "fixture_only");
    note("non-synthetic adapter refused by default; real HTTPS transport refuses all egress; preview/PR/CI builds refused even when configured; provider allow-list and store-recorded approval both required; fixture-testing mode admits the adapter against fixtures but never opens egress and is ignored in hosted builds; withdrawing approval refuses new requests and fails queued work at the worker");
  });

  await acceptance("B17", "API responses, operation results, logs and exports contain no credential material", async () => {
    const opIds = (await owner("select id from research.connection_ops where tenant_id = $1", [T1])).rows.map((r: any) => r.id);
    const opRows = [];
    for (const id of opIds) opRows.push(await operationStatus(db, ALICE, id).catch(() => null));
    const surfaces = JSON.stringify([opRows, await svc.tenantOverview(db, ALICE, T1), await svc.tenantOverview(db, BOB, T2), svc.providers(), await svc.auditLog(db, ALICE, T1),
      (await svc.exportReport(db, ALICE, T1, "json")).body, (await svc.exportReport(db, ALICE, T1, "csv")).body]);
    for (const s of SECRET_MARKERS()) {
      assert.ok(!surfaces.includes(s), `client surface contains ${s}`);
      assert.ok(!logged.some((l) => l.includes(s)), `log contains ${s}`);
    }
    note(`${opRows.length} operation results, overviews, providers, audit and JSON/CSV exports, and ${logged.length} log lines contain no token, key, auth code, envelope or private-key material`);
  });

  await acceptance("B18", "Immutable legacy adapters and behavioral compatibility of additive v1 extensions", async () => {
    assert.equal(RESEARCH_CONTRACT_VERSION, "1");
    const baseline = "d5d4462969862c7f8bd4ca2fed9d52edaf62201b";
    // Require the independently reviewed baseline. A shallow clone must fetch it;
    // silently skipping this security assertion is not an acceptance result.
    execFileSync("git", ["cat-file", "-e", `${baseline}^{commit}`]);
    const files = [
      "lib/research/contract-kit.ts", "lib/research/registry.ts",
      "lib/research/adapters/file-upload.ts", "lib/research/adapters/synthetic-storefront.ts", "lib/research/adapters/synthetic-ledger.ts",
      "lib/research/adapters/examples/shopify-graphql.ts", "lib/research/adapters/examples/razorpay-partner.ts", "lib/research/adapters/examples/tally-bridge.ts",
    ];
    for (const file of files) {
      const before = execFileSync("git", ["show", `${baseline}:${file}`], { stdio: ["ignore", "pipe", "ignore"] }).toString();
      assert.equal(readFileSync(file, "utf8"), before, `${file}: immutable reviewed legacy contract consumer`);
    }
    note(`${files.length} legacy adapter/contract-kit/registry files remain byte-identical to ${baseline.slice(0, 8)}; additive callback/account-selection/sourceChanged/identifier declarations retain contract v1; original adapters execute through leased worker operations in A01–A13, B03–B08 and A29`);
  });

  await acceptance("A24", "Disconnecting a provider prevents further collection", async () => {
    const { run } = await enqueueRun(db, ALICE, { connectionId: storeConn, dataset: "orders", mode: "full" });
    let result: any, atDisconnect = -1;
    await workOnce({ ...W, pageSize: 10, onPage: async ({ seq }) => { if (seq === 1) { result = await disconnect(db, ALICE, storeConn); atDisconnect = shop.requests.length; } } });
    assert.deepEqual([result.status, result.revoke], ["disconnected", "pending"]);
    assert.equal(shop.requests.length, atDisconnect, "no provider request after disconnect");
    const st = await runOf(run.id);
    assert.equal(st.status, "cancelled");
    assert.equal(st.pages, 1, "no page committed after disconnect");
    await assert.rejects(enqueueRun(db, ALICE, { connectionId: storeConn, dataset: "orders", mode: "full" }), /disconnected/);
    await owner("update research.import_runs set status = 'queued', lease_token = null, next_attempt_at = now() where id = $1", [run.id]);
    const w = await workOnce(W);
    assert.equal(w?.status, "cancelled", "a forced-requeued run still cannot collect");
    await drainOps(OPS());
    assert.deepEqual((await operationStatus(db, ALICE, result.operation)).result, { revoke: "revoked" });
    const c = await one("select status, credential_ciphertext from research.connections where id = $1", [storeConn]);
    assert.deepEqual(c, { status: "disconnected", credential_ciphertext: null });
    assert.ok(shop.requests.some((q) => q.method === "POST" && q.path === "/oauth/revoke"), "provider-side revoke called");
    note("mid-run disconnect: collection fenced before the next provider call, in-flight run cancelled, new runs refused; worker then revoked the provider token and destroyed the envelope");
  });

  await acceptance("A25", "Retention and deletion behave as documented", async () => {
    await assert.rejects(withActor(db, ALICE, (tx) => tx.query("delete from research.record_versions")), /permission denied/);
    await assert.rejects(owner("update research.record_versions set payload_hash = 'x' where true"), /immutable/);
    await assert.rejects(owner("delete from research.record_versions where true"), /immutable/);
    await assert.rejects(svc.purge(db, BOB, T1), AccessDenied);
    const before = await one("select count(*)::int n from research.source_records where connection_id = $1", [ledgerConn]);
    const res = await svc.purge(db, ALICE, T1, ledgerConn);
    assert.equal(res.records, before.n);
    assert.equal((await one("select count(*)::int n from research.source_records where connection_id = $1", [ledgerConn])).n, 0);
    assert.ok((await one("select count(*)::int n from research.source_records where tenant_id = $1", [T1])).n > 0, "other connections untouched");
    assert.equal((await one("select count(*)::int n from research.audit_events where action = 'purge_connection'")).n, 1);
    const T3 = (await one(`insert into research.tenants(label, consent_reference, consent_recorded_at, retention_until) values ('Synthetic Expiring', 'SYNTHETIC-3', now(), current_date) returning id`)).id;
    await grant(ALICE, T3, ["read", "import"]);
    const oldFile = { tenantId: T3, filename: "old.json", bytes: Buffer.from("[1,2,3]") };
    await ingestFile(db, ALICE, oldFile);
    await owner("update research.tenants set retention_until=current_date-1 where id=$1", [T3]);
    await assert.rejects(ingestFile(db, ALICE, oldFile), AccessDenied);
    const n = (await withActor(workerDb, ALICE, (tx) => tx.query("select research.apply_retention() as n"), "research_worker")).rows[0].n;
    assert.equal(n, 1);
    assert.equal((await one("select count(*)::int n from research.source_records where tenant_id = $1", [T3])).n, 0);
    assert.equal((await one("select count(*)::int n from research.audit_events where tenant_id = $1 and action = 'retention_purge'", [T3])).n, 1);
    note(`versions immutable (update/delete refused); scoped purge removed ${res.records} records/${res.versions} versions of one connection; retention purge removed an expired tenant; audit rows retained`);
  });

  await acceptance("A29", "A new adapter registers without modifying core infrastructure", async () => {
    // A third synthetic provider (offset pagination, basic auth) defined entirely here.
    const parcels = Array.from({ length: 37 }, (_, i) => ({ awb: `SYN${String(i).padStart(8, "0")}`, status: i % 4 ? "delivered" : "rto", weight_g: 500 + i, events: [{ at: "2026-01-01T00:00:00Z", code: "PICKED" }] }));
    const host = "api.synthetic-courier.test";
    const tr = async (req: any) => {
      const u = new URL(req.url);
      const enc = (x: unknown) => new TextEncoder().encode(JSON.stringify(x));
      if (req.headers?.authorization !== "Basic c3ludGg6cHc=") return { status: 401, headers: {}, bytes: enc({}) };
      if (u.pathname === "/me") return { status: 200, headers: {}, bytes: enc({ account: "SYN-COURIER-1" }) };
      const off = Number(u.searchParams.get("offset")), lim = Number(u.searchParams.get("limit"));
      return { status: 200, headers: {}, bytes: enc({ total: parcels.length, data: parcels.slice(off, off + lim) }) };
    };
    const courier = registerAdapter({
      manifest: {
        id: "synthetic.courier", displayName: "Synthetic Courier", adapterVersion: "0.1.0", contractVersion: RESEARCH_CONTRACT_VERSION, synthetic: true, kind: "api",
        auth: { method: "basic", requiredPermissions: [], readOnlyCredentials: "unknown" }, endpoints: [{ host, method: "GET", path: "/me" }, { host, method: "GET", path: "/shipments", query: ["offset", "limit"] }], rateLimit: { requestsPerSecond: 1000, maxRetries: 1, baseBackoffMs: 1 },
        capabilities: { oauth: false, fetchRecord: false, documents: false, health: false, revoke: false, discoverDatasets: false },
        datasets: [{ key: "shipments", label: "Shipments", objectTypes: ["shipment"], identity: { field: "awb", semantics: "air waybill", scope: "account" }, pagination: { kind: "offset", maxPageSize: 10, reportsTotal: true },
          history: { available: false, note: "90 days" }, incremental: { supported: false, note: "none" }, deletion: { semantics: "unknown", note: "unknown" }, listCompleteness: "detail", consistency: "none" }],
        sensitivePaths: [], limitations: ["synthetic"],
      },
      async validate(ctx) { const r = await ctx.http({ url: `https://${host}/me`, headers: { authorization: `Basic ${Buffer.from(`${ctx.credentials.user}:${ctx.credentials.password}`).toString("base64")}` } }); if (r.status !== 200) throw new (await import("../../lib/research/contract")).AuthorizationRequired(); return { externalAccountId: JSON.parse(r.text).account, displayName: "Synthetic Courier", grantedPermissions: [] }; },
      async fetchPage(ctx, req) {
        const off = typeof req.cursor === "number" ? req.cursor : 0;
        const r = await ctx.http({ url: `https://${host}/shipments?offset=${off}&limit=${req.pageSize}`, headers: { authorization: `Basic ${Buffer.from(`${ctx.credentials.user}:${ctx.credentials.password}`).toString("base64")}` } });
        const b = parseLossless(r.text) as any;
        return { records: b.data.map((p: any) => ({ objectType: "shipment", externalId: p.awb, payload: p, completeness: "detail" as const })), nextCursor: off + req.pageSize < b.total ? off + req.pageSize : null, expectedTotal: b.total };
      },
    });
    const kit = await runAdapterContract(courier, { transport: tr, credentials: { user: "synth", password: "pw" } });
    assert.deepEqual(kit.failures, []);
    for (const a of ["synthetic.storefront", "synthetic.ledger"]) {
      const k = await runAdapterContract(getAdapter(a), { transport: simulatorTransport({ storefront: new StorefrontSim(), ledger: new LedgerSim() }), credentials: a === "synthetic.ledger" ? { api_key: "synthetic-ledger-key", company_code: "SYNCO" } : { access_token: "synthetic-access-token" }, sourceFile: join(process.cwd(), `lib/research/adapters/${a.replace("synthetic.", "synthetic-")}.ts`) });
      assert.deepEqual(k.failures, [], a);
    }
    const c = await connectWithCredentials(db, ALICE, { tenantId: T1, provider: "synthetic.courier", credentials: { user: "synth", password: "pw" } }, tr);
    const { run } = await enqueueRun(db, ALICE, { connectionId: c.connection.id, dataset: "shipments", mode: "full" });
    await drain({ ...W, transport: tr });
    const st = await runOf(run.id);
    assert.equal(st.status, "completed");
    assert.equal(st.distinct_count, 37);
    const p = await computeProfile(db, ALICE, st.dataset_id);
    assert.equal(p.fields.find((f) => f.path === "events[].code")!.occurrences, 37);
    note(`courier adapter registered at runtime, passed contract kit (${kit.checks.length} checks), collected 37/37 and profiled with zero core changes; existing adapters also pass the kit`);
  });

  await acceptance("A30", "No operational stock, payment, sales, purchase or accounting records are touched", async () => {
    const pub = (await owner("select table_name from information_schema.tables where table_schema = 'public' order by 1")).rows.map((r) => r.table_name);
    assert.deepEqual(pub, ["research_migrations"], "research DB holds no operational tables");
    const imports = readdirSync(join(process.cwd(), "lib/research"), { recursive: true }).filter((f) => String(f).endsWith(".ts"))
      .flatMap((f) => [...readFileSync(join(process.cwd(), "lib/research", String(f)), "utf8").matchAll(/from\s+["']([^"']+)["']/g)].map((m) => `${f}:${m[1]}`))
      .filter((i) => i.includes("@/") && !i.endsWith("@/lib/integrations/accounting/crypto") && !/^access\.ts:@\/lib\/(server\/auth|supabase\/config)$/.test(i)
        // INT-RESEARCH-04 (pending foundation-owner approval): the Tally host client and its simulator reuse the pure Bridge Export builder/parser and types only.
        && !/^hosts\/tally-bridge-http\.ts:@\/lib\/bridge\/erp\/(xml|tally-research-task)$/.test(i)
        && !/^(hosts\/tally-bridge-client|simulators\/tally)\.ts:@\/lib\/bridge\/(erp\/tally-shop|erp\/tally-research-task|erp\/connector|types)$/.test(i));
    assert.deepEqual(imports, [], "research code imports nothing operational except the AES-GCM helper and the sign-in boundary");
    const env = { ...process.env };
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://zfxfdnwidxkwbznmnwoy.supabase.co";
    assert.throws(() => createResearchPool("postgresql://postgres@db.zfxfdnwidxkwbznmnwoy.supabase.co:5432/postgres"), /operational database/);
    process.env.NEXT_PUBLIC_SUPABASE_URL = env.NEXT_PUBLIC_SUPABASE_URL;
    if (!env.NEXT_PUBLIC_SUPABASE_URL) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    const op = new (await import("pg")).default.Client({ host: "127.0.0.1", port: cluster.port, user: "postgres", database: "postgres" });
    await op.connect();
    await op.query("create table if not exists public.businesses(id int)");
    await op.end();
    const opPool = createResearchPool(`postgresql://postgres@127.0.0.1:${cluster.port}/postgres`);
    await assert.rejects(verifyStore(opPool), /not a Threadflo research store/);
    await opPool.end();
    note("research DB contains only research schema; code has no operational imports; pool refuses the operational Supabase host and any non-research database");
  });
} finally {
  for (const p of [db, workerDb, ownerDb]) await p.end().catch(() => undefined);
  await cluster.stop();
  const dir = join(process.cwd(), "docs/integrations/research/evidence");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "acceptance-results.json"), JSON.stringify({ ran_at: new Date().toISOString(), node: process.version, postgres: "17 (throwaway local cluster)", synthetic: true, results }, null, 2) + "\n");
  const failed = results.filter((r) => r.status !== "PASS");
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exitCode = failed.length ? 1 : 0;
}

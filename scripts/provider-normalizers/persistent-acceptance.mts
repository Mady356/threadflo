/**
 * Local database acceptance. Real collector, Connect functions, persistent projection, report reader.
 * Fixture transports only. Nothing here is merchant evidence and nothing is deployed.
 *
 *   node --import tsx scripts/provider-normalizers/persistent-acceptance.mts
 */
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { startCluster } from "../security-pg17-harness";

process.env.NODE_ENV = "development";
// The process stays a fixture harness so non-synthetic adapters can run on injected transports.
// The database itself is marked connect below, and that is what pending_evidence and evidence_source enforce.
process.env.THREADFLO_INTEGRATION_ENVIRONMENT = "research";
delete process.env.THREADFLO_KEY_SCOPE;
process.env.RESEARCH_SIMULATORS = "1";
process.env.RESEARCH_LIVE_MODE = "disabled";
process.env.RESEARCH_ENABLE_SYNTHETIC = "1";
process.env.RESEARCH_SHOPIFY_CLIENT_ID = "threadflo-fixture-shopify";
process.env.RESEARCH_SHOPIFY_CLIENT_SECRET = "synthetic-shopify-client-secret";
process.env.RESEARCH_RAZORPAY_CLIENT_ID = "threadflo-fixture-razorpay";
process.env.RESEARCH_RAZORPAY_CLIENT_SECRET = "synthetic-razorpay-client-secret";
delete process.env.CONNECT_DATABASE_URL;
delete process.env.RESEARCH_DATABASE_URL;
delete process.env.RESEARCH_WORKER_DATABASE_URL;
delete process.env.RESEARCH_WEB_DATABASE_URL;
delete process.env.RESEARCH_FIXTURE_TESTING;
delete process.env.DATABASE_URL;
delete process.env.SUPABASE_DB_URL;
delete process.env.NEXT_PUBLIC_SUPABASE_URL;

const BUSINESS = "11111111-1111-4111-8111-111111111111";
const BUSINESS_2 = "22222222-2222-4222-8222-222222222222";
const CODE = "synthetic-commerce-approval";
const golden = JSON.parse(readFileSync(new URL("../../lib/provider-normalizers/fixtures/golden-results.json", import.meta.url), "utf8"));
const sql = (name: string) => readFileSync(new URL(`../../lib/canonical/draft-schema/${name}`, import.meta.url), "utf8");

const cluster = await startCluster("persistent_intelligence");
if (typeof cluster === "string") {
  console.error(`BLOCKED: ${cluster}`);
  process.exit(2);
}
const database = "persistent_intelligence";
const urlFor = (user: string, name = database) => `postgresql://${user}@127.0.0.1:${cluster.port}/${name}`;
process.env.RESEARCH_WORKER_DATABASE_URL = urlFor("postgres");
process.env.RESEARCH_DATABASE_URL = urlFor("postgres");

const { createResearchPool, migrate } = await import("../../lib/research/db");
const { beginOAuth } = await import("../../lib/research/connections");
const { completeOAuth, connectWithCredentials } = await import("../../lib/research/testing");
const { drain, enqueueRun } = await import("../../lib/research/engine");
const { shopify } = await import("../../lib/research/adapters/shopify");
const { razorpay } = await import("../../lib/research/adapters/razorpay");
const { syntheticShiprocket } = await import("../../lib/research/adapters/shiprocket");
await import("../../lib/research/adapters/index");
const { canonicalJson, textBytes } = await import("../../lib/research/json").then(async (json) => ({ canonicalJson: json.canonicalJson, textBytes: (await import("../../lib/research/http")).textBytes }));
const S = await import("../../lib/provider-normalizers/fixtures/scenario");
const { PostgresConnectTransport } = await import("../../lib/provider-normalizers/postgres-transport");
const { PostgresDestination } = await import("../../lib/provider-normalizers/postgres-destination");
const { ProjectionWorker, currentRecords } = await import("../../lib/provider-normalizers/projection-worker");
const { readMerchantReports, reportWindow } = await import("../../lib/provider-normalizers/report-reader");
const { buildEvidenceEnvelope } = await import("../../lib/research/delivery");

const owner = createResearchPool(urlFor("postgres"), 4);
const q = (text: string, params: unknown[] = []) => owner.query(text, params);
const one = async (text: string, params: unknown[] = []) => (await q(text, params)).rows[0];
const reply = (body: unknown, status = 200) => ({ status, headers: {} as Record<string, string>, bytes: textBytes(canonicalJson(body)) });
const stage: { o2Version: 1 | 2; stockContradiction: boolean } = { o2Version: 2, stockContradiction: false };

function shopifyCallback(state: string, host: string) {
  const query = new URLSearchParams({ code: CODE, shop: host, state, timestamp: String(Math.floor(Date.now() / 1000)), host: Buffer.from(host + "/admin").toString("base64url") });
  query.sort();
  query.set("hmac", createHmac("sha256", process.env.RESEARCH_SHOPIFY_CLIENT_SECRET!).update(query.toString().replaceAll("+", "%20")).digest("hex"));
  return query;
}
function razorpayJwt() {
  const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url");
  const claims = Buffer.from(JSON.stringify({ alg: "RS256", aud: process.env.RESEARCH_RAZORPAY_CLIENT_ID, merchant_id: "synthetic", scopes: ["read_only"] })).toString("base64url");
  return `${header}.${claims}.synthetic`;
}

const shopifyInner = S.shopifyTransport(stage);
const razorpayInner = S.razorpayTransport();
const shiprocketInner = S.shiprocketTransport();
const transport = async (req: { method?: string; url: string; body?: string; headers?: Record<string, string> }) => {
  const url = new URL(req.url);
  if (url.pathname === "/admin/oauth/access_token") {
    return reply({ access_token: "shpat_synthetic", refresh_token: "synthetic-refresh-token", scope: "read_orders,read_products,read_inventory,read_locations", expires_in: 3600, refresh_token_expires_in: 7_776_000 });
  }
  if (url.hostname === "auth.razorpay.com" && url.pathname === "/token") {
    return reply({ token_type: "Bearer", access_token: razorpayJwt(), refresh_token: "synthetic-razorpay-refresh", razorpay_account_id: S.RAZORPAY_ACCOUNT, expires_in: 3600, scope: "read_only" });
  }
  if (url.hostname === "shiprocket.synthetic.test") {
    const detail = /^\/v1\/external\/shipments\/(\d+)$/.exec(url.pathname);
    if (detail && req.method === "GET") {
      const account = (req.headers?.authorization ?? "").endsWith("B") ? "B" : "A";
      const found = S.shiprocketRows(account).shipments.find((row) => row.id === detail[1]);
      return found ? reply({ data: found }) : reply({ message: "Not found" }, 404);
    }
    return shiprocketInner(req as never, { maxBytes: 5_000_000, timeoutMs: 10_000 });
  }
  if (url.hostname === "api.razorpay.com") return razorpayInner(req as never, { maxBytes: 5_000_000, timeoutMs: 10_000 });
  return shopifyInner(req as never, { maxBytes: 5_000_000, timeoutMs: 10_000 });
};

try {
  await migrate(owner, { fixtureOnly: true });
  await q("update research.store_meta set value = 'connect' where key = 'integration_environment'");
  await owner.query(sql("001_canon_draft.sql"));
  await owner.query(readFileSync(new URL("../../lib/canonical/persistence/002_transactions.sql", import.meta.url), "utf8"));
  await q(`do $$ begin
    if not exists (select 1 from pg_roles where rolname = 'pip_connect') then create role pip_connect login; end if;
    if not exists (select 1 from pg_roles where rolname = 'pip_canon') then create role pip_canon login; end if;
    if not exists (select 1 from pg_roles where rolname = 'pip_reader') then create role pip_reader login; end if;
  end $$`);
  await q("grant usage on schema research to connect_projection");
  await q("grant connect_projection to pip_connect");
  await q("grant canon_projection to pip_canon");
  await q("grant canon_report_reader to pip_reader");
  await q("create role pip_reader_two login");
  await q("grant canon_report_reader to pip_reader_two");
  await q(`insert into canon.business_access values
    ('pip_canon', $1, 'synthetic_isolated'), ('pip_canon', $2, 'synthetic_isolated'),
    ('pip_reader', $1, 'synthetic_isolated'), ('pip_reader_two', $2, 'synthetic_isolated')`, [BUSINESS, BUSINESS_2]);

  const connectPool = new pg.Pool({ connectionString: urlFor("pip_connect"), max: 2 });
  const canonPool = new pg.Pool({ connectionString: urlFor("pip_canon"), max: 2 });
  const readerPool = new pg.Pool({ connectionString: urlFor("pip_reader"), max: 1 });
  await assert.rejects(connectPool.query("select * from research.connections"), /permission denied/);
  assert.equal((await one("select to_regclass('canon.worker_snapshots') as name")).name, null);
  await assert.rejects(readerPool.query("select canon.read_projection($1, 'synthetic_isolated')", [BUSINESS_2]), /business_not_authorized/);
  await assert.rejects(readerPool.query("select canon.project_delivery('{}'::jsonb)"), /permission denied/);
  await assert.rejects(canonPool.query("select * from canon.projection_versions"), /permission denied/);

  const actor = (await one("insert into research.researchers(external_user_id, display_name) values ('pip-actor', 'Pipeline') returning id")).id;
  const tenant = (await one("insert into research.tenants(label, consent_reference, consent_recorded_at) values ('Synthetic pipeline', 'SYNTHETIC-PIPELINE', now()) returning id")).id;
  await q("insert into research.grants(researcher_id, tenant_id, scopes, granted_by, reason) values ($1,$2,'{read,import,export,sensitive,manage,delete}','pipeline','synthetic')", [actor, tenant]);
  const consent = async (provider: string, account: string, datasets: string[]) => (await one(
    `insert into research.merchant_consents(tenant_id, business_id, provider, account_id, datasets, capabilities, purpose, retention_until, consent_version, granted_by, sensitive_restricted)
     values ($1,$2,$3,$4,$5,'{commerce.catalog}','operational records','2027-12-31','1','pipeline', false) returning id`,
    [tenant, BUSINESS, provider, account, datasets])).id;
  const shopifyConsent = await consent("shopify.research", S.SHOP_A.id, ["orders", "products", "inventory", "locations"]);
  await consent("shopify.research", S.SHOP_B.id, ["orders", "locations"]);
  await consent("razorpay.research", S.RAZORPAY_ACCOUNT, ["payments", "refunds", "settlements", "settlement_reconciliation"]);
  await consent("synthetic.shiprocket", S.SHIPROCKET_A, ["orders", "shipments", "tracking"]);
  await consent("synthetic.shiprocket", S.SHIPROCKET_B, ["orders", "shipments"]);
  await q("begin");
  await q("select set_config('research.actor', $1, true)", [actor]);
  await q("select research.bind_consent_business($1)", [shopifyConsent]);
  await q("commit");

  const declared = [{ capability: "commerce.catalog", support: "declared" as const }];
  for (const adapter of [shopify, razorpay, syntheticShiprocket]) for (const dataset of adapter.manifest.datasets) dataset.businessCapabilities = declared;

  const redirect = "https://research.example.test/api/internal/research/oauth/callback";
  const oauth = async (provider: string, host?: string) => {
    const started = await beginOAuth(owner, actor, { tenantId: tenant, provider, redirectUri: redirect, host });
    const callback = provider === "shopify.research" ? shopifyCallback(started.state, host!) : new URLSearchParams({ state: started.state, code: CODE });
    const connected = await completeOAuth(owner, actor, { state: started.state, code: CODE, callbackQuery: callback.toString() }, transport as never);
    return connected.connection.id as string;
  };
  console.log("connecting fixture accounts");
  const shopA = await oauth("shopify.research", S.SHOP_A.host);
  const shopB = await oauth("shopify.research", S.SHOP_B.host);
  const razor = await oauth("razorpay.research");
  const shipA = (await connectWithCredentials(owner, actor, { tenantId: tenant, provider: "synthetic.shiprocket", credentials: { access_token: "fixture-shiprocket-A", company_id: S.SHIPROCKET_A, write_access_exception_reference: "SYNTHETIC-ONLY" } }, transport as never)).connection.id as string;
  const shipB = (await connectWithCredentials(owner, actor, { tenantId: tenant, provider: "synthetic.shiprocket", credentials: { access_token: "fixture-shiprocket-B", company_id: S.SHIPROCKET_B, write_access_exception_reference: "SYNTHETIC-ONLY" } }, transport as never)).connection.id as string;

  const collect = async (connectionId: string, dataset: string, mode: "full" | "range" = "full") => {
    const run = (await enqueueRun(owner, actor, { connectionId, dataset, mode, ...(mode === "range" ? { since: "2026-11-01", until: "2026-12-01" } : {}) })).run.id as string;
    return run;
  };
  const runCollector = async (signal?: AbortSignal, releaseOnStop = false) => drain({
    db: owner, workerId: "pip-collector", transport: transport as never, pageSize: 4, concurrency: 1, sleep: async () => undefined,
    signal, releaseOnStop, onPage: releaseOnStop ? () => signal && (signal as AbortSignal).aborted : undefined,
  });

  console.log("collector restart on the first Shopify order page");
  const firstRun = await collect(shopA, "orders");
  const abort = new AbortController();
  await drain({
    db: owner, workerId: "pip-collector", transport: transport as never, pageSize: 4, concurrency: 1, maxRuns: 1, sleep: async () => undefined,
    signal: abort.signal, releaseOnStop: true, onPage: () => abort.abort(),
  });
  const paused = await one("select status, pages from research.import_runs where id = $1", [firstRun]);
  assert.ok(Number(paused.pages) >= 1, "a page committed before the collector stopped");
  await runCollector();
  assert.equal((await one("select status from research.import_runs where id = $1", [firstRun])).status, "completed");

  console.log("collecting the rest of the fixture");
  for (const dataset of ["products", "inventory", "locations"]) await collect(shopA, dataset);
  for (const dataset of ["orders", "locations"]) await collect(shopB, dataset);
  for (const dataset of ["payments", "refunds", "settlements", "settlement_reconciliation"]) await collect(razor, dataset, "range");
  for (const dataset of ["orders", "shipments", "tracking"]) await collect(shipA, dataset);
  for (const dataset of ["orders", "shipments"]) await collect(shipB, dataset);
  await runCollector();
  const failed = await q("select dataset_id, status, error from research.import_runs where status <> 'completed'");
  assert.equal(failed.rowCount, 0, JSON.stringify(failed.rows));
  const sample = await one("select envelope from research.evidence_outbox where event_type = 'observation' limit 1");
  assert.equal(sample.envelope.contractVersion, "1.2");
  assert.equal(sample.envelope.synthetic, true);
  assert.equal(sample.envelope.evidenceClass, "synthetic");
  assert.notEqual(sample.envelope.evidenceOrigin, "provider");
  assert.equal(sample.envelope.businessId, BUSINESS);

  console.log("projecting through the database transport");
  const now = () => new Date().toISOString();
  const window = reportWindow("2026-11-01", "2026-12-01");
  const read = (pool: pg.Pool, businessId: string) => readMerchantReports(pool, businessId, {
    mode: "synthetic_isolated", window, refreshedAt: now(), decisions: S.SYNTHETIC_HUMAN_DECISIONS,
  });
  const project = async () => {
    const destination = await PostgresDestination.open(canonPool, BUSINESS, "synthetic_isolated");
    const worker = new ProjectionWorker(new PostgresConnectTransport(connectPool), destination, { now, scan: 5000 });
    const report = await worker.drain(200);
    await destination.refresh();
    return { destination, report };
  };
  const first = await project();
  assert.ok(Object.keys(first.destination.state.subjects).length > 10, JSON.stringify(first.report.totals));
  const reports = await read(readerPool, BUSINESS);
  assert.ok(reports);
  for (const [variant, expected] of Object.entries<any>(golden.salesByVariant)) {
    if (variant === "excluded") continue;
    const row = reports.sales.rows.find((item) => (item.variantRef ?? "unattributed") === variant);
    assert.ok(row, variant);
    assert.equal(row.unitsCurrent, expected.unitsCurrent, variant);
    assert.equal(row.grossLineAmount?.minor ?? null, expected.grossLineAmount, variant);
  }
  for (const [variant, expected] of Object.entries<any>(golden.inventoryHealth)) {
    const row = reports.inventory.rows.find((item) => item.variantRef === variant)!;
    assert.equal(row.availableToSell, expected.availableToSell, variant);
    assert.equal(row.unitsSold, expected.unitsSold, variant);
    assert.deepEqual(row.flags, expected.flags, variant);
  }
  for (const [key, expected] of Object.entries<any>(golden.orderToPayment)) {
    const [shop, order] = [key.slice(0, 1), key.slice(2)];
    const row = reports.payments.orders.rows.find((item) => item.orderRef === order && item.shopifyAccount === (shop === "A" ? S.SHOP_A.id : S.SHOP_B.id))!;
    assert.equal(row.status, expected.status, key);
    if ("netCaptured" in expected) assert.equal(row.netCaptured?.minor ?? null, expected.netCaptured, key);
  }
  for (const [id, expected] of Object.entries<any>(golden.settlements)) {
    const row = reports.settlements.rows.find((item) => item.settlementRef === id)!;
    assert.equal(row.reportedAmount?.minor, expected.reported, id);
    assert.equal(row.bankReceipt, "insufficient_evidence", id);
  }
  for (const [courier, expected] of Object.entries<any>(golden.delivery)) {
    const row = reports.shipping.delivery.rows.find((item) => item.courier === courier)!;
    assert.equal(row.delivered, expected.delivered, courier);
    if (expected.rtoRate) assert.deepEqual([row.rtoRate!.numerator, row.rtoRate!.denominator], expected.rtoRate, courier);
  }
  assert.ok(reports.sales.coverage.synthetic);
  const earlier = await readMerchantReports(readerPool, BUSINESS, { mode: "synthetic_isolated", refreshedAt: now(), window: reportWindow("2026-10-01", "2026-10-02") });
  assert.equal(earlier.sales.rows.length, 0);
  assert.equal(earlier.payments.orders.rows.length, 0);
  assert.equal(earlier.settlements.rows.length, 0);
  assert.ok(earlier.shipping.delivery.missing.some((gap) => gap.startsWith("shipments_without_window_timestamp")));
  assert.ok(reports.identity.rows.some((row) => row.kind === "duplicate_sku" || row.kind === "shared_native_id" || row.kind === "unverified_deterministic_key"));
  console.log("PASS golden reports from the persistent projection");
  if (process.env.THREADFLO_SYNTHETIC_INSPECTION_EXPORT) {
    const projection = (await readerPool.query("select canon.read_projection($1, 'synthetic_isolated') as body", [BUSINESS])).rows[0].body;
    const records = (await q(`
      select v.id as "versionId", c.provider, c.external_account_id as account, d.dataset_key as dataset,
        r.object_type as "objectType", r.external_id as "nativeId", v.payload, v.payload_hash as "payloadHash"
      from research.record_versions v join research.source_records r on r.id = v.record_id
      join research.datasets d on d.id = r.dataset_id join research.connections c on c.id = r.connection_id
      where v.tenant_id = $1 order by c.provider, c.external_account_id, d.dataset_key, r.external_id, v.version_no
    `, [tenant])).rows;
    const runs = (await q(`
      select c.provider, c.external_account_id as account, d.dataset_key as dataset, run.mode, run.params, run.status,
        run.expected_count::int as expected, run.retrieved_count::int as retrieved, run.distinct_count::int as distinct,
        run.finished_at as "finishedAt"
      from research.import_runs run join research.datasets d on d.id = run.dataset_id
      join research.connections c on c.id = run.connection_id where run.tenant_id = $1
      order by c.provider, c.external_account_id, d.dataset_key
    `, [tenant])).rows;
    writeFileSync(process.env.THREADFLO_SYNTHETIC_INSPECTION_EXPORT, JSON.stringify({
      synthetic: true, capturedAt: now(), window, projection, records, runs,
    }) + "\n");
  }


  console.log("worker restart and duplicate observation");
  const versionsBefore = Number((await one("select count(*)::int n from canon.projection_versions where business_id = $1", [BUSINESS])).n);
  const restarted = await project();
  assert.deepEqual(restarted.report.totals, {});
  assert.equal(Number((await one("select count(*)::int n from canon.projection_versions where business_id = $1", [BUSINESS])).n), versionsBefore);
  for (const dataset of ["orders", "products", "inventory", "locations"]) await collect(shopA, dataset);
  await runCollector();
  const duplicate = await project();
  assert.ok((duplicate.report.totals.freshness_only ?? 0) + (duplicate.report.totals.already_applied ?? 0) > 0, JSON.stringify(duplicate.report.totals));
  assert.equal(Number((await one("select count(*)::int n from canon.projection_versions where business_id = $1", [BUSINESS])).n), versionsBefore);

  console.log("lost acknowledgement");
  const lost = await one("select id, envelope->>'deliveryId' as delivery from research.evidence_outbox where delivered_at is not null and event_type = 'observation' limit 1");
  await q("update research.evidence_outbox set delivered_at = null where id = $1", [lost.id]);
  const recovered = await project();
  assert.ok((recovered.report.totals.already_applied ?? 0) >= 1, JSON.stringify(recovered.report.totals));
  assert.ok((await one("select delivered_at from research.evidence_outbox where id = $1", [lost.id])).delivered_at);

  console.log("bounded acknowledgement failure and explicit retry");
  await q("update research.evidence_outbox set delivered_at = null where id = $1", [lost.id]);
  // The recovery fixture recreates a committed delivery whose acknowledgement was never recorded.
  await q("delete from canon.worker_attempts where business_id = $1 and delivery_id = $2", [BUSINESS, lost.delivery]);
  const retryTransport = new PostgresConnectTransport(connectPool);
  const acknowledge = retryTransport.acknowledgeEvidence.bind(retryTransport);
  retryTransport.acknowledgeEvidence = async () => { throw new Error("fixture_ack_failure"); };
  let retryClock = Date.now();
  const retryNow = () => new Date(retryClock).toISOString();
  const retryDestination = await PostgresDestination.open(canonPool, BUSINESS, "synthetic_isolated");
  const retryWorker = new ProjectionWorker(retryTransport, retryDestination, { now: retryNow, maxAttempts: 2 });
  await retryWorker.runBatch();
  assert.equal((await retryWorker.runBatch()).processed, 0);
  retryClock += 60_000;
  await retryWorker.runBatch();
  assert.equal(retryDestination.state.inbox[lost.delivery].status, "held");
  assert.equal((await retryWorker.runBatch()).processed, 0);
  assert.equal((await canonPool.query("select canon.retry_delivery($1,$2) as reset", [BUSINESS, lost.delivery])).rows[0].reset, true);
  await retryDestination.refresh();
  retryTransport.acknowledgeEvidence = acknowledge;
  assert.equal((await retryWorker.runBatch()).effects.already_applied, 1);
  assert.ok((await one("select delivered_at from research.evidence_outbox where id = $1", [lost.id])).delivered_at);

  console.log("out-of-order version and reconnection");
  stage.o2Version = 1;
  await collect(shopA, "orders");
  await runCollector();
  const reordered = await project();
  const current = currentRecords(reordered.destination.state).find((row) => row.record.identity?.externalId === S.ORDER.O2 && row.record.providerAccountId === S.SHOP_A.id && row.record.kind === "commerce_order")!;
  assert.equal(current.record.money.current_total.state === "value" && current.record.money.current_total.value.minor, BigInt(70000));
  stage.o2Version = 2;
  const identities = Number((await one("select count(*)::int n from canon.external_identities where business_id = $1", [BUSINESS])).n);
  await oauth("shopify.research", S.SHOP_A.host);
  await collect(shopA, "orders");
  await runCollector();
  await project();
  assert.equal(Number((await one("select count(*)::int n from canon.external_identities where business_id = $1", [BUSINESS])).n), identities);

  console.log("consent withdrawal, later consent, and privacy purge");
  const oldRazorpay = await one("select id from research.merchant_consents where provider = 'razorpay.research' and account_id = $1 order by granted_at limit 1", [S.RAZORPAY_ACCOUNT]);
  await q("insert into research.evidence_outbox(tenant_id, event_type, dedupe_key, envelope) values ($1, 'revocation', $2, $3::jsonb)", [
    tenant, "revocation:pipeline-razorpay", JSON.stringify(buildEvidenceEnvelope({
      event: "revocation", deliveryId: "revocation:pipeline-razorpay", tenantId: tenant, businessId: BUSINESS, connectionId: null,
      provider: "razorpay.research", providerAccountId: S.RAZORPAY_ACCOUNT, datasetKey: null, objectType: null, nativeId: null,
      identityScope: null, parentKey: null, recordId: null, versionId: null, versionNo: null, payloadHash: null, sourceVersion: null,
      synthetic: true, observationId: null, sourceCreatedAt: null, sourceUpdatedAt: null, observedAt: now(), runId: null,
      completeness: null, runCompleteness: null, sourceState: null, outOfOrder: false, evidenceClass: null, verifiedProvider: false,
      evidenceOrigin: null, purpose: null, consentId: oldRazorpay.id, sensitiveRestricted: false, subprocessors: [], thirdPartyAi: false,
    })),
  ]);
  const revoked = await project();
  assert.ok((revoked.report.totals.account_quarantine ?? 0) >= 1, JSON.stringify(revoked.report.totals));
  const duringHold = await read(readerPool, BUSINESS);
  assert.equal(duringHold!.payments.orders.rows.filter((row) => row.status === "verified_paid").length, 0);
  const laterConsent = await consent("razorpay.research", S.RAZORPAY_ACCOUNT, ["payments", "refunds", "settlements", "settlement_reconciliation"]);
  const laterRun = await collect(razor, "payments", "range");
  await runCollector();
  const laterStatus = await one("select status, error from research.import_runs where id = $1", [laterRun]);
  assert.equal(laterStatus.status, "completed", laterStatus.error ?? laterStatus.status);
  const laterEvidence = Number((await one("select count(*)::int n from research.evidence_outbox where envelope->>'consentId' = $1", [laterConsent])).n);
  assert.ok(laterEvidence > 0, "the later consent produced no evidence");
  const restoredPayments = await project();
  assert.ok((restoredPayments.report.totals.versions_stored ?? 0) + (restoredPayments.report.totals.freshness_only ?? 0) > 0, JSON.stringify(restoredPayments.report.totals));
  const razorpayConsents = [...new Set(Object.values(restoredPayments.destination.state.subjects).filter((subject) => subject.key.provider === "razorpay").map((subject) => subject.consentId))];
  assert.ok(razorpayConsents.includes(laterConsent), `razorpay consents stayed ${razorpayConsents.join(",")}`);
  await q("insert into research.evidence_outbox(tenant_id, event_type, dedupe_key, envelope) values ($1, 'privacy_purge', $2, $3::jsonb)", [
    tenant, "privacy_purge:pipeline-razorpay", JSON.stringify(buildEvidenceEnvelope({
      event: "privacy_purge", deliveryId: "privacy_purge:pipeline-razorpay", tenantId: tenant, businessId: BUSINESS, connectionId: null,
      provider: "razorpay.research", providerAccountId: S.RAZORPAY_ACCOUNT, datasetKey: null, objectType: null, nativeId: null,
      identityScope: null, parentKey: null, recordId: null, versionId: null, versionNo: null, payloadHash: null, sourceVersion: null,
      synthetic: true, observationId: null, sourceCreatedAt: null, sourceUpdatedAt: null, observedAt: now(), runId: null,
      completeness: null, runCompleteness: null, sourceState: null, outOfOrder: false, evidenceClass: null, verifiedProvider: false,
      evidenceOrigin: null, purpose: null, consentId: oldRazorpay.id, sensitiveRestricted: false, subprocessors: [], thirdPartyAi: false,
    })),
  ]);
  await project();
  const afterPurge = await PostgresDestination.open(canonPool, BUSINESS, "synthetic_isolated");
  assert.ok(Object.values(afterPurge.state.subjects).some((subject) => subject.consentId === laterConsent));
  assert.equal(Object.values(afterPurge.state.subjects).filter((subject) => subject.key.provider === "razorpay" && subject.consentId === oldRazorpay.id).length, 0);

  console.log("database restore refuses a purged source version");
  const dump = join(mkdtempSync(join(tmpdir(), "pip-restore-")), "canon.dump");
  execFileSync("pg_dump", ["-h", "127.0.0.1", "-p", String(cluster.port), "-U", "postgres", "-d", database, "-Fc", "-f", dump], { stdio: "pipe" });
  const restoredDb = "persistent_intelligence_restore";
  await cluster.connect(restoredDb);
  execFileSync("pg_restore", ["-h", "127.0.0.1", "-p", String(cluster.port), "-U", "postgres", "-d", restoredDb, "--no-owner", dump], { stdio: "pipe" });
  const restoredOwner = new pg.Client({ connectionString: urlFor("postgres", restoredDb) });
  await restoredOwner.connect();
  const tombstone = (await restoredOwner.query("select source_version_id from canon.privacy_tombstones where business_id = $1 and source_version_id is not null limit 1", [BUSINESS])).rows[0];
  assert.ok(tombstone, "restore kept a source-version tombstone");
  assert.equal((await restoredOwner.query(
    "select count(*)::int as count from canon.projection_versions where business_id = $1 and source_version_id = $2",
    [BUSINESS, tombstone.source_version_id],
  )).rows[0].count, 0);
  await assert.rejects(restoredOwner.query(`
    insert into canon.projection_versions(
      business_id, identity_id, provider, provider_account_id, record_id, source_version_id, payload_hash, observed_at,
      source_state, normalizer_id, normalizer_version, out_of_order, delivery_id)
    values ($1,gen_random_uuid(),'razorpay',$2,gen_random_uuid(),$3,'hash',now(),'present','restored','1',false,'restore')
  `, [BUSINESS, S.RAZORPAY_ACCOUNT, tombstone.source_version_id]), /purged_version/);
  await restoredOwner.end();

  console.log("a second business does not acknowledge the first, and a products-only collection is not zero sales");
  const tenant2 = (await one("insert into research.tenants(label, consent_reference, consent_recorded_at) values ('Synthetic pipeline two', 'SYNTHETIC-PIPELINE-2', now()) returning id")).id;
  await q("insert into research.grants(researcher_id, tenant_id, scopes, granted_by, reason) values ($1,$2,'{read,import,export,sensitive,manage,delete}','pipeline','synthetic')", [actor, tenant2]);
  const productsConsent = (await one(
    `insert into research.merchant_consents(tenant_id, business_id, provider, account_id, datasets, capabilities, purpose, retention_until, consent_version, granted_by, sensitive_restricted)
     values ($1,$2,'shopify.research',$3,'{products}','{commerce.catalog}','operational records','2027-12-31','1','pipeline', false) returning id`,
    [tenant2, BUSINESS_2, S.SHOP_A.id])).id;
  await q("begin");
  await q("select set_config('research.actor', $1, true)", [actor]);
  await q("select research.bind_consent_business($1)", [productsConsent]);
  await q("commit");
  const started = await beginOAuth(owner, actor, { tenantId: tenant2, provider: "shopify.research", redirectUri: redirect, host: S.SHOP_A.host });
  const callback = shopifyCallback(started.state, S.SHOP_A.host);
  const secondShop = (await completeOAuth(owner, actor, { state: started.state, code: CODE, callbackQuery: callback.toString() }, transport as never)).connection.id as string;
  await collect(secondShop, "products");
  await runCollector();
  const pendingBefore = Number((await one("select count(*)::int n from research.evidence_outbox where delivered_at is null and envelope->>'businessId' = $1", [BUSINESS])).n);
  const secondDestination = await PostgresDestination.open(canonPool, BUSINESS_2, "synthetic_isolated");
  const secondWorker = new ProjectionWorker(new PostgresConnectTransport(connectPool), secondDestination, { now, scan: 5000 });
  await secondWorker.drain(200);
  const pendingAfter = Number((await one("select count(*)::int n from research.evidence_outbox where delivered_at is null and envelope->>'businessId' = $1", [BUSINESS])).n);
  assert.equal(pendingAfter, pendingBefore, "business 2 did not acknowledge business 1");
  const secondReader = new pg.Pool({ connectionString: urlFor("pip_reader_two"), max: 1 });
  const secondReports = await read(secondReader, BUSINESS_2);
  await secondReader.end();
  assert.equal(secondReports!.sales.status, "insufficient_evidence");
  assert.equal(secondReports!.sales.empty, true);
  assert.ok(secondReports!.sales.missing.includes("orders_unavailable"));

  await connectPool.end();
  await canonPool.end();
  await readerPool.end();
  console.log("PASS persistent intelligence acceptance");
} finally {
  await owner.end().catch(() => undefined);
  await cluster.stop();
}

import assert from "node:assert/strict";
import { randomBytes, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { shopify, SHOPIFY_API, SHOPIFY_QUERIES } from "../../lib/research/adapters/shopify";
import { razorpay, RAZORPAY_API } from "../../lib/research/adapters/razorpay";
import { AuthorizationRequired, InvalidProviderResponse, MutationBlocked, RateLimited, type ResearchAdapter, type PageRequest } from "../../lib/research/contract";
import { runAdapterContract } from "../../lib/research/contract-kit";
import { beginOAuth, completeOAuth, fetchProviderDocument } from "../../lib/research/connections";
import { createResearchPool, migrate } from "../../lib/research/db";
import { drain, enqueueRun, retryRun, workOnce } from "../../lib/research/engine";
import { createGuardedHttp, validateConnectionHost } from "../../lib/research/http";
import { parseLossless, type JsonValue } from "../../lib/research/json";
import { registerAdapter } from "../../lib/research/registry";
import { downloadDocument, listRecords, recordDetail, tenantOverview } from "../../lib/research/service";
import { syntheticPdf } from "../../lib/research/simulators";
import { startCluster } from "../security-pg17-harness";
import { CommerceFixtures, otherShopHost, razorpayAccount, razorpayToken, shopHost, shopToken } from "./commerce-fixtures";
import { feeInvoiceId, orderId, settlementDay, shopAccount } from "./commerce-fixture-data";
import { runCommerceExperiments } from "./commerce-experiments";

async function main() {
  const fixture = new CommerceFixtures();
  const { transport } = fixture;
  for (const adapter of [shopify, razorpay]) registerAdapter(adapter);
  const isShopify = (adapter: ResearchAdapter) => adapter.manifest.id === shopify.manifest.id;
  const seedOnly = process.argv.includes("--seed-local");
  const shopCredentials = { access_token: shopToken };
  const razorCredentials = { access_token: razorpayToken };

  if (!seedOnly) {
    for (const adapter of [shopify, razorpay]) {
      const shop = isShopify(adapter);
      const report = await runAdapterContract(adapter, {
        transport, credentials: shop ? shopCredentials : razorCredentials, host: shop ? shopHost : undefined,
        sourceFile: join(process.cwd(), "lib/research/adapters", shop ? "shopify.ts" : "razorpay.ts"),
        documentRecord: shop ? undefined : { dataset: "fee_invoice_exports", externalId: feeInvoiceId },
      });
      assert.deepEqual(report.failures, []);
      console.log("PASS adapter contract", report.adapter, report.checks.length);
    }

    const shopHttp = createGuardedHttp(shopify.manifest, transport, { connectionHost: shopHost });
    const razorHttp = createGuardedHttp(razorpay.manifest, transport);
    const shopContext = { connection: { id: "1", tenantId: "fixture", externalAccountId: shopAccount, host: shopHost }, credentials: shopCredentials, http: shopHttp };
    const razorContext = { connection: { id: "2", tenantId: "fixture", externalAccountId: razorpayAccount, host: null }, credentials: razorCredentials, http: razorHttp };
    const req: PageRequest = { dataset: "orders", mode: "full", cursor: null, positionKey: "fixture:1", pageSize: 2 };

    const blockedBefore = fixture.requests.length;
    for (const host of [shopHost + ".evil.test", "evil." + shopHost, "-x.myshopify-fixture.test", "x-.myshopify-fixture.test",
      "https://" + shopHost, "xn--l00kalike.myshopify.com", shopHost + "/admin", "127.0.0.1"])
      assert.throws(() => validateConnectionHost(shopify.manifest, host));
    for (const url of ["https://" + otherShopHost + SHOPIFY_API, "http://" + shopHost + SHOPIFY_API,
      "https://synthetic:synthetic@" + shopHost + SHOPIFY_API, "https://" + shopHost + ":8443" + SHOPIFY_API,
      "https://" + shopHost + SHOPIFY_API + "?extra=1"])
      await assert.rejects(shopHttp({ method: "POST", url, body: JSON.stringify({ operationName: "ShopIdentity", query: SHOPIFY_QUERIES.ShopIdentity }) }), MutationBlocked);
    for (const body of [{ query: "mutation Refund { refundCreate { __typename } }" }, { query: "query AdHoc { shop { name } }" },
      { query: SHOPIFY_QUERIES.ShopIdentity, operationName: "Other" }, [{ query: SHOPIFY_QUERIES.ShopIdentity }],
      { query: SHOPIFY_QUERIES.ShopIdentity, operationName: "ShopIdentity", extensions: { persistedQuery: {} } }])
      await assert.rejects(shopHttp({ method: "POST", url: "https://" + shopHost + SHOPIFY_API, body: JSON.stringify(body) }), MutationBlocked);
    for (const [method, path] of [["POST", "/v1/payments/pay_first/refund"], ["GET", "/v1/payments/pay_first/capture"], ["GET", "/v1/payments?expand[]=card"]] as const)
      await assert.rejects(razorHttp({ method, url: "https://" + RAZORPAY_API + path }), MutationBlocked);
    await assert.rejects(razorpay.validate({ ...razorContext, credentials: { access_token: "rzp_live_key" } }), AuthorizationRequired);
    assert.equal(fixture.requests.length, blockedBefore, "blocked calls never reached the transport");

    await assert.rejects(shopify.validate({ ...shopContext, connection: { ...shopContext.connection, host: otherShopHost },
      http: createGuardedHttp(shopify.manifest, transport, { connectionHost: otherShopHost }) }), AuthorizationRequired);
    fixture.wrongAccount = true;
    await assert.rejects(shopify.fetchPage(shopContext, req), /different shop account/);
    await assert.rejects(razorpay.fetchPage(razorContext, req), /different merchant account/);
    fixture.wrongAccount = false;
    fixture.wrongHost = true;
    await assert.rejects(shopify.validate(shopContext), /different shop host/);
    fixture.wrongHost = false;
    fixture.writeScope = true;
    await assert.rejects(shopify.validate(shopContext), /not exclusively read-only/);
    await assert.rejects(razorpay.validate(razorContext), /exclusively read_only/);
    fixture.writeScope = false;

    const normal = await shopify.fetchPage(shopContext, req);
    assert.equal(normal.records.length, 2);
    assert.equal((normal.records[0].payload as any).lineItems.nodes.length, 12);
    assert.ok(normal.nextCursor);
    fixture.partial = true;
    const partial = await shopify.fetchPage(shopContext, req);
    assert.equal(partial.truncated, true);
    assert.equal((partial.records[0].payload as any).lineItems.nodes.length, 10);
    assert.equal(partial.records[0].provenance?.partialResponse, true);
    fixture.partial = false;
    fixture.repeatNested = true;
    const repeated = await shopify.fetchPage(shopContext, req);
    assert.equal(repeated.truncated, true);
    assert.equal((repeated.records[0].payload as any).lineItems.nodes.length, 10);
    fixture.repeatNested = false;

    const since = new Date(Date.parse(settlementDay) - 86_400_000).toISOString().slice(0, 10);
    const until = new Date(Date.parse(settlementDay) + 86_400_000).toISOString().slice(0, 10);
    const recon = { ...req, dataset: "settlement_reconciliation", mode: "range" as const, since, until };
    const emptyDay = await razorpay.fetchPage(razorContext, recon);
    assert.equal(emptyDay.records.length, 0);
    const report = await razorpay.fetchPage(razorContext, { ...recon, cursor: emptyDay.nextCursor });
    assert.equal(report.records.length, 2);
    assert.equal(report.records[0].provenance?.reportDate, settlementDay);
    await assert.rejects(razorpay.fetchPage(razorContext, { ...recon, since: "2025-01-01" }), InvalidProviderResponse);
    await assert.rejects(razorpay.fetchPage(razorContext, { ...recon, since: "2026-02-30" }), InvalidProviderResponse);
    fixture.throttled = true;
    await assert.rejects(shopify.fetchPage(shopContext, req), RateLimited);
    fixture.throttled = false;
    fixture.rateLimited = true;
    await assert.rejects(razorpay.fetchPage(razorContext, req), { retryAfterMs: 2000 });
    fixture.rateLimited = false;
    fixture.expired = true;
    await assert.rejects(shopify.fetchPage(shopContext, req), AuthorizationRequired);
    await assert.rejects(razorpay.fetchPage(razorContext, req), AuthorizationRequired);
    fixture.expired = false;
    console.log("PASS endpoint, authorization, pagination, range, partial and fault checks");
  }

  const cluster = seedOnly ? undefined : await startCluster("commerce_research");
  if (typeof cluster === "string") throw new Error(cluster);
  const port = cluster?.port ?? 55432;
  const db = createResearchPool("postgresql://postgres@127.0.0.1:" + port + "/" + (seedOnly ? "research_dev" : "commerce_research"));
  process.env.RESEARCH_CREDENTIAL_KEY = seedOnly ? readFileSync(".research-dev/credential.key", "utf8").trim() : randomBytes(32).toString("base64");
  const one = async (sql: string, values: unknown[] = []) => (await db.query(sql, values)).rows[0];

  try {
    await migrate(db);
    const actor = seedOnly
      ? (await one("select id from research.researchers where external_user_id = 'user-alice'")).id
      : (await one("insert into research.researchers(external_user_id, display_name) values ('commerce-actor', 'Commerce Researcher') returning id")).id;
    const tenantId = seedOnly
      ? (await one("select id from research.tenants where label = 'Synthetic Merchant One'")).id
      : (await one("insert into research.tenants(label, consent_reference, consent_recorded_at) values ('Synthetic Commerce', 'FIXTURE', now()) returning id")).id;
    const grant = async (researcher: string, scopes: string[]) => {
      await db.query("insert into research.grants(researcher_id, tenant_id, scopes, granted_by, reason) values ($1,$2,$3,'fixture','commerce acceptance')", [researcher, tenantId, scopes]);
    };
    let reader = actor;
    if (!seedOnly) {
      await grant(actor, ["read", "manage", "import", "export", "sensitive"]);
      reader = (await one("insert into research.researchers(external_user_id, display_name) values ('commerce-reader', 'Commerce Reader') returning id")).id;
      await grant(reader, ["read"]);
    }
    const connect = async (adapter: ResearchAdapter) => {
      const { state, url } = await beginOAuth(db, actor, { provider: adapter.manifest.id, tenantId,
        host: isShopify(adapter) ? shopHost : undefined, redirectUri: "https://research.fixture.test/callback" });
      assert.ok(new URL(url).searchParams.get("state") === state);
      return (await completeOAuth(db, actor, { state, code: "commerce-fixture" }, transport)).connection;
    };
    if (!seedOnly) {
      fixture.writeScope = true;
      await assert.rejects(connect(shopify), { code: "write_permission_refused" });
      await assert.rejects(connect(razorpay), { code: "write_permission_refused" });
      fixture.writeScope = false;
    }
    const connections = { shopify: await connect(shopify), razorpay: await connect(razorpay) };
    const worker = { db, workerId: "commerce-fixture-worker", pageSize: 2, transport, sleep: async () => undefined };
    const queue = async (provider: keyof typeof connections, dataset: string) =>
      (await enqueueRun(db, actor, { connectionId: connections[provider].id, dataset, mode: "full" })).run.id;
    const importRun = async (provider: keyof typeof connections, dataset: string, status = "completed") => {
      const id = await queue(provider, dataset);
      await drain(worker);
      assert.equal((await one("select status from research.import_runs where id = $1", [id])).status, status, provider + " " + dataset);
      return id;
    };
    for (const descriptor of shopify.manifest.datasets) await importRun("shopify", descriptor.key);
    for (const descriptor of razorpay.manifest.datasets) await importRun("razorpay", descriptor.key);
    fixture.edited = true;
    await importRun("shopify", "orders");

    const overview = await tenantOverview(db, reader, tenantId);
    assert.equal(overview.connections.length, 2);
    assert.equal(overview.datasets.length, shopify.manifest.datasets.length + razorpay.manifest.datasets.length);
    const datasetId = (provider: keyof typeof connections, key: string) =>
      overview.datasets.find((row) => row.connection_id === connections[provider].id && row.dataset_key === key).id;
    const stored = async (provider: keyof typeof connections, dataset: string) => (await db.query(
      "select v.payload::text payload from research.source_records r join research.record_versions v on r.current_version_id = v.id where r.dataset_id = $1 order by r.external_id",
      [datasetId(provider, dataset)])).rows.map((row) => parseLossless(row.payload) as Record<string, JsonValue>);
    const orderRows = await listRecords(db, reader, datasetId("shopify", "orders"), {});
    const orderRecord = orderRows.records.find((row) => row.external_id === orderId);
    assert.ok(orderRecord);
    const orderDetail = await recordDetail(db, reader, orderRecord.id);
    assert.match(JSON.stringify(orderDetail), /masked text/);
    assert.doesNotMatch(JSON.stringify(orderDetail), /gid:\/\/shopify\/Customer\/87|TRACK-001/);
    if (!seedOnly) await assert.rejects(recordDetail(db, reader, orderRecord.id, { unmask: true }), /sensitive scope/);
    const versions = (await db.query("select payload::text payload from research.record_versions where record_id = $1", [orderRecord.id]))
      .rows.map((row) => parseLossless(row.payload) as Record<string, JsonValue>);
    const paymentRows = await stored("razorpay", "payments");
    assert.doesNotMatch(JSON.stringify(paymentRows), /4111111111111111|omit@example|arbitrary|cvv/);
    const invoice = (await listRecords(db, reader, datasetId("razorpay", "fee_invoice_exports"), {})).records[0];
    if (!seedOnly) {
      fixture.badChecksum = true;
      await assert.rejects(fetchProviderDocument(db, actor, invoice.id, transport), /checksum does not match/);
      fixture.badChecksum = false;
    }
    const doc = await fetchProviderDocument(db, actor, invoice.id, transport);
    assert.ok(doc);
    const original = syntheticPdf(feeInvoiceId);
    assert.equal(doc.sha256, createHash("sha256").update(original).digest("hex"));
    assert.deepEqual((await downloadDocument(db, actor, doc.documentId)).content, Buffer.from(original));
    for (const result of await runCommerceExperiments(stored, versions)) console.log(result.id, result.merchant + " merchant |", result.synthetic);

    if (!seedOnly) {
      fixture.partial = true;
      const partial = await importRun("shopify", "orders", "partially_completed");
      const ds = await one("select last_complete_run_id from research.datasets where id = $1", [datasetId("shopify", "orders")]);
      assert.notEqual(ds.last_complete_run_id, partial);
      fixture.partial = false;

      const interrupted = await queue("razorpay", "payments");
      await workOnce({ ...worker, onPage: ({ seq }) => { if (seq === 1) fixture.rateLimited = true; } });
      assert.equal((await one("select status from research.import_runs where id = $1", [interrupted])).status, "interrupted");
      fixture.rateLimited = false;
      await retryRun(db, actor, interrupted);
      await drain(worker);
      const resumed = await one("select status, distinct_count, issues from research.import_runs where id = $1", [interrupted]);
      assert.equal(resumed.status, "completed");
      assert.equal(Number(resumed.distinct_count), 9);
      assert.ok(resumed.issues.some((issue: { code: string }) => issue.code === "manual_retry"));

      fixture.expired = true;
      await importRun("razorpay", "orders", "authorization_required");
      fixture.expired = false;

      const authPaths = new Set(["/admin/oauth/access_token", "/token"]);
      for (const request of fixture.requests.filter((request) => request.method === "POST"))
        assert.ok(authPaths.has(request.path) || request.path === SHOPIFY_API && SHOPIFY_QUERIES[request.operation!].startsWith("query "));
    }
    console.log("PASS database-backed imports, versions, masking and original PDF", seedOnly ? "(Explorer seeded)" : "(disposable cluster)");
  } finally {
    await db.end();
    cluster?.stop();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });

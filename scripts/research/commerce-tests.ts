import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { shopify, SHOPIFY_API, SHOPIFY_QUERIES } from "../../lib/research/adapters/shopify";
import { razorpay, RAZORPAY_API } from "../../lib/research/adapters/razorpay";
import { AuthorizationRequired, InvalidProviderResponse, MutationBlocked, RateLimited, type AdapterContext, type Credentials, type ResearchAdapter, type PageRequest } from "../../lib/research/contract";
import { localSimulatorMode, liveStatus } from "../../lib/research/gate";
import { runAdapterContract } from "../../lib/research/contract-kit";
import { beginOAuth, checkHealth, completeOAuth, disconnect } from "../../lib/research/testing";
import { operationStatus, requestRefresh } from "../../lib/research/connections";
import { drainOps } from "../../lib/research/operations";
import { ingestFile } from "../../lib/research/files/ingest";
import "../../lib/research/adapters/index";
import { assertWebEnvironment, createResearchPool, migrate } from "../../lib/research/db";
import { drain, enqueueRun, retryRun, workOnce } from "../../lib/research/engine";
import { createGuardedHttp, pinnedHttpsTransport, validateConnectionHost } from "../../lib/research/http";
import { parseLossless, type JsonValue } from "../../lib/research/json";
import { downloadDocument, listRecords, recordDetail, tenantOverview } from "../../lib/research/service";
import { syntheticPdf } from "../../lib/research/simulators";
import { startCluster } from "../security-pg17-harness";
import { CommerceFixtures, otherShopHost, razorCredentials, razorpayAccount, shopCredentials, shopHost } from "./commerce-fixtures";
import { feeInvoiceExport, feeInvoiceId, orderId, settlementDay, shopAccount } from "./commerce-fixture-data";
import { runCommerceExperiments } from "./commerce-experiments";
import { commerceFixtureAppIds, commerceFixtureAppSecrets, commerceFixtureCode, signedFixtureShopifyCallback } from "./commerce-fixture-config";

async function verifyFixtureRestart() {
  const fixture = new CommerceFixtures();
  const shopContext = (sim: CommerceFixtures, credentials: Credentials = shopCredentials) => ({
    connection: { id: "shop-restart", tenantId: "fixture", externalAccountId: shopAccount, host: shopHost },
    credentials, http: createGuardedHttp(shopify.manifest, sim.transport, { connectionHost: shopHost }),
  });
  const razorContext = (sim: CommerceFixtures, credentials: Credentials = razorCredentials) => ({
    connection: { id: "razor-restart", tenantId: "fixture", externalAccountId: razorpayAccount, host: null },
    credentials, http: createGuardedHttp(razorpay.manifest, sim.transport),
  });
  const initial = fixture.snapshot();
  const shopTokens = await shopify.refreshCredentials!(shopContext(fixture));
  const razorTokens = await razorpay.refreshCredentials!(razorContext(fixture));
  fixture.edited = true;
  fixture.partial = true;

  const restored = new CommerceFixtures();
  const rotated = JSON.parse(JSON.stringify(fixture.snapshot()));
  restored.restore(rotated);
  assert.deepEqual(restored.snapshot(), rotated);
  assert.equal(restored.edited, true);
  assert.equal(restored.partial, false);
  assert.equal(restored.requests.length, 0);
  assert.throws(() => restored.restore(initial), /roll back/);
  assert.throws(() => restored.restore({ ...rotated, shopGenerations: { unknown_shop: 2 } }), /invalid Shopify/i);
  assert.throws(() => restored.restore({ ...rotated, razorGeneration: "2" }), /invalid commerce fixture snapshot/i);
  assert.deepEqual(restored.snapshot(), rotated, "invalid snapshots cannot change simulated provider state");

  const shop = shopContext(restored, shopTokens.credentials);
  const razor = razorContext(restored, razorTokens.credentials);
  await assert.rejects(shopify.validate(shopContext(restored)), AuthorizationRequired);
  await assert.rejects(razorpay.validate(razorContext(restored)), AuthorizationRequired);
  assert.equal((await shopify.validate(shop)).externalAccountId, shopAccount);
  assert.equal((await razorpay.validate(razor)).externalAccountId, razorpayAccount);
  const orders = await shopify.fetchPage(shop, { dataset: "orders", mode: "full", cursor: null, positionKey: "restart", pageSize: 2 });
  assert.equal((orders.records[0].payload as { edited: boolean }).edited, true);
  assert.doesNotMatch(JSON.stringify(rotated), /shpat_fixture|rz_refresh|synthetic-.*-client-secret/);

  await razorpay.revoke!(razor);
  assert.deepEqual(restored.revoked.sort(), ["access_token", "refresh_token"]);
  restored.restore(rotated);
  assert.equal(restored.snapshot().razorRevoked, true, "restoring the same generation cannot clear revocation");
  const restartedAfterRevoke = new CommerceFixtures();
  restartedAfterRevoke.restore(JSON.parse(JSON.stringify(restored.snapshot())));
  const revoked = razorContext(restartedAfterRevoke, razor.credentials);
  await assert.rejects(razorpay.validate(revoked), AuthorizationRequired);
  await assert.rejects(razorpay.refreshCredentials!(revoked), AuthorizationRequired);
  const newGrant = await razorpay.oauth!.exchangeCode({
    code: commerceFixtureCode, redirectUri: "https://research.example.test/callback",
    codeVerifier: "unused-by-razorpay", host: null, http: revoked.http,
  });
  assert.equal(restartedAfterRevoke.snapshot().razorGeneration, rotated.razorGeneration + 1);
  assert.notEqual(newGrant.credentials.access_token, revoked.credentials.access_token);
  assert.notEqual(newGrant.credentials.refresh_token, revoked.credentials.refresh_token);
  assert.equal((await razorpay.validate({ ...revoked, credentials: newGrant.credentials })).externalAccountId, razorpayAccount);
  await assert.rejects(razorpay.validate(revoked), AuthorizationRequired);
  await assert.rejects(razorpay.refreshCredentials!(revoked), AuthorizationRequired);
  console.log("PASS CommerceFixtures restart, source edit, generation validation and durable Razorpay revocation");
}

async function verifyUnifiedScenario() {
  const fixture = new CommerceFixtures();
  const shop: AdapterContext = {
    connection: { id: "unified-shop", tenantId: "fixture", externalAccountId: shopAccount, host: shopHost },
    credentials: shopCredentials, http: createGuardedHttp(shopify.manifest, fixture.transport, { connectionHost: shopHost }),
  };
  const razor: AdapterContext = {
    connection: { id: "unified-razor", tenantId: "fixture", externalAccountId: razorpayAccount, host: null },
    credentials: razorCredentials, http: createGuardedHttp(razorpay.manifest, fixture.transport),
  };

  async function collect(adapter: ResearchAdapter, context: AdapterContext, dataset: string) {
    const rows = [];
    let cursor: JsonValue = null;
    do {
      const page = await adapter.fetchPage(context, { dataset, mode: "full", cursor, positionKey: "unified", pageSize: 2 });
      rows.push(...page.records);
      cursor = page.nextCursor;
    } while (cursor !== null);
    return rows;
  }

  const shopOrder = "gid://shopify/Order/7001";
  const paymentId = "pay_SYNab12cd34ef56";
  assert.equal((await collect(shopify, shop, "orders")).some((row) => row.externalId === shopOrder), false);
  assert.equal((await collect(razorpay, razor, "payments")).some((row) => row.externalId === paymentId), false);
  fixture.enableUnifiedScenario();
  fixture.enableUnifiedScenario();

  const shopOrders = (await collect(shopify, shop, "orders")).filter((row) => row.externalId === shopOrder);
  assert.equal(shopOrders.length, 1);
  assert.equal((shopOrders[0].payload as { name: string }).name, "#1001");
  assert.match(JSON.stringify(shopOrders[0].payload), /"paymentId":"pay_SYNab12cd34ef56"/);
  assert.match(JSON.stringify(shopOrders[0].payload), /"sku":"SAR-RED-01"/);
  const fulfillment = (await collect(shopify, shop, "order_fulfillments")).find((row) => row.externalId === shopOrder);
  assert.match(JSON.stringify(fulfillment?.payload), /"number":"1234567890123"/);
  const variants = await collect(shopify, shop, "variants");
  assert.equal((variants.find((row) => row.externalId === "gid://shopify/ProductVariant/7001")?.payload as { sku: string }).sku, "SAR-RED-01");

  const orders = await collect(razorpay, razor, "orders");
  const candidates = orders.map((row) => row.payload as {
    id: string; receipt: string; amount: number; notes?: { shopify_order_id: string };
  }).filter((row) => row.notes?.shopify_order_id === shopOrder);
  assert.deepEqual(candidates.map(({ receipt, amount }) => [receipt, amount]), [["SHOPIFY #1001", 480000], ["SHOPIFY #1001 RETRY", 480000]]);
  const payments = await collect(razorpay, razor, "payments");
  const linked = payments.find((row) => row.externalId === paymentId)?.payload as { order_id: string | null; notes?: unknown; amount: number };
  assert.equal(linked.order_id, candidates[0].id);
  assert.deepEqual(linked.notes, { shopify_order_id: shopOrder });
  assert.equal(linked.amount, 480000);
  const standalone = payments.find((row) => row.externalId === "pay_SYNstandalone01")?.payload as typeof linked;
  assert.equal(standalone.amount, linked.amount);
  assert.equal(standalone.order_id, null);
  assert.equal(standalone.notes, undefined);
  console.log("PASS opt-in commerce scenario retains explicit, ambiguous and missing references");
}

async function main() {
  Object.assign(process.env, commerceFixtureAppIds, commerceFixtureAppSecrets, {
    RESEARCH_FIXTURE_TESTING: "1", RESEARCH_SHOPIFY_ALL_ORDERS: "0", RESEARCH_SHOPIFY_METAOBJECT_TYPE: "textile_spec",
  });
  await verifyFixtureRestart();
  await verifyUnifiedScenario();
  const fixture = new CommerceFixtures();
  const { transport } = fixture;
  const isShopify = (adapter: ResearchAdapter) => adapter.manifest.id === shopify.manifest.id;

  {
    for (const adapter of [shopify, razorpay]) {
      const shop = isShopify(adapter);
      const report = await runAdapterContract(adapter, {
        transport, credentials: shop ? shopCredentials : razorCredentials, host: shop ? shopHost : undefined,
        sourceFile: join(process.cwd(), "lib/research/adapters", shop ? "shopify.ts" : "razorpay.ts"),
      });
      assert.deepEqual(report.failures, []);
      console.log("PASS adapter contract", report.adapter, report.checks.length);
    }

    const shopHttp = createGuardedHttp(shopify.manifest, transport, { connectionHost: shopHost });
    const razorHttp = createGuardedHttp(razorpay.manifest, transport);
    const shopContext = { connection: { id: "1", tenantId: "fixture", externalAccountId: shopAccount, host: shopHost }, credentials: shopCredentials, http: shopHttp };
    const razorContext = { connection: { id: "2", tenantId: "fixture", externalAccountId: razorpayAccount, host: null }, credentials: razorCredentials, http: razorHttp };
    const req: PageRequest = { dataset: "orders", mode: "full", cursor: null, positionKey: "fixture:1", pageSize: 2 };

    const fixtureEnv: NodeJS.ProcessEnv = { NODE_ENV: "development", RESEARCH_SIMULATORS: "1", RESEARCH_WORKER_DATABASE_URL: "postgresql://research_collector@127.0.0.1/research",
      RESEARCH_LIVE_MODE: "authorized", RESEARCH_LIVE_AUTHORIZATION_REF: "test-only" };
    const webEnv: NodeJS.ProcessEnv = { NODE_ENV: "development", RESEARCH_WEB_DATABASE_URL: "postgresql://research_web@127.0.0.1/research", RESEARCH_CREDENTIAL_PUBLIC_KEY: "fixture" };
    for (const name of Object.keys(commerceFixtureAppSecrets))
      assert.throws(() => assertWebEnvironment({ ...webEnv, [name]: "fixture" }), { code: "credential_isolation" });
    assert.equal(localSimulatorMode(fixtureEnv), true);
    assert.equal(liveStatus(fixtureEnv).live, false);
    assert.equal(localSimulatorMode({ ...fixtureEnv, NODE_ENV: "production" }), false);
    assert.equal(localSimulatorMode({ ...fixtureEnv, RESEARCH_WORKER_DATABASE_URL: "postgresql://research_collector@hosted.invalid/research" }), false);
    const blockedBefore = fixture.requests.length;
    for (const host of [shopHost + ".evil.test", "evil." + shopHost, "-x.myshopify.com", "x-.myshopify.com",
      "https://" + shopHost, "lookalike.myshop1fy.com", shopHost + "/admin", "127.0.0.1"])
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
    await assert.rejects(razorpay.validate({ ...razorContext, credentials: { ...razorCredentials, access_token: "rzp_live_key" } }), AuthorizationRequired);
    await assert.rejects(pinnedHttpsTransport({ method: "GET", url: "https://" + RAZORPAY_API + "/v1/payments" }, { maxBytes: 100, timeoutMs: 100 }),
      { code: "fixture_only" });
    await assert.rejects(createGuardedHttp(shopify.manifest, undefined, { connectionHost: shopHost })({
      method: "POST", url: "https://" + shopHost + SHOPIFY_API,
      body: JSON.stringify({ operationName: "ShopIdentity", query: SHOPIFY_QUERIES.ShopIdentity }),
    }), { code: "fixture_only" });
    assert.equal(fixture.requests.length, blockedBefore, "blocked calls never reached the transport");

    await assert.rejects(shopify.validate({ ...shopContext, connection: { ...shopContext.connection, host: otherShopHost },
      http: createGuardedHttp(shopify.manifest, transport, { connectionHost: otherShopHost }) }), AuthorizationRequired);
    fixture.wrongAccount = true;
    await assert.rejects(shopify.fetchPage(shopContext, req), /different shop account/);
    await assert.rejects(razorpay.fetchPage({ ...razorContext, connection: { ...razorContext.connection, externalAccountId: "acc_wrong" } }, req), /different merchant account/);
    fixture.wrongAccount = false;
    fixture.wrongHost = true;
    await assert.rejects(shopify.validate(shopContext), /different shop host/);
    fixture.wrongHost = false;
    fixture.writeScope = true;
    await assert.rejects(shopify.validate(shopContext), /not exclusively read-only/);
    await assert.rejects(razorpay.validate({ ...razorContext, credentials: { ...razorCredentials, granted_scope: "read_write" } }), /exclusively read_only/);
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
    assert.match(String(partial.truncatedReason), /^Shopify GraphQL errors: ACCESS_DENIED at \?$/);
    // Live finding (TTT dev store, 2026-11-30): without read_customers, customer { id } made every order page partial.
    assert.equal(fixture.requests.filter((r) => r.operation === "Shopify_orders").at(-1)?.withCustomer, true);
    fixture.noCustomers = true;
    const withheld = await shopify.fetchPage(shopContext, req);
    assert.equal(fixture.requests.filter((r) => r.operation === "Shopify_orders").at(-1)?.withCustomer, false);
    assert.equal(withheld.truncated, undefined);
    assert.equal((withheld.records[0].payload as any).customer, undefined);
    assert.equal(withheld.records[0].provenance?.customerWithheld, true);
    assert.equal(withheld.records[0].provenance?.partialResponse, false);
    assert.equal(withheld.records[0].completeness, "partial"); // orders stay list-partial by design
    fixture.noCustomers = false;
    fixture.customerDenied = true; // scopes say granted but Shopify still denies: the issue names code and path, never the message
    const denied = await shopify.fetchPage(shopContext, req);
    assert.equal(denied.truncated, true);
    assert.equal(denied.truncatedReason, "Shopify GraphQL errors: ACCESS_DENIED at orders.nodes.[].customer");
    fixture.customerDenied = false;
    fixture.repeatNested = true;
    const repeated = await shopify.fetchPage(shopContext, req);
    assert.equal(repeated.truncated, true);
    assert.equal((repeated.records[0].payload as any).lineItems.nodes.length, 10);
    fixture.repeatNested = false;
    const history = { ...req, mode: "range" as const, since: "2025-01-01", until: "2025-01-02" };
    await assert.rejects(shopify.fetchPage(shopContext, history), { code: "history_scope_required" });
    fixture.allOrders = true;
    assert.deepEqual((await shopify.fetchPage(shopContext, history)).records, []);
    fixture.allOrders = false;
    const range = { ...req, mode: "range" as const, since: settlementDay };
    const window = await shopify.fetchPage(shopContext, range);
    assert.equal(window.records.length, 2);
    const lastWindow = await shopify.fetchPage(shopContext, { ...range, cursor: window.nextCursor });
    assert.equal(lastWindow.records.length, 2);
    assert.equal(lastWindow.nextCursor, null);
    assert.equal(fixture.requests.filter((r) => r.operation === "Shopify_orders").slice(-2)[0].filter,
      fixture.requests.filter((r) => r.operation === "Shopify_orders").at(-1)?.filter);
    const incremental = await shopify.fetchPage(shopContext, { ...req, mode: "incremental", since: settlementDay + "T00:05:00Z" });
    assert.equal(incremental.records.length, 2);
    assert.ok(fixture.requests.some((r) => r.filter?.includes("23:55:00")));
    fixture.malformedMoney = true;
    await assert.rejects(razorpay.fetchPage(razorContext, { ...req, dataset: "payments" }), /minor units/);
    fixture.malformedMoney = false;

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

  const cluster = await startCluster("commerce_research");
  if (typeof cluster === "string") throw new Error(cluster);
  const db = createResearchPool("postgresql://postgres@127.0.0.1:" + cluster.port + "/commerce_research");
  const one = async (sql: string, values: unknown[] = []) => (await db.query(sql, values)).rows[0];

  try {
    await migrate(db, { fixtureOnly: true });
    const actor = (await one("insert into research.researchers(external_user_id, display_name) values ('commerce-actor', 'Commerce Researcher') returning id")).id;
    const tenantId = (await one("insert into research.tenants(label, consent_reference, consent_recorded_at) values ('Synthetic Commerce', 'FIXTURE', now()) returning id")).id;
    const grant = async (researcher: string, scopes: string[]) => {
      await db.query("insert into research.grants(researcher_id, tenant_id, scopes, granted_by, reason) values ($1,$2,$3,'fixture','commerce acceptance')", [researcher, tenantId, scopes]);
    };
    await grant(actor, ["read", "manage", "import", "export", "sensitive"]);
    const reader = (await one("insert into research.researchers(external_user_id, display_name) values ('commerce-reader', 'Commerce Reader') returning id")).id;
    await grant(reader, ["read"]);
    const connect = async (adapter: ResearchAdapter, fault?: "signature" | "unsigned" | "domain" | "stale" | "state" | "duplicate") => {
      const { state, url } = await beginOAuth(db, actor, { provider: adapter.manifest.id, tenantId,
        host: isShopify(adapter) ? shopHost : undefined, redirectUri: "https://research.example.test/api/internal/research/oauth/callback" });
      assert.equal(new URL(url).searchParams.get("state"), state);
      assert.ok(!new URL(url).searchParams.has("code_challenge"));
      const code = commerceFixtureCode;
      const q = isShopify(adapter) ? signedFixtureShopifyCallback(fault === "state" ? "foreign" : state, fault === "domain" ? otherShopHost : shopHost, code,
        fault === "stale" ? Math.floor(Date.now() / 1000) - 1000 : undefined) : new URLSearchParams({ state, code });
      if (fault === "unsigned") q.delete("hmac");
      if (fault === "signature") q.set("hmac", "0".repeat(64));
      if (fault === "duplicate") q.append("shop", shopHost);
      const input = { state, code, callbackQuery: q.toString() };
      const connected = await completeOAuth(db, actor, input, transport);
      await assert.rejects(completeOAuth(db, actor, input, transport), /invalid, expired or already used/i);
      return connected.connection;
    };
    const beforeInvalid = fixture.requests.length;
    for (const fault of ["signature", "unsigned", "domain", "stale", "state", "duplicate"] as const)
      await assert.rejects(connect(shopify, fault), { code: "invalid_callback" });
    assert.equal(fixture.requests.length, beforeInvalid);
    fixture.writeScope = true;
    await assert.rejects(connect(shopify), { code: "write_permission_refused" });
    await assert.rejects(connect(razorpay), { code: "write_permission_refused" });
    fixture.writeScope = false;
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
    await assert.rejects(recordDetail(db, reader, orderRecord.id, { unmask: true }), /sensitive scope/);
    const versions = (await db.query("select payload::text payload from research.record_versions where record_id = $1", [orderRecord.id]))
      .rows.map((row) => parseLossless(row.payload) as Record<string, JsonValue>);
    const paymentRows = await stored("razorpay", "payments");
    assert.doesNotMatch(JSON.stringify(paymentRows), /4111111111111111|omit@example|arbitrary|cvv/);
    const original = Buffer.from(syntheticPdf(feeInvoiceId));
    const invoice = await ingestFile(db, actor, { tenantId, filename: "fixture-fee-invoice.pdf", bytes: original, declaredMediaType: "application/pdf" });
    const duplicate = await ingestFile(db, actor, { tenantId, filename: "fixture-fee-copy.pdf", bytes: original });
    assert.equal(invoice.documentId, duplicate.documentId);
    const pdf = await downloadDocument(db, actor, invoice.documentId);
    assert.deepEqual(pdf.content, original);
    assert.equal((await one("select sha256 from research.documents where id = $1", [invoice.documentId])).sha256,
      createHash("sha256").update(original).digest("hex"));
    await assert.rejects(downloadDocument(db, reader, invoice.documentId), /export scope/);
    const fee = await ingestFile(db, actor, { tenantId, filename: "fixture-fee-rows.csv", bytes: Buffer.from(feeInvoiceExport) });
    const fees = await listRecords(db, reader, fee.datasets[0], {});
    const values = Object.fromEntries(fees.records[0].payload.cells.map((cell: { header: string; raw: string }) => [cell.header, cell.raw]));
    const feeRow = { ...values, fee: Number(values.fee), tax: Number(values.tax), total: Number(values.total) };
    for (const result of await runCommerceExperiments(stored, versions, feeRow)) console.log(result.id, result.merchant + " merchant |", result.synthetic);

    {
      fixture.partial = true;
      const partial = await importRun("shopify", "orders", "partially_completed");
      const ds = await one("select last_complete_run_id from research.datasets where id = $1", [datasetId("shopify", "orders")]);
      assert.notEqual(ds.last_complete_run_id, partial);
      fixture.partial = false;

      const interrupted = await queue("razorpay", "payments");
      await workOnce({ ...worker, onPage: ({ seq }) => { if (seq === 1) fixture.rateLimited = true; } });
      const deferred = await one("select status, pages, lease_token, next_attempt_at, issues from research.import_runs where id = $1", [interrupted]);
      assert.equal(deferred.status, "queued");
      assert.equal(deferred.lease_token, null, "provider backoff releases the worker lease");
      assert.equal(deferred.pages, 1, "the committed first-page checkpoint is preserved");
      const checkpoint = await one("select cursor_out from research.import_checkpoints where run_id = $1 order by seq desc limit 1", [interrupted]);
      assert.ok(checkpoint.cursor_out, "retry resumes from the committed checkpoint cursor");
      assert.ok(deferred.issues.some((issue: { code: string }) => issue.code === "provider_retry_deferred"));
      fixture.rateLimited = false;
      await db.query("update research.import_runs set next_attempt_at = now() where id = $1", [interrupted]);
      await drain(worker);
      const resumed = await one("select status, distinct_count, issues from research.import_runs where id = $1", [interrupted]);
      assert.equal(resumed.status, "completed");
      assert.equal(Number(resumed.distinct_count), 9);
      assert.ok(resumed.issues.some((issue: { code: string }) => issue.code === "provider_retry_deferred"));

      fixture.enableUnifiedScenario();
      fixture.edited = false;
      const unifiedPayment = "pay_SYNab12cd34ef56";
      const paymentHistory = async () => (await db.query(
        `select r.id, v.payload->>'amount_refunded' as amount_refunded, v.payload->>'refund_status' as refund_status
         from research.source_records r join research.record_versions v on v.record_id = r.id
         where r.dataset_id = $1 and r.external_id = $2 order by amount_refunded`,
        [datasetId("razorpay", "payments"), unifiedPayment],
      )).rows;
      await importRun("razorpay", "payments");
      const initialHistory = await paymentHistory();
      assert.equal(initialHistory.length, 1);
      const [originalPayment] = initialHistory;
      assert.equal(originalPayment.amount_refunded, "0");
      assert.equal(originalPayment.refund_status, null);
      fixture.edited = true;
      await importRun("razorpay", "payments");
      await importRun("razorpay", "payments");
      assert.deepEqual(await paymentHistory(), [
        originalPayment,
        { id: originalPayment.id, amount_refunded: "5000", refund_status: "partial" },
      ]);
      await importRun("razorpay", "refunds");
      const refund = (await stored("razorpay", "refunds")).find((row) => row.payment_id === unifiedPayment);
      assert.equal(refund?.amount, 5000);
      assert.equal(refund?.status, "processed");
      console.log("PASS unified Razorpay partial refund creates one payment revision across repeated collection");

      for (const connection of Object.values(connections)) {
        const { operation } = await requestRefresh(db, actor, connection.id);
        await drainOps(worker);
        const renewed = await operationStatus(db, actor, operation);
        assert.equal(renewed.status, "succeeded", renewed.error);
        assert.equal((await checkHealth(db, actor, connection.id, transport)).ok, true);
      }
      fixture.wrongAccount = true;
      const rejectedRefresh = await requestRefresh(db, actor, connections.razorpay.id);
      await drainOps(worker);
      assert.equal((await operationStatus(db, actor, rejectedRefresh.operation)).error_code, "authorization_required");
      fixture.wrongAccount = false;
      connections.razorpay = await connect(razorpay);
      const revoke = await disconnect(db, actor, connections.razorpay.id, transport);
      assert.equal(revoke.revoke, "revoked");
      assert.deepEqual(fixture.revoked.sort(), ["access_token", "refresh_token"]);

      fixture.expired = true;
      await importRun("shopify", "orders", "authorization_required");
      fixture.expired = false;

      const authPaths = new Set(["/admin/oauth/access_token", "/token", "/revoke"]);
      for (const request of fixture.requests.filter((request) => request.method === "POST"))
        assert.ok(authPaths.has(request.path) || request.path === SHOPIFY_API && SHOPIFY_QUERIES[request.operation!].startsWith("query "));
    }
    console.log("PASS worker lifecycle, imports, versions, masking and original upload (disposable cluster)");
  } finally {
    await db.end();
    cluster.stop();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });

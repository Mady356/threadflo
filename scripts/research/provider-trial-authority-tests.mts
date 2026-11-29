// Five-provider first-trial authority: reviewed request rules and the owner-only approval store.
// Local synthetic acceptance only. No provider is contacted; the real HTTPS transport stays closed.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { startCluster } from "../security-pg17-harness";
import { createResearchPool, migrate, withActor } from "../../lib/research/db";
import { assertLiveRecorded, assertTrialCollection, assertTrialOperation, assertTrialRequest, type TrialPolicy } from "../../lib/research/gate";
import { SHOPIFY_TRIAL_SCOPES, TRIAL_CONSTANTS as C } from "../../lib/research/trial-rules";
import { SHOPIFY_API } from "../../lib/research/adapters/shopify";
import { SHOPIFY_TOKEN_PATH } from "../../lib/research/adapters/shopify-oauth";
import { RAZORPAY_API } from "../../lib/research/adapters/razorpay";
import { RAZORPAY_AUTH } from "../../lib/research/adapters/razorpay-oauth";
import { SHIPROCKET_OFFICIAL_HOST } from "../../lib/research/adapters/shiprocket";
import { DELHIVERY_STAGING_HOST, DELHIVERY_TRACK_PATH, delhiveryStaging } from "../../lib/research/adapters/delhivery";
import { META_API_VERSION, META_GRAPH_HOST } from "../../lib/research/adapters/meta-ads";
import { createRequire } from "node:module";
// The adapter registry lives in the CommonJS module graph that the worker and CI registry check use.
const require = createRequire(import.meta.url);
require("../../lib/research/adapters/index.ts");
const { getAdapter } = require("../../lib/research/registry.ts") as typeof import("../../lib/research/registry");

let passed = 0;
const pass = (name: string) => { passed++; console.log(`PASS ${name}`); };
const refusedRe = /outside the trial approval|enrollment window has closed/;

// ---------- P01 copied constants still equal the reviewed adapters ----------
assert.equal(C.shopifyGraphql, SHOPIFY_API);
assert.equal(C.shopifyToken, SHOPIFY_TOKEN_PATH);
assert.equal(C.razorpayApi, `https://${RAZORPAY_API}`);
assert.equal(C.razorpayAuth, `https://${RAZORPAY_AUTH}`);
assert.equal(C.shiprocketApi, `https://${SHIPROCKET_OFFICIAL_HOST}`);
assert.equal(C.delhiveryStaging, `https://${DELHIVERY_STAGING_HOST}`);
assert.equal(C.delhiveryTrack, DELHIVERY_TRACK_PATH);
assert.equal(C.metaGraph, `https://${META_GRAPH_HOST}`);
assert.equal(C.metaVersion, META_API_VERSION);
pass("P01 trial rule constants match the reviewed adapter origins and paths");

// ---------- P02 staging Delhivery is a separate adapter pinned to the staging host ----------
assert.equal(delhiveryStaging.manifest.id, "delhivery.staging");
assert.deepEqual(delhiveryStaging.manifest.endpoints.map(e => e.host), [DELHIVERY_STAGING_HOST]);
assert.deepEqual(getAdapter("delhivery.staging").manifest.endpoints, delhiveryStaging.manifest.endpoints);
assert.notEqual(getAdapter("delhivery").manifest.endpoints[0].host, DELHIVERY_STAGING_HOST);
pass("P02 Delhivery staging adapter is registered with only the staging origin; production adapter unchanged");

// ---------- P03 Shopify trial OAuth asks only for reviewed scopes ----------
process.env.RESEARCH_SHOPIFY_CLIENT_ID = "synthetic-shopify-client";
const shopUrl = new URL(getAdapter("shopify.research").oauth!.authorizationUrl({ state: "s", redirectUri: "https://research.invalid/cb", codeChallenge: "c", host: "threadflo-test-textiles.myshopify.com", trialStage: "identity" }));
assert.deepEqual(shopUrl.searchParams.get("scope")!.split(","), SHOPIFY_TRIAL_SCOPES);
assert.ok(!SHOPIFY_TRIAL_SCOPES.some(s => s === "read_customers" || s === "read_all_orders" || s.startsWith("write_")));
const fullUrl = new URL(getAdapter("shopify.research").oauth!.authorizationUrl({ state: "s", redirectUri: "https://research.invalid/cb", codeChallenge: "c", host: "threadflo-test-textiles.myshopify.com" }));
assert.ok(fullUrl.searchParams.get("scope")!.includes("read_customers"), "non-trial fixture path keeps its existing scopes");
pass("P03 Shopify trial authorization requests products, orders, locations and inventory read only");

const base = (provider: string, extra: Partial<TrialPolicy>): TrialPolicy => ({
  provider, account_id: "", origin: "", auth_origin: null, datasets: [], start_date: "2026-11-20", end_date: "2026-11-21",
  enrollment_open: false, connection_id: randomUUID(), broad_exception: null, ...extra });
const ok = (p: TrialPolicy, phase: Parameters<typeof assertTrialRequest>[1], method: string, url: string, body?: unknown, window?: object, dataset?: string) =>
  assert.doesNotThrow(() => assertTrialRequest(p, phase, { method: method as "GET", url, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) }, window, dataset), `${phase} ${method} ${url}`);
const no = (p: TrialPolicy, phase: Parameters<typeof assertTrialRequest>[1], method: string, url: string, body?: unknown, window?: object, dataset?: string) =>
  assert.throws(() => assertTrialRequest(p, phase, { method: method as "GET", url, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) }, window, dataset), refusedRe, `${phase} ${method} ${url}`);
const day = { since: "2026-11-20", until: "2026-11-21" };

// ---------- P04 Shopify ----------
{
  const origin = "https://threadflo-test-textiles.myshopify.com";
  const p = base("shopify.research", { account_id: "gid://shopify/Shop/1", origin, auth_origin: origin, datasets: ["orders", "shop"], enrollment_open: true });
  const gql = origin + C.shopifyGraphql;
  const filter = "updated_at:>='2026-11-20T00:00:00.000Z' updated_at:<'2026-11-21T00:00:00.000Z'";
  ok(p, "enrollment", "POST", origin + C.shopifyToken, { client_id: "x", client_secret: "y", code: "c", expiring: 1 });
  no(p, "identity", "POST", origin + C.shopifyToken, { code: "c" });
  ok(p, "identity", "POST", origin + C.shopifyToken, { grant_type: "refresh_token", refresh_token: "r" });
  ok(p, "enrollment", "POST", gql, { operationName: "ShopIdentity" });
  ok(p, "collection", "POST", gql, { operationName: "Shopify_orders", variables: { first: 4, after: null, filter } }, day, "orders");
  ok(p, "collection", "POST", gql, { operationName: "Shopify_orders_lineItems", variables: { id: "gid://shopify/Order/9", after: "x" } }, day, "orders");
  no(p, "collection", "POST", gql, { operationName: "Shopify_orders", variables: { first: 4, after: null, filter: null } }, day, "orders");
  no(p, "collection", "POST", gql, { operationName: "Shopify_orders", variables: { filter: filter.replace("11-21", "11-22") } }, day, "orders");
  no(p, "collection", "POST", gql, { operationName: "Shopify_customers", variables: { filter } }, day, "orders");
  no(p, "collection", "POST", gql.replace("threadflo-test-textiles", "another-shop"), { operationName: "ShopIdentity" }, day, "orders");
  no(p, "identity", "POST", gql, { operationName: "Shopify_orders", variables: { filter } });
  no(p, "collection", "GET", gql, undefined, day, "orders");
  pass("P04 Shopify admits only the pinned shop's token, identity and windowed approved dataset queries");
}

// ---------- P05 Razorpay ----------
{
  const p = base("razorpay.research", { account_id: "acc_TTTEST000001", origin: C.razorpayApi, auth_origin: C.razorpayAuth, datasets: ["payments"], enrollment_open: true });
  const from = Date.UTC(2026, 10, 20) / 1000, to = Date.UTC(2026, 10, 21) / 1000 - 1;
  ok(p, "enrollment", "POST", C.razorpayAuth + "/token", { grant_type: "authorization_code", code: "c" });
  no(p, "enrollment", "POST", C.razorpayAuth + "/revoke", { token: "t" });
  ok(p, "collection", "POST", C.razorpayAuth + "/token", { grant_type: "refresh_token" }, day, "payments");
  ok(p, "collection", "GET", `${C.razorpayApi}/v1/payments?count=100&skip=0&from=${from}&to=${to}`, undefined, day, "payments");
  no(p, "collection", "GET", `${C.razorpayApi}/v1/payments?count=100&skip=0&from=${from}&to=${to + 86400}`, undefined, day, "payments");
  no(p, "collection", "GET", `${C.razorpayApi}/v1/settlements?count=100&skip=0&from=${from}&to=${to}`, undefined, day, "payments");
  no(p, "collection", "GET", `${C.razorpayApi}/v1/payments/pay_1`, undefined, day, "payments");
  no(p, "collection", "POST", `${C.razorpayApi}/v1/payments?from=${from}&to=${to}`, "{}", day, "payments");
  pass("P05 Razorpay admits partner token grants and the exact UTC-window payments list only");
}

// ---------- P06 Shiprocket ----------
{
  const api = C.shiprocketApi + C.shiprocketRoot;
  const p = base("shiprocket", { account_id: "770001", origin: C.shiprocketApi, datasets: ["orders"], enrollment_open: true, broad_exception: "SR-EXC-2026-11-001" });
  ok(p, "enrollment", "POST", `${api}/auth/login`, { email: "api-user@example.invalid", password: "x" });
  no(p, "identity", "POST", `${api}/auth/login`, {});
  ok(p, "enrollment", "GET", `${api}/shipments?page=1&per_page=1`);
  ok(p, "identity", "GET", `${api}/shipments/123456`);
  no(p, "identity", "GET", `${api}/shipments?page=2&per_page=50`);
  ok(p, "collection", "GET", `${api}/orders?page=1&per_page=100&from=2026-11-20&to=2026-11-21`, undefined, day, "orders");
  no(p, "collection", "GET", `${api}/orders?page=1&per_page=100&from=2026-11-01&to=2026-11-21`, undefined, day, "orders");
  no(p, "collection", "GET", `${api}/orders?page=1&per_page=100`, undefined, day, "orders");
  no(p, "collection", "POST", `${api}/orders/create/adhoc`, "{}", day, "orders");
  no(p, "collection", "POST", `${api}/courier/generate/pickup`, "{}", day, "orders");
  no(p, "collection", "GET", `${api}/account/details/wallet-balance`, undefined, day, "orders");
  pass("P06 Shiprocket admits transient login, company identity and the windowed order list; no booking, pickup or wallet");
}

// ---------- P07 Delhivery staging ----------
{
  const p = base("delhivery.staging", { account_id: "TTT-DLV-STAGING", origin: C.delhiveryStaging, datasets: ["known_awb_tracking"], start_date: null, end_date: null, broad_exception: "DLV-EXC-2026-11-001" });
  const track = `${C.delhiveryStaging}${C.delhiveryTrack}`;
  ok(p, "collection", "GET", `${track}?waybill=TTT0000001,TTT0000002`, undefined, undefined, "known_awb_tracking");
  no(p, "collection", "GET", `https://track.delhivery.com${C.delhiveryTrack}?waybill=TTT0000001`, undefined, undefined, "known_awb_tracking");
  no(p, "collection", "GET", `${track}?waybill=TTT0000001&ref_ids=x`, undefined, undefined, "known_awb_tracking");
  no(p, "collection", "GET", `${track}?waybill=${Array.from({ length: 51 }, (_, i) => `TTT00000${String(i).padStart(2, "0")}`).join(",")}`, undefined, undefined, "known_awb_tracking");
  no(p, "collection", "POST", `${C.delhiveryStaging}/api/cmu/create.json`, "{}", undefined, "known_awb_tracking");
  pass("P07 Delhivery staging admits bounded tracking on the staging origin only; production and booking refused");
}

// ---------- P08 Meta ----------
{
  const v = `${C.metaGraph}/${C.metaVersion}`;
  const p = base("meta.ads", { account_id: "act_100000000000001", origin: C.metaGraph, datasets: ["campaigns", "insights_account_daily"], enrollment_open: true });
  ok(p, "enrollment", "GET", `${v}/me/permissions?limit=100`);
  ok(p, "enrollment", "GET", `${v}/act_100000000000001?fields=id,account_id,currency`);
  no(p, "enrollment", "GET", `${v}/act_999?fields=id`);
  ok(p, "collection", "GET", `${v}/act_100000000000001/campaigns?fields=id,name&limit=100`, undefined, undefined, "campaigns");
  no(p, "collection", "GET", `${v}/act_100000000000001/adsets?fields=id`, undefined, undefined, "campaigns");
  const tr = encodeURIComponent(JSON.stringify({ since: "2026-11-20", until: "2026-11-20" }));
  const window = { since: "2026-11-20", until: "2026-11-20" };
  ok(p, "collection", "GET", `${v}/act_100000000000001/insights?level=account&fields=spend&time_range=${tr}&time_increment=1&limit=100`, undefined, window, "insights_account_daily");
  no(p, "collection", "GET", `${v}/act_100000000000001/insights?level=account&fields=spend&time_range=${tr}&breakdowns=age`, undefined, window, "insights_account_daily");
  no(p, "collection", "GET", `${v}/act_100000000000001/insights?level=account&time_range=${encodeURIComponent(JSON.stringify({ since: "2026-11-01", until: "2026-11-20" }))}`, undefined, window, "insights_account_daily");
  no(p, "collection", "POST", `${v}/act_100000000000001/campaigns`, "{}", undefined, "campaigns");
  no(p, "collection", "POST", `${v}/act_100000000000001/insights`, "{}", window, "insights_account_daily");
  pass("P08 Meta admits permission/account identity, structure edges and exact-window synchronous Insights; no writes or async jobs");
}

// ---------- P09 collection windows, modes and enrollment ----------
{
  const conn = (p: TrialPolicy) => ({ id: p.connection_id!, external_account_id: p.account_id, credential_epoch: 3 });
  const run = (mode: string, since?: string, until?: string) => ({ mode, params: { since, until }, intent_credential_epoch: 3 });
  const rp = base("razorpay.research", { account_id: "acc_TTTEST000001", datasets: ["payments"] });
  assert.doesNotThrow(() => assertTrialCollection(rp, rp.provider, conn(rp), run("range", "2026-11-20", "2026-11-21"), "payments"));
  assert.throws(() => assertTrialCollection(rp, rp.provider, conn(rp), run("range", "2026-11-20", "2026-11-20"), "payments"), refusedRe, "exclusive end");
  assert.throws(() => assertTrialCollection(rp, rp.provider, conn(rp), run("range", "2026-11-19", "2026-11-21"), "payments"), refusedRe);
  assert.throws(() => assertTrialCollection(rp, rp.provider, conn(rp), run("full"), "payments"), refusedRe);
  assert.throws(() => assertTrialCollection({ ...rp, connection_id: null }, rp.provider, conn(rp), run("range", "2026-11-20", "2026-11-21"), "payments"), refusedRe, "unbound connection");
  assert.throws(() => assertTrialCollection(rp, rp.provider, { ...conn(rp), external_account_id: "acc_OTHER0000001" }, run("range", "2026-11-20", "2026-11-21"), "payments"), refusedRe);
  assert.throws(() => assertTrialCollection(rp, rp.provider, { ...conn(rp), credential_epoch: 4 }, run("range", "2026-11-20", "2026-11-21"), "payments"), refusedRe);
  const meta = base("meta.ads", { account_id: "act_1", datasets: ["campaigns", "insights_account_daily"], start_date: "2026-11-20", end_date: "2026-11-20" });
  assert.doesNotThrow(() => assertTrialCollection(meta, meta.provider, conn(meta), run("full"), "campaigns"));
  assert.doesNotThrow(() => assertTrialCollection(meta, meta.provider, conn(meta), run("range", "2026-11-20", "2026-11-20"), "insights_account_daily"));
  assert.throws(() => assertTrialCollection(meta, meta.provider, conn(meta), run("full"), "insights_account_daily"), refusedRe);
  const dl = base("delhivery.staging", { account_id: "TTT", datasets: ["known_awb_tracking"], start_date: null, end_date: null });
  assert.doesNotThrow(() => assertTrialCollection(dl, dl.provider, conn(dl), run("full"), "known_awb_tracking"));
  assert.doesNotThrow(() => assertTrialOperation({ ...dl, enrollment_open: true }, "connect"));
  assert.throws(() => assertTrialOperation(dl, "connect"), /outside the trial approval/);
  assert.throws(() => assertTrialRequest({ ...meta, enrollment_open: false }, "enrollment", { method: "GET", url: `${C.metaGraph}/${C.metaVersion}/me/permissions` }), /enrollment window has closed/);
  pass("P09 every provider collects only after binding, within the approved account, epoch, dataset, mode and window");
}

// ---------- P10 Zoho US (first trial) uses its own data-centre origins; India origins are refused ----------
{
  const p = base("zoho.books.com", { account_id: "949157003", origin: "https://www.zohoapis.com", auth_origin: "https://accounts.zoho.com", datasets: ["invoices"], enrollment_open: true, start_date: "2026-12-02", end_date: "2026-12-02" });
  const w = { since: "2026-12-02", until: "2026-12-02" };
  ok(p, "enrollment", "POST", "https://accounts.zoho.com/oauth/v2/token", "grant_type=authorization_code&code=x");
  ok(p, "enrollment", "GET", "https://www.zohoapis.com/books/v3/organizations");
  ok(p, "collection", "GET", "https://www.zohoapis.com/books/v3/invoices?organization_id=949157003&date_start=2026-12-02&date_end=2026-12-02", undefined, w, "invoices");
  no(p, "collection", "GET", "https://www.zohoapis.in/books/v3/invoices?organization_id=949157003&date_start=2026-12-02&date_end=2026-12-02", undefined, w, "invoices");
  no(p, "enrollment", "POST", "https://accounts.zoho.in/oauth/v2/token", "grant_type=authorization_code&code=x");
  no(p, "collection", "GET", "https://www.zohoapis.com/books/v3/invoices?organization_id=949157004&date_start=2026-12-02&date_end=2026-12-02", undefined, w, "invoices");
  pass("P10 Zoho US trial admits only accounts.zoho.com / www.zohoapis.com for the approved organization and day");
}

// ---------- P11 Zoho signed portal links are dropped (first actual trial finding) ----------
{
  const { zohoResearchAdapters } = await import("../../lib/research/adapters/zoho");
  const zus = zohoResearchAdapters.find((a) => a.manifest.id === "zoho.books.com")!;
  assert.equal(zus.manifest.adapterVersion, "0.1.1");
  const page = (link: string) => async () => {
    const text = JSON.stringify({ code: 0, message: "success", page_context: { page: 1, per_page: 200, has_more_page: false },
      invoices: [{ invoice_id: "1054081000000115001", invoice_number: "INV-000001", reference_number: "TTT-1001", date: "2026-11-29", total: 2396, status: "paid",
        invoice_url: `https://zohosecurepay.com/books/threadfl/secure?CInvoiceID=${link}` }] });
    return { status: 200, headers: { "content-type": "application/json" }, bytes: new TextEncoder().encode(text), text };
  };
  const fetchOnce = (link: string) => zus.fetchPage({ connection: { id: "c", tenantId: "t", externalAccountId: "949157003", host: null },
    credentials: { access_token: "x", scope: "ZohoBooks.settings.READ,ZohoBooks.invoices.READ" }, http: page(link) as never },
    { dataset: "invoices", mode: "range", since: "2026-11-29", until: "2026-11-29", cursor: null, pageSize: 200 } as never);
  const [a, b] = await Promise.all([fetchOnce("2-signed-aaaa"), fetchOnce("2-signed-bbbb")]);
  assert.deepEqual(a.records[0].payload, b.records[0].payload, "same invoice, different signed link => identical payload");
  assert.ok(!JSON.stringify(a.records[0].payload).includes("zohosecurepay"), "no signed link stored");
  assert.deepEqual(a.records[0].provenance, { omitted_signed_links: ["invoice_url"] });
  assert.equal((a.records[0].payload as Record<string, unknown>).total !== undefined, true);
  pass("P11 Zoho invoice_url and other signed *_url links are omitted (names kept as provenance), so unchanged invoices dedupe");
}

// ---------- P12 Explorer offers stage-2 authorization only for an identity-only Zoho trial connection ----------
{
  const { identityOnlyTrial } = await import("../../components/research/ResearchExplorer");
  assert.equal(identityOnlyTrial({ provider: "zoho.books.com", status: "active", granted_permissions: ["ZohoBooks.settings.READ"] }), true);
  assert.equal(identityOnlyTrial({ provider: "zoho.books.com", status: "active", granted_permissions: ["ZohoBooks.settings.READ", "ZohoBooks.invoices.READ"] }), false);
  assert.equal(identityOnlyTrial({ provider: "zoho.books.com", status: "revoked", granted_permissions: ["ZohoBooks.settings.READ"] }), false);
  assert.equal(identityOnlyTrial({ provider: "shopify.research", status: "active", granted_permissions: ["ZohoBooks.settings.READ"] }), false);
  pass("P12 Explorer shows 'Complete collection authorization' only for an active identity-only Zoho connection");
}

// ---------- P13 Meta sandbox business waiver: exact account only, never reads business fields, requires zero spend ----------
{
  const { metaAds } = await import("../../lib/research/adapters/meta-ads");
  const act = "act_1549531426935220";
  const seen: string[] = [];
  const http = (spent: string) => (async (req: { url: string }) => {
    const u = new URL(req.url); seen.push(u.searchParams.get("fields") ?? "");
    const body = u.pathname.endsWith("/me/permissions") ? { data: [{ permission: "ads_read", status: "granted" }, { permission: "public_profile", status: "granted" }] }
      : (u.searchParams.get("fields") ?? "").split(",").some((f) => f === "business" || f === "owner")
        ? { error: { message: "(#100) Requires business_management permission to access the field.", type: "OAuthException", code: 100 } }
        : { id: act, account_id: act.slice(4), name: "Threadflo Test Textiles Sandbox", currency: "INR", timezone_name: "Asia/Kolkata", account_status: 1, amount_spent: spent };
    const text = JSON.stringify(body);
    return { status: "error" in body ? 400 : 200, headers: { "content-type": "application/json" }, bytes: new TextEncoder().encode(text), text };
  }) as never;
  const ctx = (creds: Record<string, string>, spent = "0") => ({ connection: { id: "pending", tenantId: "t", externalAccountId: "pending", host: null },
    credentials: { access_token: "x", ad_account_id: act, business_id: "", ...creds }, http: http(spent) });
  // Without the waiver the sandbox cannot be validated: Meta refuses the business field to an ads_read token.
  await assert.rejects(metaAds.validate(ctx({})), /code 100/);
  const id = await metaAds.validate(ctx({ business_check_exception: `meta-sandbox:${act}` }));
  assert.equal(id.externalAccountId, act);
  assert.equal(id.metadata?.business_check, `waived:meta-sandbox:${act}`);
  assert.ok(!seen.at(-1)!.split(",").includes("business") && !seen.at(-1)!.split(",").includes("owner"));
  await assert.rejects(metaAds.validate(ctx({ business_check_exception: "meta-sandbox:act_1" })), /code 100/, "waiver for another account is ignored");
  await assert.rejects(metaAds.validate(ctx({ business_check_exception: `meta-sandbox:${act}` }, "125.50")), /no spend/);
  const page = await metaAds.fetchPage(ctx({ business_check_exception: `meta-sandbox:${act}` }) as never, { dataset: "ad_account", mode: "full", cursor: null, pageSize: 1 } as never);
  assert.equal(page.records[0].externalId, act);
  pass("P13 Meta sandbox waiver applies to the exact account only, omits business/owner fields and requires zero spend");
}

// ---------- D: owner-only approval store on disposable PostgreSQL 17 ----------
const cluster = await startCluster("research_provider_trial");
if (typeof cluster === "string") { console.log(`SKIP D01-D05 ${cluster}`); process.exit(passed === 12 ? 0 : 1); }
for (const key of ["CI", "VERCEL_ENV", "VERCEL_GIT_PULL_REQUEST_ID", "RESEARCH_SIMULATORS", "RESEARCH_FIXTURE_TESTING"]) delete process.env[key];
const ref = "synthetic-local-provider-trial";
Object.assign(process.env, { NODE_ENV: "development", RESEARCH_LIVE_MODE: "authorized", RESEARCH_LIVE_AUTHORIZATION_REF: ref,
  RESEARCH_LIVE_PROVIDERS: "shopify.research,razorpay.research,shiprocket,delhivery.staging,meta.ads" });
const pool = (login: string) => createResearchPool(`postgresql://${login}@127.0.0.1:${cluster.port}/research_provider_trial`);
const owner = pool("postgres"), worker = pool("ptrial_worker"), stale = pool("research_collector");
const one = async (sql: string, params: unknown[] = []) => (await owner.query(sql, params)).rows[0];
try {
  await migrate(owner);
  await owner.query("create role ptrial_worker login; grant research_worker to ptrial_worker;");
  const actor = randomUUID(), tenant = randomUUID();
  await owner.query("insert into research.store_meta values ('live_authorization',$1)", [ref]);
  await owner.query("insert into research.researchers(id,external_user_id,display_name) values ($1,$2,'Synthetic researcher')", [actor, randomUUID()]);
  await owner.query(`insert into research.tenants(id,label,operational_business_id,consent_reference,consent_recorded_at,consent_expires_at,retention_until)
    values ($1,'Threadflo Test Textiles',$2,'synthetic',now(),now()+interval '1 hour',current_date+1)`, [tenant, randomUUID()]);
  await owner.query(`insert into research.grants(researcher_id,tenant_id,scopes,granted_by,reason) values ($1,$2,'{manage,read,import}','synthetic-owner','local test')`, [actor, tenant]);
  const digest = "sha256:" + "2".repeat(64);
  const deploy = (await one(`insert into research.trial_deployments (environment_id,build_digest,worker_login,attestation_reference,attested_at,expires_at)
    values ('local-synthetic',$1,'ptrial_worker','disposable fixture certificate',now(),now()+interval '1 hour') returning id`, [digest])).id;

  const trials = {
    "shopify.research": { account: "gid://shopify/Shop/7001", origin: "https://threadflo-test-textiles.myshopify.com", auth: "https://threadflo-test-textiles.myshopify.com", datasets: "{orders,shop}", exception: null, granted: SHOPIFY_TRIAL_SCOPES, bad: ["read_orders", "read_customers"] },
    "razorpay.research": { account: "acc_TTTEST000001", origin: C.razorpayApi, auth: C.razorpayAuth, datasets: "{payments}", exception: null, granted: ["read_only"], bad: ["read_write"] },
    shiprocket: { account: "770001", origin: C.shiprocketApi, auth: null, datasets: "{orders}", exception: "SR-EXC-2026-11-001", granted: [], bad: ["orders.write"] },
    "delhivery.staging": { account: "TTT-DLV-STAGING", origin: C.delhiveryStaging, auth: null, datasets: "{known_awb_tracking}", exception: "DLV-EXC-2026-11-001", granted: [], bad: ["manifest"] },
    "meta.ads": { account: "act_100000000000001", origin: C.metaGraph, auth: null, datasets: "{campaigns,insights_account_daily}", exception: null, granted: ["ads_read", "public_profile"], bad: ["ads_read", "ads_management"] },
  } as const;
  const insert = (provider: string, t: { account: string; origin: string; auth: string | null; datasets: string; exception: string | null }, version: string) =>
    one(`insert into research.trial_provider_approvals (deployment_id,environment_id,build_digest,tenant_id,provider,approval_reference,adapter_version,
      external_account_id,provider_origin,identity_origin,datasets,expires_at,enroll_until,collection_start,collection_end,broad_credential_exception)
      values ($1,'local-synthetic',$2,$3,$4,$5,$6,$7,$8,$9,$10::text[],now()+interval '1 hour',now()+interval '10 minutes',$11,$12,$13) returning id`,
      [deploy, digest, tenant, provider, ref, version, t.account, t.origin, t.auth, t.datasets,
        provider === "delhivery.staging" ? null : "2026-11-20", provider === "delhivery.staging" ? null : "2026-11-21", t.exception]);

  // D01 shape constraints
  for (const [provider, t] of Object.entries(trials)) {
    const v = getAdapter(provider).manifest.adapterVersion;
    await assert.rejects(insert(provider, { ...t, account: "999-wrong-format-" + "x".repeat(90) }, v), /violates check constraint/, `${provider} account`);
    await assert.rejects(insert(provider, { ...t, origin: "https://evil.example.com" }, v), /violates check constraint/, `${provider} origin`);
    await assert.rejects(insert(provider, { ...t, exception: t.exception ? null : "UNNEEDED-EXC" }, v), /violates check constraint/, `${provider} exception`);
  }
  await assert.rejects(insert("delhivery", { ...trials["delhivery.staging"], origin: "https://track.delhivery.com" }, "0.2.0"), /violates check constraint/);
  await assert.rejects(insert("shopify.research", { ...trials["shopify.research"], auth: "https://other.myshopify.com" }, "0.2.0"), /violates check constraint/);
  pass("D01 approvals require the exact account format, fixed origin and credential exception per provider; production Delhivery refused");

  // D02 the worker sees its policy only from the attested login
  const ids: Record<string, string> = {};
  for (const [provider, t] of Object.entries(trials)) {
    const m = getAdapter(provider).manifest;
    await owner.query(`insert into research.live_provider_approvals (tenant_id,provider,approval_reference,adapter_version,expires_at) values ($1,$2,$3,$4,now()+interval '1 hour')`, [tenant, provider, ref, m.adapterVersion]);
    ids[provider] = (await insert(provider, t, m.adapterVersion)).id;
    await assert.rejects(assertLiveRecorded(stale, m, tenant), /authenticated deployment/);
    const policy = await assertLiveRecorded(worker, m, tenant);
    assert.equal(policy?.provider, provider);
    assert.equal(policy?.account_id, t.account);
    assert.equal(policy?.broad_exception, t.exception);
    assert.equal(policy?.enrollment_open, true);
    assert.equal(policy?.connection_id, null);
  }
  pass("D02 each provider's worker policy names provider, account, exception and open enrollment for the attested login only");

  // D03 binding requires the provider's verified, narrow enrollment
  for (const [provider, t] of Object.entries(trials)) {
    const m = getAdapter(provider).manifest;
    const make = async (granted: readonly string[], account: string = t.account) => (await one(`insert into research.connections(id,tenant_id,provider,adapter_version,contract_version,
      external_account_id,display_name,auth_method,created_by,granted_permissions) values ($1,$2,$3,$4,'1',$5,'synthetic','oauth',$6,$7) returning id`,
      [randomUUID(), tenant, provider, m.adapterVersion, account, actor, granted])).id;
    const bind = (connection: string) => owner.query("update research.trial_provider_approvals set research_connection_id=$1 where id=$2", [connection, ids[provider]]);
    const broad = await make(t.bad);
    await assert.rejects(bind(broad), /identity enrollment was not confirmed/, `${provider} broad grant`);
    await owner.query("delete from research.connections where id=$1", [broad]);
    const other = await make(t.granted, provider === "shopify.research" ? "gid://shopify/Shop/7002" : t.account + "9");
    await assert.rejects(bind(other), /identity enrollment was not confirmed/, `${provider} other account`);
    const good = await make(t.granted);
    await bind(good);
    await assert.rejects(owner.query("update research.trial_provider_approvals set datasets='{orders,refunds}' where id=$1", [ids[provider]]), /replace the revoked/);
    await assert.rejects(bind(other), /replace the revoked/, "rebinding refused");
    assert.equal((await assertLiveRecorded(worker, m, tenant))?.connection_id, good);
  }
  pass("D03 binding accepts only the approved account with the provider's narrow grant; scope edits and rebinding refused");

  // D04 worker-created live intent is refused without a broker-verified researcher
  for (const provider of Object.keys(trials)) {
    const c = (await one("select research_connection_id as id from research.trial_provider_approvals where id=$1", [ids[provider]])).id;
    const ds = (await one("insert into research.datasets(tenant_id,connection_id,dataset_key,descriptor) values ($1,$2,'probe','{}') returning id", [tenant, c])).id;
    await assert.rejects(withActor(worker, actor, tx => tx.query("insert into research.import_runs(tenant_id,connection_id,dataset_id,mode,requested_by) values ($1,$2,$3,'full',$4)", [tenant, c, ds, actor]), "research_worker"), /verified researcher/, provider);
  }
  pass("D04 collector sessions cannot create live intent for any of the five providers");

  // D06 the Meta sandbox business waiver is owner-only, names the exact account, and is immutable
  // Replace the bound meta approval (revocation is the only way to change scope); D05 then revokes the replacement.
  await owner.query("update research.trial_provider_approvals set revoked_at=now() where id=$1", [ids["meta.ads"]]);
  const metaV = getAdapter("meta.ads").manifest.adapterVersion;
  const waived = (provider: string, account: string, origin: string, exception: string | null) => one(`insert into research.trial_provider_approvals (deployment_id,environment_id,build_digest,tenant_id,provider,approval_reference,adapter_version,
      external_account_id,provider_origin,datasets,expires_at,enroll_until,collection_start,collection_end,business_check_exception)
      values ($1,'local-synthetic',$2,$3,$4,$5,$6,$7,$8,'{ad_account,campaigns}',now()+interval '1 hour',now()+interval '10 minutes','2026-11-29','2026-11-29',$9) returning id`,
      [deploy, digest, tenant, provider, ref, provider === "meta.ads" ? metaV : getAdapter(provider).manifest.adapterVersion, account, origin, exception]);
  await assert.rejects(waived("meta.ads", "act_1549531426935220", C.metaGraph, "meta-sandbox:act_1"), /violates check constraint/, "waiver must name the approved account");
  await assert.rejects(waived("shopify.research", "gid://shopify/Shop/7001", "https://threadflo-test-textiles.myshopify.com", "meta-sandbox:act_1549531426935220"), /violates check constraint/, "meta only");
  const w = (await waived("meta.ads", "act_1549531426935220", C.metaGraph, "meta-sandbox:act_1549531426935220")).id;
  assert.equal((await assertLiveRecorded(worker, getAdapter("meta.ads").manifest, tenant))?.business_exception, "meta-sandbox:act_1549531426935220");
  await assert.rejects(owner.query("update research.trial_provider_approvals set business_check_exception=null where id=$1", [w]), /replace the revoked/);
  ids["meta.ads"] = w;
  pass("D06 the Meta sandbox business waiver is meta-only, names the exact approved account, reaches the worker policy and cannot be edited");

  // D05 revocation and expiry close the policy
  await owner.query("update research.trial_provider_approvals set revoked_at=now() where id=$1", [ids["meta.ads"]]);
  await assert.rejects(assertLiveRecorded(worker, getAdapter("meta.ads").manifest, tenant), /account-specific approval/);
  await assert.rejects(owner.query("update research.trial_provider_approvals set revoked_at=null where id=$1", [ids["meta.ads"]]), /replace the revoked/);
  await owner.query("delete from research.store_meta where key='live_authorization'");
  await assert.rejects(assertLiveRecorded(worker, getAdapter("shopify.research").manifest, tenant), /not recorded/);
  await owner.query("insert into research.store_meta values ('live_authorization',$1)", [ref]);
  assert.ok(await assertLiveRecorded(worker, getAdapter("razorpay.research").manifest, tenant));
  await owner.query("update research.trial_deployments set revoked_at=now() where id=$1", [deploy]);
  await assert.rejects(assertLiveRecorded(worker, getAdapter("razorpay.research").manifest, tenant), /account-specific approval/);
  pass("D05 revocation, global withdrawal and deployment revocation each refuse the worker policy; revocation is irreversible");
} finally {
  await Promise.allSettled([owner, worker, stale].map(db => db.end()));
  await cluster.stop();
}
console.log(`${passed}/19 provider trial authority checks passed`);
if (passed !== 19) process.exit(1);

import assert from "node:assert/strict";
import { join } from "node:path";
import { shiprocket, syntheticShiprocket, authenticateShiprocket, authenticateSyntheticShiprocket, SHIPROCKET_HOST, SHIPROCKET_FIXTURE_HOST } from "../../lib/research/adapters/shiprocket";
import { runAdapterContract } from "../../lib/research/contract-kit";
import { AuthorizationRequired, InvalidProviderResponse, MutationBlocked, RateLimited, ResearchError, type AdapterContext, type HttpRequest } from "../../lib/research/contract";
import { createGuardedHttp, textBytes, type Transport } from "../../lib/research/http";
import { canonicalJson, parseLossless, RawNumber } from "../../lib/research/json";
import { maskPayload } from "../../lib/research/sensitive";
import { shiprocketFixtureCredentials, shiprocketFixtureTransport } from "./shiprocket-fixtures";

const ctx = (account: "A" | "B" = "A", transport = shiprocketFixtureTransport()): AdapterContext => ({ connection: { id: `fixture-${account}`, tenantId: `merchant-${account}`, externalAccountId: `SYN-SR-${account}`, host: null }, credentials: shiprocketFixtureCredentials(account), http: createGuardedHttp(shiprocket.manifest, transport) });
const page = (dataset: string, cursor: number | null = null, pageSize = 2) => ({ dataset, mode: "full" as const, cursor, pageSize, positionKey: `synthetic:${dataset}:${cursor}` });
const tests: Array<{ id: string; title: string; run: () => Promise<void> }> = [];
const test = (id: string, title: string, run: () => Promise<void>) => tests.push({ id, title, run });

test("SR01", "runAdapterContract validates every dataset and declared capability", async () => {
  const report = await runAdapterContract(shiprocket, { credentials: shiprocketFixtureCredentials(), transport: shiprocketFixtureTransport(), sourceFile: join(process.cwd(), "lib/research/adapters/shiprocket.ts") });
  assert.deepEqual(report.failures, []);
  assert.equal(report.checks.filter((x) => x.includes("full collection")).length, 10);
});
test("SR02", "separate merchants and provider-observed company identity", async () => {
  assert.equal((await shiprocket.validate(ctx("A"))).externalAccountId, "SYN-SR-A");
  assert.equal((await shiprocket.validate(ctx("B"))).externalAccountId, "SYN-SR-B");
  await assert.rejects(shiprocket.validate(ctx("A", shiprocketFixtureTransport({ foreignCompany: true }))), AuthorizationRequired);
  await assert.rejects(shiprocket.validate(ctx("A", shiprocketFixtureTransport({ emptyAccount: true }))), (e: unknown) => e instanceof ResearchError && e.code === "identity_unverified");
  const mismatched = ctx("A"); mismatched.connection.externalAccountId = "SYN-SR-B";
  await assert.rejects(shiprocket.fetchPage(mismatched, page("orders")), AuthorizationRequired);
  const wrongHost = ctx("A"); wrongHost.connection.host = "evil.example";
  await assert.rejects(shiprocket.validate(wrongHost), AuthorizationRequired);
  const tokenMismatch = ctx("A"); tokenMismatch.credentials = { ...tokenMismatch.credentials, access_token: "fixture-shiprocket-B" };
  await assert.rejects(shiprocket.validate(tokenMismatch), AuthorizationRequired);
});
test("SR03", "book, cancel, NDR, recharge, documents and host/query escape refused before transport", async () => {
  const requests: HttpRequest[] = [];
  const http = ctx("A", shiprocketFixtureTransport({ requests })).http;
  const base = `https://${SHIPROCKET_HOST}/v1/external`;
  const forbidden: HttpRequest[] = [
    { method: "POST", url: `${base}/orders/create/adhoc`, body: "{}" },
    { method: "POST", url: `${base}/orders/cancel`, body: "{}" },
    { method: "POST", url: `${base}/ndr/SYN-AWB-001/action`, body: '{"action":"reattempt"}' },
    { method: "POST", url: `${base}/account/recharge`, body: "{}" },
    { method: "POST", url: `${base}/courier/generate/label`, body: "{}" },
    { method: "POST", url: `${base}/orders/print/invoice`, body: "{}" },
    { method: "POST", url: `${base}/auth/login`, body: "{}" },
    { url: `${base}/orders?export=1` },
    { url: `${base}/orders?token=secret` },
    { url: `https://${SHIPROCKET_FIXTURE_HOST}/v1/external/orders` },
    { url: `${base}/shipments/2001?cancel=true` },
  ];
  for (const req of forbidden) await assert.rejects(http(req), MutationBlocked);
  assert.equal(requests.length, 0);
});
test("SR04", "transient login and explicit renewal retain token only", async () => {
  const c = ctx();
  c.credentials.access_token = "fixture-shiprocket-A-expired";
  await assert.rejects(shiprocket.validate(c), AuthorizationRequired);
  assert.equal(shiprocket.refreshCredentials, undefined);
  const exchanged = await authenticateShiprocket(c, { email: "fixture-a@shiprocket.test", password: "fixture-password", companyId: "SYN-SR-A", writeAccessExceptionReference: "SYNTHETIC-ACCESS-APPROVAL" });
  assert.deepEqual(Object.keys(exchanged.credentials).sort(), ["access_token", "company_id", "write_access_exception_reference"]);
  c.credentials = exchanged.credentials;
  assert.equal((await shiprocket.validate(c)).externalAccountId, "SYN-SR-A");
  await assert.rejects(authenticateShiprocket(c, { email: "merchant@example.com", password: "real", companyId: "SYN-SR-A", writeAccessExceptionReference: "SYNTHETIC-ACCESS-APPROVAL" }), AuthorizationRequired);
  await assert.rejects(shiprocket.validate({ ...c, credentials: { ...c.credentials, password: "fixture-password" } }), AuthorizationRequired);
});
test("SR05", "bounded pagination preserves unsafe IDs and monetary source digits", async () => {
  const c = ctx();
  const a = await shiprocket.fetchPage(c, page("shipments"));
  const b = await shiprocket.fetchPage(c, page("shipments", a.nextCursor as number));
  const d = await shiprocket.fetchPage(c, page("shipments", b.nextCursor as number));
  assert.equal(a.records[0].externalId, "9007199254740993");
  assert.equal(a.records.length + b.records.length + d.records.length, 6);
  assert.equal(d.nextCursor, null);
  assert.equal(a.expectedTotal, 6);
  const order = (await shiprocket.fetchPage(c, page("orders"))).records[0].payload as any;
  assert(order.products[0].selling_price instanceof RawNumber);
  assert(canonicalJson(order).includes('"selling_price":1500.00'));
  assert.equal(d.records[1].state, "cancelled");
  await assert.rejects(shiprocket.fetchPage(c, page("shipments", -1)), InvalidProviderResponse);
  await assert.rejects(shiprocket.fetchPage(c, { ...page("shipments"), mode: "incremental" }), InvalidProviderResponse);
  await assert.rejects(shiprocket.fetchPage(ctx("A", shiprocketFixtureTransport({ badPagination: true })), page("shipments")), InvalidProviderResponse);
});
test("SR06", "429 maps Retry-After and permits retry at unchanged page", async () => {
  const c = ctx("A", shiprocketFixtureTransport({ fail: { path: "/v1/external/orders", status: 429, times: 1, retryAfter: "2" } }));
  await assert.rejects(shiprocket.fetchPage(c, page("orders")), (e: unknown) => e instanceof RateLimited && e.retryAfterMs === 2000);
  assert.equal((await shiprocket.fetchPage(c, page("orders"))).records.length, 2);
});
test("SR07", "tracking preserves duplicate and out-of-order scans and unavailable response", async () => {
  const p = await shiprocket.fetchPage(ctx(), page("tracking"));
  const tracking = (p.records[0].payload as any).tracking_data;
  assert.equal(tracking.shipment_track_activities.length, 4);
  assert.deepEqual(tracking.shipment_track_activities[1], tracking.shipment_track_activities[3]);
  assert(tracking.shipment_track_activities[0].date > tracking.shipment_track_activities[2].date);
  assert.equal((p.records[1].payload as any).tracking_data.track_status, 0);
  assert.equal((p.records[1].payload as any).tracking_data.shipment_track_activities, undefined);
  assert.equal(p.records[0].sourceUpdatedAt, undefined);
});
test("SR08", "split parcels, customer return, RTO and replacement remain distinct evidence", async () => {
  const shipments = (await shiprocket.fetchPage(ctx(), page("shipments", null, 10))).records.map((r) => r.payload as any);
  assert.equal(shipments.filter((s) => s.order_id === "1001").length, 2);
  assert.equal(shipments.find((s) => s.id === "2003").is_rto, true);
  assert.equal(shipments.find((s) => s.id === "2004").is_return, true);
  assert.equal(shipments.find((s) => s.id === "2004").forward_shipment_id, "9007199254740993");
  assert.equal(shipments.find((s) => s.id === "2005").replacement_for_shipment_id, "9007199254740993");
  assert.equal(shipments.some((s) => "saleable" in s || "stock_movement" in s), false);
});
test("SR09", "statement is singleton balance, discrepancy keeps applied/charged freight separate", async () => {
  const statements = await shiprocket.fetchPage(ctx(), page("statements"));
  assert.equal(statements.records.length, 1);
  assert.equal((statements.records[0].payload as any).balance_amount, "853.00");
  assert.equal(statements.nextCursor, null);
  const discrepancy = (await shiprocket.fetchPage(ctx(), page("weight_discrepancies"))).records[0].payload as any;
  assert.equal(discrepancy.fwd_applied_amount, "70.00"); assert.equal(discrepancy.fwd_charged_amount, "80.00");
  await assert.rejects(shiprocket.fetchPage(ctx(), { ...page("statements"), mode: "range", since: "2026-11-01", until: "2026-11-27" }), InvalidProviderResponse);
});
test("SR10", "PII and channel/payment secrets masked with shared policy", async () => {
  const shipment = (await shiprocket.fetchPage(ctx(), page("shipments"))).records[0];
  const masked = maskPayload(shipment.payload, shiprocket.manifest.sensitivePaths) as any;
  assert.match(masked.customer_email, /masked/); assert.match(masked.customer_address, /masked/); assert.match(masked.qr_code, /masked/);
  assert.equal(masked.customer_state, "Delhi");
  const channel = (await shiprocket.fetchPage(ctx(), page("channels"))).records[0];
  assert(!canonicalJson(maskPayload(channel.payload, shiprocket.manifest.sensitivePaths)).includes("SYNTHETIC-NOT-A-TOKEN"));
});
test("SR11", "history limits and malformed dataset/ID inputs fail safely", async () => {
  const c = ctx();
  await assert.rejects(shiprocket.fetchPage(c, { ...page("shipments"), mode: "range", since: "2026-01-01", until: "2026-11-01" }), InvalidProviderResponse);
  await assert.rejects(shiprocket.fetchPage(c, page("returns", 101)), InvalidProviderResponse);
  await assert.rejects(shiprocket.fetchPage(c, page("__proto__")), InvalidProviderResponse);
  await assert.rejects(shiprocket.fetchRecord!(c, "shipments", "../cancel"), InvalidProviderResponse);
  assert.equal(await shiprocket.fetchRecord!(c, "shipments", "999999"), null);
  assert.equal(shiprocket.manifest.capabilities.documents, false);
});
test("SR12", "documented page cap reports truncation instead of completeness", async () => {
  const base = shiprocketFixtureTransport();
  const cap: Transport = async (req, limits) => {
    if (req.url.includes("/billing/discrepancy")) return { status: 200, headers: {}, bytes: textBytes('{"data":[],"meta":{"pagination":{"total":10001,"current_page":100,"total_pages":101}}}') };
    return base(req, limits);
  };
  const p = await shiprocket.fetchPage(ctx("A", cap), page("weight_discrepancies", 100));
  assert.equal(p.nextCursor, null); assert.equal(p.hasMore, true); assert.equal(p.truncated, true);
});
test("SR13", "exposed tracking shipment and AWB identities must match the requested parcel", async () => {
  for (const mutation of [{ shipment_id: "2002" }, { awb_code: "SYN-AWB-FOREIGN" }]) {
    const base = shiprocketFixtureTransport();
    const mismatch: Transport = async (req, limits) => {
      const result = await base(req, limits);
      if (new URL(req.url).pathname === "/v1/external/courier/track/shipment/9007199254740993") {
        const body = parseLossless(new TextDecoder().decode(result.bytes)) as any;
        Object.assign(body.tracking_data.shipment_track[0], mutation);
        return { ...result, bytes: textBytes(canonicalJson(body)) };
      }
      return result;
    };
    const c = ctx("A", mismatch);
    await assert.rejects(shiprocket.fetchPage(c, page("tracking")), InvalidProviderResponse);
    await assert.rejects(shiprocket.fetchRecord!(c, "tracking", "9007199254740993"), InvalidProviderResponse);
  }
  assert.equal(shiprocket.manifest.datasets.find((d) => d.key === "tracking")!.listCompleteness, "partial");
});
test("SR14", "detail identity mismatch is rejected in validation and all detail reads", async () => {
  const base = shiprocketFixtureTransport();
  const mismatch: Transport = async (req, limits) => {
    const result = await base(req, limits);
    if (/\/shipments\/9007199254740993$|\/orders\/show\/1001$/.test(new URL(req.url).pathname)) {
      const body = parseLossless(new TextDecoder().decode(result.bytes)) as any;
      body.data.id = "2002";
      return { ...result, bytes: textBytes(canonicalJson(body)) };
    }
    return result;
  };
  const c = ctx("A", mismatch);
  await assert.rejects(shiprocket.validate(c), InvalidProviderResponse);
  for (const dataset of ["shipments", "tracking", "orders"]) {
    await assert.rejects(shiprocket.fetchRecord!(c, dataset, dataset === "orders" ? "1001" : "9007199254740993"), InvalidProviderResponse);
  }
});
test("SR15", "genuine opaque bearer credentials and native numeric company identity use documented host", async () => {
  const observed: HttpRequest[] = [];
  const base = shiprocketFixtureTransport();
  const providerFixture: Transport = async (req, limits) => {
    observed.push({ ...req });
    assert.equal(new URL(req.url).hostname, "apiv2.shiprocket.in");
    const adapted = { ...req, headers: { ...req.headers, authorization: req.headers?.authorization === "Bearer opaque-authorized-token" ? "Bearer fixture-shiprocket-A" : req.headers?.authorization ?? "" } };
    const result = await base(adapted, limits);
    const text = new TextDecoder().decode(result.bytes).replaceAll('"SYN-SR-A"', '67216');
    return { ...result, bytes: textBytes(text) };
  };
  const c = ctx("A", providerFixture);
  c.connection.externalAccountId = "67216";
  c.credentials = { access_token: "opaque-authorized-token", company_id: "67216", write_access_exception_reference: "APPROVED-CREDENTIAL-EXCEPTION-EXAMPLE" };
  assert.equal(shiprocket.manifest.synthetic, false);
  assert.equal((await shiprocket.validate(c)).externalAccountId, "67216");
  assert.equal((await shiprocket.fetchPage(c, page("orders"))).records[0].provenance!.evidence_class, "provider_response");
  assert(observed.every((r) => r.headers?.authorization === "Bearer opaque-authorized-token"));
  const requests: HttpRequest[] = [];
  const missing = ctx("A", shiprocketFixtureTransport({ requests }));
  delete missing.credentials.write_access_exception_reference;
  await assert.rejects(shiprocket.validate(missing), AuthorizationRequired);
  assert.equal(requests.length, 0);
});
test("SR16", "separate synthetic adapter contract and transient login stay on fixture host", async () => {
  const requests: HttpRequest[] = [];
  const transport = shiprocketFixtureTransport({ requests });
  const report = await runAdapterContract(syntheticShiprocket, { credentials: shiprocketFixtureCredentials(), transport, sourceFile: join(process.cwd(), "lib/research/adapters/shiprocket.ts") });
  assert.deepEqual(report.failures, []);
  const http = createGuardedHttp(syntheticShiprocket.manifest, transport);
  const login = await authenticateSyntheticShiprocket({ http }, { email: "fixture-a@shiprocket.test", password: "fixture-password", companyId: "SYN-SR-A", writeAccessExceptionReference: "SYNTHETIC-ACCESS-APPROVAL" });
  assert.equal(login.credentials.access_token, "fixture-shiprocket-A");
  assert(!("email" in login.credentials)); assert(!("password" in login.credentials));
  assert(requests.every((r) => new URL(r.url).hostname === SHIPROCKET_FIXTURE_HOST));
  await assert.rejects(http({ url: `https://${SHIPROCKET_HOST}/v1/external/orders` }), MutationBlocked);
});
test("SR17", "documented logout is auth only and preserves endpoint restrictions", async () => {
  const requests: HttpRequest[] = [];
  const c = ctx("A", shiprocketFixtureTransport({ requests }));
  await shiprocket.revoke!(c);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].purpose, "auth"); assert.equal(requests[0].method, "POST");
  assert.equal(new URL(requests[0].url).pathname, "/v1/external/auth/logout");
  await assert.rejects(c.http({ method: "POST", url: `https://${SHIPROCKET_HOST}/v1/external/auth/logout` }), MutationBlocked);
  assert.equal(shiprocket.refreshCredentials, undefined);
});
test("SR18", "dataset unavailable, access denied and expired authorization remain distinct", async () => {
  for (const [status, code] of [[403, "provider_access_denied"], [404, "provider_dataset_unavailable"], [410, "provider_dataset_unavailable"]] as const) {
    const c = ctx("A", shiprocketFixtureTransport({ fail: { path: "/v1/external/ndr/all", status, times: 1 } }));
    await assert.rejects(shiprocket.fetchPage(c, page("ndr")), (e: unknown) => e instanceof ResearchError && !(e instanceof AuthorizationRequired) && e.code === code);
  }
  const unauthorized: Transport = async () => ({ status: 403, headers: {}, bytes: textBytes('{"message":"Token is invalid"}') });
  await assert.rejects(shiprocket.fetchPage(ctx("A", unauthorized), page("ndr")), AuthorizationRequired);
});
test("SR19", "full accessible scans never claim complete genuine merchant history", async () => {
  for (const dataset of ["orders", "shipments", "tracking", "returns", "ndr", "weight_discrepancies"]) {
    const p = await shiprocket.fetchPage(ctx(), page(dataset, null, 25));
    assert.equal(p.truncated, true);
    assert.equal(p.records[0].provenance!.history_coverage, dataset === "weight_discrepancies" ? "provider_default_recent_window" : "accessible_listing_only_not_complete_history");
  }
  const range = await shiprocket.fetchPage(ctx(), { ...page("weight_discrepancies"), mode: "range", since: "2026-11-01", until: "2026-11-27" });
  assert.equal(range.truncated, false);
  assert.equal(range.records[0].provenance!.history_coverage, "explicit_provider_date_window");
  await assert.rejects(shiprocket.fetchPage(ctx(), { ...page("shipments"), mode: "range", since: "2026-02-31", until: "2026-03-03" }), InvalidProviderResponse);
  const gap: Transport = async () => ({ status: 200, headers: {}, bytes: textBytes('{"data":[],"meta":{"pagination":{"total":10,"current_page":1,"total_pages":2}}}') });
  await assert.rejects(shiprocket.fetchPage(ctx("A", gap), page("orders")), (e: unknown) => e instanceof ResearchError && e.code === "provider_pagination_gap");
});
test("SR20", "multiple store channels are locally sliced without inventing remote pagination", async () => {
  const requests: HttpRequest[] = [];
  const c = ctx("A", shiprocketFixtureTransport({ requests }));
  const first = await shiprocket.fetchPage(c, page("channels", null, 1));
  const second = await shiprocket.fetchPage(c, { ...page("channels", null, 1), cursor: first.nextCursor });
  assert.equal(first.records[0].externalId, "501"); assert.equal(second.records[0].externalId, "502"); assert.equal(second.nextCursor, null);
  assert(requests.every((r) => new URL(r.url).search === ""));
  assert.equal(first.records[0].provenance!.company_id, second.records[0].provenance!.company_id);
});
test("SR21", "transient login verifies native company identity rather than API-user id", async () => {
  const input = { email: "fixture-a@shiprocket.test", password: "fixture-password", companyId: "SYN-SR-A", writeAccessExceptionReference: "SYNTHETIC-ACCESS-APPROVAL" };
  for (const replacement of ["SYN-SR-B", undefined]) {
    const base = shiprocketFixtureTransport();
    const mutate: Transport = async (req, limits) => {
      const result = await base(req, limits);
      if (new URL(req.url).pathname === "/v1/external/auth/login") {
        const body = parseLossless(new TextDecoder().decode(result.bytes)) as any;
        body.id = "SYN-SR-A"; // A coincidentally matching user id must never establish company scope.
        if (replacement === undefined) delete body.company_id; else body.company_id = replacement;
        return { ...result, bytes: textBytes(canonicalJson(body)) };
      }
      return result;
    };
    await assert.rejects(authenticateShiprocket(ctx("A", mutate), input), (e: unknown) => e instanceof AuthorizationRequired || e instanceof InvalidProviderResponse);
  }
});

export async function runShiprocketTests() {
  const results: { id: string; title: string; status: string }[] = [];
  for (const t of tests) { await t.run(); console.log(`PASS ${t.id} ${t.title}`); results.push({ id: t.id, title: t.title, status: "synthetic_verified" }); }
  return results;
}
if (process.argv[1]?.endsWith("shiprocket-tests.ts")) runShiprocketTests().catch((error) => { console.error(error); process.exitCode = 1; });

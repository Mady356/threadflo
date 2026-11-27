import assert from "node:assert/strict";
import { resolve } from "node:path";
import { AuthorizationRequired, InvalidProviderResponse, MutationBlocked, RateLimited, TransientProviderError, type AdapterContext, type PageRequest } from "../../lib/research/contract";
import { delhivery, createDelhiveryAdapter, DELHIVERY_HOST, DELHIVERY_OFFICIAL_HOST, DELHIVERY_TRACK_PATH } from "../../lib/research/adapters/delhivery";
import { runAdapterContract } from "../../lib/research/contract-kit";
import { createGuardedHttp } from "../../lib/research/http";
import { canonicalJson, parseLossless, type JsonValue } from "../../lib/research/json";
import { maskPayload } from "../../lib/research/sensitive";
import { DelhiveryFixture, delhiveryCredentialsA, delhiveryCredentialsB } from "./delhivery-fixtures";

export async function runDelhiveryTests() {
  const fixture = new DelhiveryFixture();
  const http = createGuardedHttp(delhivery.manifest, fixture.transport);
  const context = (b = false): AdapterContext => ({ connection: { id: b ? "connection-b" : "connection-a", tenantId: b ? "tenant-b" : "tenant-a", externalAccountId: b ? "SYN-DELHIVERY-B" : "SYN-DELHIVERY-A", host: null }, credentials: { ...(b ? delhiveryCredentialsB : delhiveryCredentialsA) }, http });
  const req: PageRequest = { dataset: "known_awb_tracking", mode: "full", cursor: null, pageSize: 2, positionKey: "delhivery-test:1" };
  const checks: string[] = [];
  async function test(label: string, work: () => Promise<void> | void) { await work(); checks.push(label); }
  await test("runAdapterContract", async () => {
    const report = await runAdapterContract(delhivery, { transport: fixture.transport, credentials: delhiveryCredentialsA, sourceFile: resolve("lib/research/adapters/delhivery.ts") });
    assert.deepEqual(report.failures, []);
  });
  await test("multiple accounts keep identical AWBs distinct by connection/client", async () => {
    assert.equal((await delhivery.validate(context())).externalAccountId, "SYN-DELHIVERY-A");
    assert.equal((await delhivery.validate(context(true))).externalAccountId, "SYN-DELHIVERY-B");
    const a = await delhivery.fetchRecord!(context(), req.dataset, "1234567890123");
    const b = await delhivery.fetchRecord!(context(true), req.dataset, "1234567890123");
    assert.equal(a!.externalId, b!.externalId);
    assert.notEqual(canonicalJson(a!.payload), canonicalJson(b!.payload));
    await assert.rejects(delhivery.fetchPage({ ...context(), credentials: delhiveryCredentialsB }, req), AuthorizationRequired);
    await assert.rejects(delhivery.health!({ ...context(), credentials: delhiveryCredentialsB }), AuthorizationRequired);
  });
  await test("pagination resumes supplied cohort without claiming provider historical total", async () => {
    const first = await delhivery.fetchPage(context(), req);
    assert.equal(first.records.length, 2); assert.equal(first.expectedTotal, undefined);
    assert.deepEqual(first.nextCursor, { client: "SYN-DELHIVERY-A", cohort: delhiveryCredentialsA.known_awbs, offset: 2 });
    const final = await delhivery.fetchPage(context(), { ...req, cursor: first.nextCursor });
    assert.equal(final.records.length, 1); assert.equal(final.nextCursor, null);
    await assert.rejects(delhivery.fetchPage(context(true), { ...req, cursor: first.nextCursor }), AuthorizationRequired);
    const replay = await delhivery.fetchPage(context(), { ...req, cursor: first.nextCursor });
    assert.equal(canonicalJson(final.records), canonicalJson(replay.records));
  });
  await test("cohort changes and reordering cannot resume an earlier checkpoint", async () => {
    const first = await delhivery.fetchPage(context(), { ...req, pageSize: 1 });
    const before = fixture.calls.length;
    for (const changedAwbs of [
      "1234567890124,1234567890123,1234567890125",
      "1234567890123,1234567890124",
      "1234567890123,1234567890124,1234567890125,1234567890126",
      "1234567890123,1234567890124,1234567890126",
    ]) {
      const changed = { ...context(), credentials: { ...delhiveryCredentialsA, known_awbs: changedAwbs } };
      await assert.rejects(delhivery.fetchPage(changed, { ...req, cursor: first.nextCursor }), /cohort changed or reordered/);
    }
    await assert.rejects(delhivery.fetchPage(context(), { ...req, cursor: { client: "SYN-DELHIVERY-A", offset: 1 } }), InvalidProviderResponse);
    assert.equal(fixture.calls.length, before, "inconsistent cursors fail before transport");
    const resumed = await delhivery.fetchPage(context(), { ...req, cursor: first.nextCursor, pageSize: 1 });
    assert.equal(resumed.records[0].externalId, "1234567890124");
  });
  await test("factory expected client cannot override conflicting credential client", async () => {
    const configured = createDelhiveryAdapter({ expectedClient: "SYN-DELHIVERY-A" });
    const before = fixture.calls.length;
    const mismatch = { ...context(), credentials: { ...delhiveryCredentialsA, client_name: "SYN-DELHIVERY-B" } };
    await assert.rejects(configured.validate(mismatch), AuthorizationRequired);
    await assert.rejects(configured.fetchPage(mismatch, req), AuthorizationRequired);
    assert.equal(fixture.calls.length, before);
    assert.equal((await configured.validate(context())).externalAccountId, "SYN-DELHIVERY-A");
    const mutable = ["1234567890123", "1234567890124"];
    const stable = createDelhiveryAdapter({ expectedClient: "SYN-DELHIVERY-A", knownAwbs: mutable });
    const first = await stable.fetchPage(context(), { ...req, pageSize: 1 });
    mutable.reverse();
    const second = await stable.fetchPage(context(), { ...req, pageSize: 1, cursor: first.nextCursor });
    assert.equal(second.records[0].externalId, "1234567890124", "factory configuration is copied before external mutation");
  });
  await test("tracking preserves native duplicate and out-of-order events", async () => {
    const row = await delhivery.fetchRecord!(context(), req.dataset, "1234567890123");
    const payload = row!.payload as any;
    const scans = payload.Shipment.Scans;
    assert.equal(scans.length, 5); assert.deepEqual(scans[1], scans[2]);
    assert.ok(scans[3].ScanDetail.ScanDateTime < scans[1].ScanDetail.ScanDateTime);
    assert.equal(row!.sourceUpdatedAt, undefined, "unverified native local timestamp is not invented as UTC");
    assert.equal(row!.completeness, "partial");
  });
  await test("split parcels, RTO and post-delivery reverse relationships stay separate", async () => {
    const all = await delhivery.fetchPage(context(), { ...req, pageSize: 50 });
    const [forward, rto, reverse] = all.records.map((r) => (r.payload as any).Shipment);
    assert.equal(forward.ReferenceNo, rto.ReferenceNo); assert.notEqual(forward.AWB, rto.AWB);
    assert.equal(rto.Status.StatusType, "RT"); assert.equal(rto.ReturnedDate, "2026-11-24T14:00:00+05:30");
    assert.equal(reverse.OriginalForwardAWB, forward.AWB); assert.equal(reverse.OrderType, "Pickup");
    assert.ok(all.records.every((r) => !("saleable" in (r.payload as any).Shipment)));
  });
  await test("enumeration, incremental and unknown AWB lookups are refused", async () => {
    await assert.rejects(delhivery.fetchPage(context(), { ...req, dataset: "historical_shipments" }), InvalidProviderResponse);
    await assert.rejects(delhivery.fetchPage(context(), { ...req, mode: "incremental", since: "2026-01-01" }), InvalidProviderResponse);
    await assert.rejects(delhivery.fetchPage(context(), { ...req, mode: "range" }), InvalidProviderResponse);
    await assert.rejects(delhivery.fetchRecord!(context(), req.dataset, "9999999999999"), InvalidProviderResponse);
    assert.equal(delhivery.manifest.datasets[0].history.available, false);
  });
  await test("exact endpoint/method/query and official-host restrictions block operational actions", async () => {
    const before = fixture.calls.length;
    for (const request of [
      { url: `https://${DELHIVERY_HOST}/api/cmu/create.json`, method: "POST" as const, body: "{}" },
      { url: `https://${DELHIVERY_HOST}/api/p/edit`, method: "POST" as const, body: "{}" },
      { url: `https://${DELHIVERY_HOST}/api/p/update`, method: "POST" as const, body: "{}" },
      { url: `https://${DELHIVERY_HOST}/fm/request/new`, method: "POST" as const, body: "{}" },
      { url: `https://${DELHIVERY_HOST}/api/p/update`, method: "GET" as const },
      { url: `https://${DELHIVERY_HOST}/wallet/recharge`, method: "GET" as const },
      { url: `https://${DELHIVERY_HOST}${DELHIVERY_TRACK_PATH}?waybill=1234567890123&action=RTO` },
      { url: `https://${DELHIVERY_HOST}${DELHIVERY_TRACK_PATH}?waybill=1234567890123&ref_ids=OTHER` },
      { url: `https://${DELHIVERY_OFFICIAL_HOST}${DELHIVERY_TRACK_PATH}?waybill=1234567890123` },
      { url: `https://delhivery.synthetic.test.attacker.test${DELHIVERY_TRACK_PATH}?waybill=1234567890123` },
    ]) await assert.rejects(http(request), MutationBlocked);
    assert.equal(fixture.calls.length, before, "blocked actions never reach transport");
  });
  await test("real tokens, token renewal and missing/mismatched client evidence fail closed", async () => {
    const before = fixture.calls.length;
    await assert.rejects(delhivery.validate({ ...context(), credentials: { ...delhiveryCredentialsA, api_token: "merchant-token-rejected" } }), AuthorizationRequired);
    assert.equal(fixture.calls.length, before);
    fixture.nextStatus = 401; await assert.rejects(delhivery.validate(context()), AuthorizationRequired);
    assert.equal(delhivery.refreshCredentials, undefined, "static B2C token has no invented renewal flow");
    const original = fixture.rows["SYN-DELHIVERY-A"][0];
    fixture.rows["SYN-DELHIVERY-A"][0] = { Shipment: { ...(original as any).Shipment, Client: "OTHER-CLIENT" } };
    await assert.rejects(delhivery.validate(context()), AuthorizationRequired);
    fixture.rows["SYN-DELHIVERY-A"][0] = { Shipment: { ...(original as any).Shipment, Client: null } };
    await assert.rejects(delhivery.validate(context()), AuthorizationRequired);
    fixture.rows["SYN-DELHIVERY-A"][0] = original;
  });
  await test("rate limit/provider failures preserve retry position and never report completeness", async () => {
    fixture.nextStatus = 429; fixture.nextHeaders = { "retry-after": "31" };
    await assert.rejects(delhivery.fetchPage(context(), req), (e: unknown) => e instanceof RateLimited && e.retryAfterMs === 31_000);
    fixture.nextStatus = 503; await assert.rejects(delhivery.fetchPage(context(), req), TransientProviderError);
    fixture.missingAwbs.add("1234567890124");
    const partial = await delhivery.fetchPage(context(), req);
    assert.equal(partial.truncated, true); assert.equal(partial.records.length, 1);
    fixture.missingAwbs.clear();
    fixture.malformedBody = "not JSON"; await assert.rejects(delhivery.fetchPage(context(), req), InvalidProviderResponse);
    fixture.malformedBody = null;
  });
  await test("native large numeric AWB remains exact", async () => {
    const original = fixture.rows["SYN-DELHIVERY-A"];
    fixture.rows["SYN-DELHIVERY-A"] = [parseLossless('{"Shipment":{"AWB":9007199254740993,"Client":"SYN-DELHIVERY-A","Scans":[]}}')];
    const large = { ...context(), credentials: { ...delhiveryCredentialsA, known_awbs: "9007199254740993" } };
    const row = await delhivery.fetchRecord!(large, req.dataset, "9007199254740993");
    assert.equal(row!.externalId, "9007199254740993");
    assert.ok(canonicalJson(row!.payload).includes('"AWB":9007199254740993'));
    fixture.rows["SYN-DELHIVERY-A"] = original;
  });
  await test("personal fields are masked and no finance/document facts are fabricated", async () => {
    const row = await delhivery.fetchRecord!(context(), req.dataset, "1234567890123");
    const masked = maskPayload(row!.payload, delhivery.manifest.sensitivePaths) as any;
    assert.match(masked.Shipment.Consignee.Name, /masked/);
    assert.match(masked.Shipment.Scans[0].ScanDetail.Instructions, /masked/);
    assert.equal(masked.Shipment.Region, "NORTH");
    assert.equal(delhivery.fetchDocument, undefined);
    assert.equal((row!.payload as any).Shipment.RemittanceAmount, undefined);
    assert.equal((row!.payload as any).Shipment.CollectedAmount, undefined);
  });
  return { adapter: delhivery.manifest.id, evidence: "synthetic", checks, passed: checks.length };
}

if (process.argv[1]?.endsWith("delhivery-tests.ts")) runDelhiveryTests().then((report) => console.log(JSON.stringify(report, null, 2))).catch((e) => { console.error(e); process.exitCode = 1; });

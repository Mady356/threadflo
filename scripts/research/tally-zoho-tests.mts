/**
 * INT-RESEARCH-04 Tally and Zoho Books research adapter tests. SYNTHETIC providers, throwaway PostgreSQL 17.
 *   npm run test:research:tally-zoho
 * Writes docs/integrations/research/tally-zoho/evidence/{acceptance,experiments}.json.
 */
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PLATFORM, startCluster } from "../security-pg17-harness";

process.env.RESEARCH_FIXTURE_TESTING = "1";
process.env.ZOHO_RESEARCH_CLIENT_ID = "synthetic-research-client";
process.env.ZOHO_RESEARCH_CLIENT_SECRET = "synthetic-research-secret";
for (const k of ["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_DB_URL", "DATABASE_URL"]) delete process.env[k];

const { createResearchPool, migrate, withActor } = await import("../../lib/research/db");
await import("../../lib/research/adapters/index");
const { enqueueRun, workOnce, retryRun } = await import("../../lib/research/engine");
const { connectWithCredentials, beginOAuth, completeOAuth, fetchProviderDocument, checkHealth, useWorkerPool: configureWorkerPool } = await import("../../lib/research/testing");
const { runComparison } = await import("../../lib/research/compare");
const svc = await import("../../lib/research/service");
const { getAdapter, registerAdapter } = await import("../../lib/research/registry");
const { runAdapterContract } = await import("../../lib/research/contract-kit");
const { createGuardedHttp } = await import("../../lib/research/http");
const { MutationBlocked } = await import("../../lib/research/contract");
const { TallyCompanySim, SyntheticBridgeChannel } = await import("../../lib/research/simulators/tally");
const { ZohoBooksSim, ZohoOrgSim, zohoTransport, syntheticAttachment } = await import("../../lib/research/simulators/zoho");
const { createTallyBridgeResearchClient } = await import("../../lib/research/hosts/tally-bridge-client");
const { ZOHO_READ_SCOPES, ZOHO_DATA_CENTRES } = await import("../../lib/research/adapters/zoho");
const { tallyResearch } = await import("../../lib/research/adapters/tally");
const { tallyExperiments, zohoExperiments } = await import("../../lib/research/experiments/tally-zoho");

type R = { id: string; title: string; status: "PASS" | "FAIL"; evidence: string[]; error?: string };
const results: R[] = [];
let ev: string[] = [];
const note = (s: string) => ev.push(s);
async function check(id: string, title: string, fn: () => Promise<void>) {
  ev = [];
  try { await fn(); results.push({ id, title, status: "PASS", evidence: ev }); console.log(`PASS ${id} ${title}`); }
  catch (e) { results.push({ id, title, status: "FAIL", evidence: ev, error: (e as Error).stack?.split("\n").slice(0, 3).join(" | ") }); console.log(`FAIL ${id} ${title}\n  ${(e as Error).stack}`); }
}

const cluster = await startCluster("research_tally_zoho");
if (typeof cluster === "string") { console.error(`BLOCKED: ${cluster}`); process.exit(2); }
const db = createResearchPool(`postgresql://postgres@127.0.0.1:${cluster.port}/research_tally_zoho`, 12);
const webDb = createResearchPool(`postgresql://research_web@127.0.0.1:${cluster.port}/research_tally_zoho`, 4);
const workerDb = createResearchPool(`postgresql://research_collector@127.0.0.1:${cluster.port}/research_tally_zoho`, 4);
configureWorkerPool(workerDb);
const owner = (sql: string, p: unknown[] = []) => db.query(sql, p);
const one = async (sql: string, p: unknown[] = []) => (await owner(sql, p)).rows[0];
let experimentEvidence: unknown = null;

try {
  await migrate(db);
  const researcher = async (ext: string) => (await one(`insert into research.researchers(external_user_id, display_name) values ($1, $1) returning id`, [ext])).id;
  const ALICE = await researcher("alice"), BOB = await researcher("bob"), CAROL = await researcher("carol");
  const tenant = async (label: string, biz: string) => (await one(`insert into research.tenants(label, consent_reference, consent_recorded_at, operational_business_id) values ($1, 'SYNTHETIC', now(), $2) returning id`, [label, biz])).id;
  const T1 = await tenant("Synthetic Saree House", "biz-1"), T2 = await tenant("Synthetic Other Merchant", "biz-2");
  const grant = (r: string, t: string, s: string[]) => owner(`insert into research.grants(researcher_id, tenant_id, scopes, granted_by, reason) values ($1,$2,$3,'tests','synthetic')`, [r, t, s]);
  await grant(ALICE, T1, ["read", "import", "export", "sensitive", "manage", "delete"]);
  await grant(BOB, T2, ["read", "import", "export", "sensitive", "manage"]);
  await grant(CAROL, T1, ["read", "import", "export"]);

  // ---- Synthetic Bridge with two businesses, three ERP connections, three devices.
  const co1 = new TallyCompanySim(), co2 = new TallyCompanySim("syn-tally-co-0002", "Synthetic Second Company (SIMULATED)"), co3 = new TallyCompanySim("syn-tally-co-0003", "Synthetic Other Merchant Co (SIMULATED)");
  const bridge = new SyntheticBridgeChannel();
  bridge.connections.set("erp-1", { businessId: "biz-1", provider: "tally", deviceId: "dev-1", company: co1.name, companyGuid: co1.guid, status: "connected" });
  bridge.connections.set("erp-2", { businessId: "biz-1", provider: "tally", deviceId: "dev-2", company: co2.name, companyGuid: co2.guid, status: "connected" });
  bridge.connections.set("erp-3", { businessId: "biz-2", provider: "tally", deviceId: "dev-3", company: co3.name, companyGuid: co3.guid, status: "connected" });
  bridge.loaded.set("dev-1", co1); bridge.loaded.set("dev-2", co2); bridge.loaded.set("dev-3", co3);
  const bizOf = new Map([[T1, "biz-1"], [T2, "biz-2"]]);
  const localFor = (c: { tenantId: string }) => createTallyBridgeResearchClient(bridge, { operationalBusinessId: bizOf.get(c.tenantId)! });
  const W = { db: workerDb, workerId: "w", sleep: async () => undefined, leaseSeconds: 30, localConnector: localFor };
  const runOf = async (id: string) => one("select * from research.import_runs where id = $1", [id]);
  const dsId = async (conn: string, key: string) => (await one("select id from research.datasets where connection_id = $1 and dataset_key = $2", [conn, key]))?.id;
  /** Drive a run to a terminal state, advancing simulated time across pending waits. */
  async function finish(runId: string, extra: Record<string, unknown> = {}, max = 400) {
    for (let i = 0; i < max; i++) {
      const r = await runOf(runId);
      if (!["queued", "running"].includes(r.status)) return r;
      await owner("update research.import_runs set next_attempt_at = now() where id = $1 and status = 'queued'", [runId]);
      await workOnce({ ...W, ...extra } as any);
    }
    return runOf(runId);
  }
  const collect = async (actor: string, conn: string, dataset: string, mode: any = "full", extra: Record<string, unknown> = {}, opts: Record<string, unknown> = {}) => {
    const { run } = await enqueueRun(webDb, actor, { connectionId: conn, dataset, mode, ...extra });
    return finish(run.id, opts);
  };
  const tallyCreds = (erp: string, dev: string, guid: string) => ({ erp_connection_id: erp, device_id: dev, company_guid: guid, as_of: "2026-03-31" });

  // ---- Synthetic Zoho: India and US data centres, three organizations.
  const zoho = new ZohoBooksSim();
  const orgA = new ZohoOrgSim("600000000001234", "Synthetic Zoho Textiles (SIMULATED)"), orgB = new ZohoOrgSim("600000000005678", "Synthetic Zoho Second Org (SIMULATED)"), orgUS = new ZohoOrgSim("700000000009999", "Synthetic US Org (SIMULATED)");
  zoho.addOrg("in", orgA); zoho.addOrg("in", orgB); zoho.addOrg("com", orgUS);
  const zt = zohoTransport(zoho);
  const readScope = ZOHO_READ_SCOPES.join(",");
  const zohoConnect = async (actor: string, tenantId: string, provider: string, code: string) => {
    const { state, url } = await beginOAuth(webDb, actor, { tenantId, provider, redirectUri: "https://research.local/cb" });
    note(`authorize URL scopes: ${new URL(url).searchParams.get("scope")?.split(",").length} READ scopes`);
    return completeOAuth(webDb, actor, { state, code }, zt);
  };
  let tallyConn = "", zohoConn = "";

  await check("TZ01", "Contract kit: Tally (local connector) and every Zoho data-centre adapter", async () => {
    const k = await runAdapterContract(tallyResearch, { transport: zt, credentials: tallyCreds("erp-1", "dev-1", co1.guid), local: localFor({ tenantId: T1 }), maxPages: 200, maxPendingPolls: 200, sourceFile: join(process.cwd(), "lib/research/adapters/tally.ts") });
    assert.deepEqual(k.failures, []);
    note(`tally: ${k.checks.length} contract checks`);
    for (const dc of Object.keys(ZOHO_DATA_CENTRES) as Array<keyof typeof ZOHO_DATA_CENTRES>) {
      const account = dc === "in" ? orgA : dc === "com" ? orgUS : new ZohoOrgSim(`80000000000${String(Object.keys(ZOHO_DATA_CENTRES).indexOf(dc)).padStart(3, "0")}`, `SYNTHETIC ${dc} organization`);
      zoho.addOrg(dc, account);
      const token = `kit-token-${dc}`;
      zoho.tokens.set(token, { dc, orgs: [account.orgId], scope: readScope });
      const regionAdapter = getAdapter(`zoho.books.${dc}`);
      const regionHttp = createGuardedHttp(regionAdapter.manifest, zt);
      const code = `kit-code-${dc}`;
      zoho.grant(code, dc, [account.orgId], readScope);
      const location = dc === "com" ? "us" : dc;
      if (dc === "com") {
        const before = zoho.requests.length;
        for (const callback of [{ kind: "zoho" as const, location: "in", accountsServer: "https://accounts.zoho.com" }, { kind: "zoho" as const, location: "us", accountsServer: "https://accounts.zoho.in" }, { kind: "zoho" as const, location: "com", accountsServer: "https://accounts.zoho.com" }])
          await assert.rejects(regionAdapter.oauth!.exchangeCode({ code, redirectUri: "https://research.local/cb", codeVerifier: "fixture-verifier", host: null, http: regionHttp, callback }), /another Zoho data centre/);
        assert.equal(zoho.requests.length, before, "invalid callback regions fail before any token endpoint contact");
      }
      await regionAdapter.oauth!.exchangeCode({ code, redirectUri: "https://research.local/cb", codeVerifier: "fixture-verifier", host: null, http: regionHttp, callback: { kind: "zoho", location, accountsServer: `https://${ZOHO_DATA_CENTRES[dc].accounts}` } });
      const z = await runAdapterContract(regionAdapter, { transport: zt, credentials: { access_token: token, scope: readScope }, maxPages: 50, sourceFile: join(process.cwd(), "lib/research/adapters/zoho.ts") });
      assert.deepEqual(z.failures, [], dc);
      note(`zoho.books.${dc}: ${z.checks.length} contract checks across all 20 datasets`);
    }
  });

  await check("TZ02", "Tally connect and full collection preserves native nested allocations, identifiers and decimals", async () => {
    const c = await connectWithCredentials(webDb, ALICE, { tenantId: T1, provider: "tally.bridge", credentials: tallyCreds("erp-1", "dev-1", co1.guid) }, zt, localFor({ tenantId: T1 }));
    tallyConn = c.connection.id;
    assert.equal(c.connection.external_account_id, co1.guid);
    const datasets = tallyResearch.manifest.datasets.map((d) => d.key);
    for (const d of datasets) {
      const r = await collect(ALICE, tallyConn, d, "full", {}, { pageSize: 25 });
      assert.equal(r.status, "completed", `${d}: ${JSON.stringify(r.issues)}`);
    }
    const vouchers = await svc.listRecords(db, ALICE, await dsId(tallyConn, "vouchers"), { pageSize: 200 });
    assert.equal(vouchers.total, co1.collections.Voucher.length);
    const pur = (await one(`select v.payload from research.source_records s join research.record_versions v on v.id = s.current_version_id where s.external_id = 'syn-vch-pur-001'`)).payload;
    const inv = pur["ALLINVENTORYENTRIES.LIST"];
    assert.equal(inv.length, 2);
    assert.equal(inv[0]["BATCHALLOCATIONS.LIST"].BATCHNAME, "SW1/INV/0091");
    assert.equal(inv[0]["ACCOUNTINGALLOCATIONS.LIST"].LEDGERNAME, "Purchase GST 5%");
    assert.equal(pur["ALLLEDGERENTRIES.LIST"][0]["BILLALLOCATIONS.LIST"].AMOUNT, "16160.00", "derived party amount kept as exact text");
    assert.equal(inv[0].RATE, "1500.00/pcs");
    assert.deepEqual(pur.MASTERID, { "#text": "65", "@_TYPE": "Number" }, "native typed scalar retained");
    const cancelled = await one(`select source_state from research.source_records where external_id = 'syn-vch-s-0005'`);
    assert.equal(cancelled.source_state, "cancelled");
    const batches = await one(`select count(*)::int n from research.source_records s join research.datasets d on d.id = s.dataset_id where d.connection_id = $1 and d.dataset_key = 'batches'`, [tallyConn]);
    assert.ok(batches.n >= 8, "batch/godown balances per item");
    note(`${datasets.length} datasets completed; ${vouchers.total} vouchers with nested inventory, batch, accounting, bill and cost-centre allocations; typed scalars and "16160.00" exact; cancelled voucher = source state cancelled; ${batches.n} batch/godown rows`);
  });

  await check("TZ03", "Business, device and company identity fencing; multiple Tally accounts stay separate", async () => {
    // Another business's Bridge connection cannot be named from this tenant.
    // (The core reports these as rejected credentials; the fence detail is checked directly on the host client.)
    const plans0 = bridge.plansSeen.length;
    await assert.rejects(connectWithCredentials(webDb, ALICE, { tenantId: T1, provider: "tally.bridge", credentials: tallyCreds("erp-3", "dev-3", co3.guid) }, zt, localFor({ tenantId: T1 })), /rejected/);
    // Device or company GUID that does not match the Bridge record.
    await assert.rejects(connectWithCredentials(webDb, ALICE, { tenantId: T1, provider: "tally.bridge", credentials: tallyCreds("erp-1", "dev-2", co1.guid) }, zt, localFor({ tenantId: T1 })), /rejected/);
    await assert.rejects(connectWithCredentials(webDb, ALICE, { tenantId: T1, provider: "tally.bridge", credentials: tallyCreds("erp-1", "dev-1", co2.guid) }, zt, localFor({ tenantId: T1 })), /rejected/);
    assert.equal(bridge.plansSeen.length, plans0, "no read reached Bridge for a mismatched scope");
    const base = { asOf: "2026-03-31", dataset: "units", from: 0, to: 0 };
    await assert.rejects(localFor({ tenantId: T1 }).submit({ kind: "tally.read_summary", idempotencyKey: "a", payload: { ...base, erpConnectionId: "erp-3", deviceId: "dev-3", companyGuid: co3.guid } }), /business/);
    await assert.rejects(localFor({ tenantId: T1 }).submit({ kind: "tally.read_summary", idempotencyKey: "b", payload: { ...base, erpConnectionId: "erp-1", deviceId: "dev-2", companyGuid: co1.guid } }), /device/);
    await assert.rejects(localFor({ tenantId: T1 }).submit({ kind: "tally.read_summary", idempotencyKey: "c", payload: { ...base, erpConnectionId: "erp-1", deviceId: "dev-1", companyGuid: co2.guid } }), /company GUID/);
    // The device has a different company open: the device refuses, nothing is read.
    bridge.loaded.set("dev-1", co2);
    const { run } = await enqueueRun(webDb, ALICE, { connectionId: tallyConn, dataset: "ledgers", mode: "full" });
    const st = await finish(run.id);
    bridge.loaded.set("dev-1", co1);
    assert.equal(st.status, "authorization_required");
    assert.equal((await one("select status from research.connections where id = $1", [tallyConn])).status, "authorization_required");
    // Reauthorize (same credentials, company loaded again) and continue.
    await connectWithCredentials(webDb, ALICE, { tenantId: T1, provider: "tally.bridge", credentials: tallyCreds("erp-1", "dev-1", co1.guid) }, zt, localFor({ tenantId: T1 }));
    // A second company of the same business is a separate account with separate records, even with identical voucher GUID patterns.
    const c2 = await connectWithCredentials(webDb, ALICE, { tenantId: T1, provider: "tally.bridge", credentials: tallyCreds("erp-2", "dev-2", co2.guid) }, zt, localFor({ tenantId: T1 }));
    assert.notEqual(c2.connection.id, tallyConn);
    assert.equal((await collect(ALICE, c2.connection.id, "vouchers")).status, "completed");
    const dup = await one(`select count(*)::int n from research.source_records where external_id = 'syn-vch-pur-001'`);
    assert.equal(dup.n, 2, "same native GUID in two companies → two records");
    // Bob (other business) connects his own company; cannot see Alice's.
    const cb = await connectWithCredentials(webDb, BOB, { tenantId: T2, provider: "tally.bridge", credentials: tallyCreds("erp-3", "dev-3", co3.guid) }, zt, localFor({ tenantId: T2 }));
    assert.ok(cb.connection.id);
    await assert.rejects(svc.listRecords(db, BOB, await dsId(tallyConn, "vouchers"), {}), /Not authorized/);
    note("cross-business ERP connection, wrong device, wrong company GUID refused before any device call; device with another company open → authorization_required; second company separate; Bob cannot read Alice's records");
  });

  await check("TZ04", "Asynchronous Bridge reads: pending, crash/resume, idempotent tasks", async () => {
    bridge.polls = 3;
    const before = bridge.jobs.size;
    const { run } = await enqueueRun(webDb, ALICE, { connectionId: tallyConn, dataset: "ledgers", mode: "full" });
    let parks = 0;
    for (let i = 0; i < 6; i++) { const r = await workOnce({ ...W, pageSize: 10 } as any); if (r?.status === "queued") parks++; await owner("update research.import_runs set next_attempt_at = now() where id = $1 and status = 'queued'", [run.id]); }
    const mid = await runOf(run.id);
    assert.ok(parks >= 3 && mid.status === "queued" && mid.pending_cursor, "worker released while Bridge works");
    const pendingTask = mid.pending_cursor.task;
    // Lost pending cursor (crash between submit and store): resubmission maps to the same Bridge job.
    await owner("update research.import_runs set pending_cursor = null where id = $1", [run.id]);
    await finish(run.id, { pageSize: 10 });
    const st = await runOf(run.id);
    bridge.polls = 1;
    assert.equal(st.status, "completed", JSON.stringify(st.issues));
    const keys = [...bridge.jobs.values()].slice(before).map((j) => j.key);
    assert.equal(new Set(keys).size, keys.length, "no duplicate Bridge job for one task");
    assert.ok(pendingTask);
    const retry = await enqueueRun(webDb, ALICE, { connectionId: tallyConn, dataset: "ledgers", mode: "full" });
    await workOnce(W);
    assert.ok((await runOf(retry.run.id)).pending_cursor);
    await owner("update research.import_runs set status = 'interrupted', pending_since = now() - interval '1 hour' where id = $1", [retry.run.id]);
    await retryRun(webDb, ALICE, retry.run.id);
    const retried = await finish(retry.run.id);
    assert.equal(retried.status, "completed");
    assert.ok(retried.issues.some((issue: { code: string }) => issue.code === "pending_reset_after_retry"));
    note(`${parks} worker releases while tasks ran; lost pending cursor re-attached to the same job; ${keys.length} distinct Bridge jobs for the scan, none duplicated`);
  });

  await check("TZ05", "Accounting write tasks and request injection are refused before any device", async () => {
    const client = localFor({ tenantId: T1 });
    const ref = tallyCreds("erp-1", "dev-1", co1.guid);
    const base = { erpConnectionId: "erp-1", deviceId: "dev-1", companyGuid: co1.guid, asOf: "2026-03-31" };
    void ref;
    const attempts: Array<[string, any]> = [
      ["tally.post_voucher", { ...base, dataset: "vouchers" }],
      ["tally.import", { ...base }],
      ["tally.read_collection", { ...base, dataset: "vouchers</TYPE><TALLYREQUEST>Import", from: 0, to: 10 }],
      ["tally.read_collection", { ...base, dataset: "vouchers", from: 0, to: 10, xml: "<ENVELOPE><HEADER><TALLYREQUEST>Import</TALLYREQUEST>" }],
      ["tally.read_collection", { ...base, dataset: "batches", from: 0, to: 0, parent: "x", parentId: "a\" OR 1=1" }],
      ["tally.read_collection", { ...base, dataset: "vouchers", from: 0, to: 5000 }],
      ["tally.read_collection", { ...base, asOf: "2026-03-31'; drop", dataset: "vouchers", from: 0, to: 10 }],
    ];
    const plans = bridge.plansSeen.length;
    for (const [kind, payload] of attempts) await assert.rejects(client.submit({ kind, idempotencyKey: "x", payload }), undefined, kind);
    assert.equal(bridge.plansSeen.length, plans, "nothing reached Bridge");
    // A rogue adapter that submits a write task fails its run; no plan is enqueued.
    registerAdapter({ ...tallyResearch, manifest: { ...tallyResearch.manifest, id: "tally.rogue" }, async fetchPage(ctx: any) { await ctx.local.submit({ kind: "tally.post_voucher", idempotencyKey: "k", payload: {} }); return { records: [], nextCursor: null }; } } as any);
    await owner(`insert into research.connections(tenant_id, provider, adapter_version, contract_version, external_account_id, display_name, auth_method, credential_ciphertext, created_by) select tenant_id, 'tally.rogue', '1', '1', 'rogue', 'rogue', 'local_device', credential_ciphertext, created_by from research.connections where id = $1`, [tallyConn]);
    const rc = (await one("select id from research.connections where provider = 'tally.rogue'")).id;
    const r = await collect(ALICE, rc, "ledgers");
    assert.equal(r.status, "failed");
    assert.equal(bridge.plansSeen.length, plans);
    assert.ok(bridge.plansSeen.every((p) => p.operation === "get_shop_data" && p.direction === "pull" && /<TALLYREQUEST>Export<\/TALLYREQUEST>/.test(String((p.instruction as any).body)) && (p.instruction as any).expectedCompanyGuid));
    note(`${attempts.length} write/injection attempts refused at the host client; rogue adapter run failed; all ${bridge.plansSeen.length} plans that ever reached Bridge were read-only get_shop_data Export collections pinned to a company GUID`);
  });

  await check("TZ06", "Oversized, malformed and line-error replies; device offline", async () => {
    const complete = (await one("select last_complete_run_id from research.datasets where id = $1", [await dsId(tallyConn, "vouchers")])).last_complete_run_id;
    bridge.fault = "oversized_once";
    const split = await collect(ALICE, tallyConn, "vouchers", "full", {}, { pageSize: 40 });
    assert.equal(split.status, "completed", JSON.stringify(split.issues));
    assert.equal(split.distinct_count, co1.collections.Voucher.length, "window halving still read every voucher");
    for (const fault of ["malformed", "line_error", "oversized"] as const) {
      bridge.fault = fault;
      const r = await collect(ALICE, tallyConn, "ledgers");
      assert.equal(r.status, "failed", fault);
      assert.match(r.error, /rejected|exceeds|summary reply oversized/i, fault);
    }
    bridge.fault = "offline";
    const { run } = await enqueueRun(webDb, ALICE, { connectionId: tallyConn, dataset: "units", mode: "full" });
    let off = await runOf(run.id);
    try {
      for (let i = 0; i < 20 && !off.issues.some((issue: any) => issue.code === "provider_retry_deferred" && issue.reason === "transient"); i++) {
        await owner("update research.import_runs set next_attempt_at=now() where id=$1 and status='queued'", [run.id]);
        await workOnce(W as any);
        off = await runOf(run.id);
      }
      assert.equal(off.status, "queued");
      assert.equal(off.lease_token, null);
      assert.ok(off.issues.some((i: any) => i.code === "provider_retry_deferred" && i.reason === "transient"), "offline device → durable transient retry");
    } finally { bridge.fault = null; }
    assert.equal((await finish(run.id)).status, "completed");
    assert.equal((await one("select last_complete_run_id from research.datasets where id = $1", [await dsId(tallyConn, "vouchers")])).last_complete_run_id, split.id);
    void complete;
    note("oversized windows halved until they fit (all vouchers read); malformed XML, LINEERROR and unsplittable oversize fail the run without advancing evidence; offline device retried, then completed");
  });

  await check("TZ07", "Source changes during a scan are detected; edits, deletions and backdating are evidence", async () => {
    const vds = await dsId(tallyConn, "vouchers");
    const before = (await one("select last_complete_run_id from research.datasets where id = $1", [vds])).last_complete_run_id;
    let touched = false;
    const { run } = await enqueueRun(webDb, ALICE, { connectionId: tallyConn, dataset: "vouchers", mode: "full" });
    const st = await finish(run.id, { pageSize: 30, onPage: async () => { if (!touched) { touched = true; co1.alterObject("Voucher", "syn-vch-rct-002", { NARRATION: "Edited during scan" }); } } });
    assert.equal(st.status, "partially_completed", JSON.stringify(st.issues));
    assert.ok(st.issues.some((i: any) => i.code === "source_changed_during_scan"));
    assert.equal((await one("select last_complete_run_id from research.datasets where id = $1", [vds])).last_complete_run_id, before, "changed scan never becomes the complete set");
    co1.deleteObject("Voucher", "syn-vch-jv-salary");
    const clean = await collect(ALICE, tallyConn, "vouchers");
    assert.equal(clean.status, "completed");
    const edited = await one(`select count(*)::int n from research.record_versions v join research.source_records s on s.id = v.record_id where s.external_id = 'syn-vch-rct-002' and s.connection_id = $1`, [tallyConn]);
    assert.equal(edited.n, 2, "edit kept as a new version");
    const deleted = await one(`select source_state from research.source_records where external_id = 'syn-vch-jv-salary' and connection_id = $1`, [tallyConn]);
    assert.equal(deleted.source_state, "present", "absence is not deletion");
    note("edit between windows → partially_completed (fingerprint changed), evidence set unchanged; edit stored as version 2; deleted voucher stays present (absent from last complete scan)");
  });

  await check("TZ08", "Zoho connect: data-centre and organization isolation; write-capable grants refused", async () => {
    zoho.grant("c-ok", "in", [orgA.orgId], readScope);
    const c = await zohoConnect(ALICE, T1, "zoho.books.in", "c-ok");
    zohoConn = c.connection.id;
    assert.equal(c.connection.external_account_id, orgA.orgId);
    // Code from the US data centre cannot be redeemed through the India adapter.
    zoho.grant("c-us", "com", [orgUS.orgId], readScope);
    await assert.rejects(zohoConnect(ALICE, T1, "zoho.books.in", "c-us"), /code rejected/);
    // Token response claiming another API domain.
    zoho.grant("c-dom", "in", [orgA.orgId], readScope); zoho.returnApiDomain = "https://www.zohoapis.com";
    await assert.rejects(zohoConnect(ALICE, T1, "zoho.books.in", "c-dom"), /another Zoho data centre/);
    zoho.returnApiDomain = undefined;
    // Choices come only from the authenticated provider, and stay sealed until a selection is made.
    const { listOAuthAccounts, requestOAuthAccountSelection, operationStatus } = await import("../../lib/research/connections");
    const { drainOps } = await import("../../lib/research/operations");
    zoho.grant("c-multi", "in", [orgA.orgId, orgB.orgId], readScope);
    const multi = await zohoConnect(ALICE, T1, "zoho.books.in", "c-multi");
    assert.equal(multi.status, "account_selection_required");
    const selection = multi.accountSelection;
    assert.deepEqual(selection.choices.map((choice: any) => choice.externalAccountId), [orgA.orgId, orgB.orgId]);
    assert.equal((await listOAuthAccounts(webDb, ALICE, T1)).length, 1);
    await assert.rejects(requestOAuthAccountSelection(webDb, BOB, selection.id, selection.choices[0].id), /authorized by this OAuth grant/i);
    await assert.rejects(requestOAuthAccountSelection(webDb, ALICE, selection.id, randomUUID()), /choose an account/i);
    const selected = await requestOAuthAccountSelection(webDb, ALICE, selection.id, selection.choices[0].id);
    await drainOps({ db: workerDb, workerId: "tz-account-selection", transport: zt });
    assert.equal((await operationStatus(webDb, ALICE, selected.operation)).result.connection.external_account_id, orgA.orgId);
    assert.equal((await listOAuthAccounts(webDb, ALICE, T1)).length, 0);
    await assert.rejects(requestOAuthAccountSelection(webDb, ALICE, selection.id, selection.choices[0].id), /authorized by this OAuth grant/i);
    const staleState = await beginOAuth(webDb, ALICE, { tenantId: T1, provider: "zoho.books.in", redirectUri: "https://research.local/cb", connectionId: zohoConn });
    zoho.grant("c-other-org", "in", [orgB.orgId], readScope);
    await assert.rejects(completeOAuth(webDb, ALICE, { state: staleState.state, code: "c-other-org" }, zt), /does not authorize/);
    const wrongDc = await beginOAuth(webDb, ALICE, { tenantId: T1, provider: "zoho.books.in", redirectUri: "https://research.local/cb" });
    zoho.grant("c-wrong-callback", "in", [orgA.orgId], readScope);
    await assert.rejects(completeOAuth(webDb, ALICE, {
      state: wrongDc.state, code: "c-wrong-callback",
      callbackQuery: new URLSearchParams({ state: wrongDc.state, code: "c-wrong-callback", location: "eu", "accounts-server": "https://accounts.zoho.in" }).toString(),
    }, zt), /another Zoho data centre/);
    zoho.grant("c-scope-missing", "in", [orgA.orgId], "");
    await assert.rejects(zohoConnect(ALICE, T1, "zoho.books.in", "c-scope-missing"), /verifiable granted scopes/);
    // Write-capable or full-access grants.
    for (const extra of ["ZohoBooks.invoices.CREATE", "ZohoBooks.fullaccess.all", "ZohoBooks.bills.DELETE"]) {
      zoho.grant(`c-${extra}`, "in", [orgB.orgId], `${readScope},${extra}`);
      await assert.rejects(zohoConnect(ALICE, T1, "zoho.books.in", `c-${extra}`), /write access/, extra);
    }
    assert.equal((await one("select count(*)::int n from research.connections where provider like 'zoho.%'")).n, 1, "only the valid connection exists");
    // The India connection cannot reach any other data centre, and the organization is pinned.
    const http = createGuardedHttp(getAdapter("zoho.books.in").manifest, zt);
    await assert.rejects(http({ url: `https://www.zohoapis.com/books/v3/invoices?organization_id=${orgUS.orgId}` }), MutationBlocked);
    await assert.rejects(http({ url: `https://www.zohoapis.in/books/v3/invoices?organization_id=${orgA.orgId}&filter_by=Status.All` }), MutationBlocked);
    await assert.rejects(http({ method: "POST", url: "https://www.zohoapis.in/books/v3/invoices", body: "{}" }), MutationBlocked);
    await assert.rejects(http({ url: `https://www.zohoapis.in/books/v3/invoices/4600000000005001/email?organization_id=${orgA.orgId}` }), MutationBlocked);
    // If the grant loses the organization, health flags the connection.
    const grants = [...new Set([...zoho.tokens.values()].filter((v) => v.dc === "in" && v.orgs.includes(orgA.orgId)))];
    for (const g of grants) g.orgs = [orgB.orgId];
    const h = await checkHealth(webDb, ALICE, zohoConn, zt);
    for (const g of grants) g.orgs = [orgA.orgId];
    assert.equal(h.ok, false);
    await owner("update research.connections set status = 'active' where id = $1", [zohoConn]);
    note("cross-DC code and api_domain refused; multi-org grant allows only authenticated, single-use organization selection; wrong reauth account and missing, write or excessive scopes refused; India client cannot reach .com, undeclared query names, POST or email endpoints; lost organization access flagged by health check");
  });

  await check("TZ09", "Zoho collection: pagination, rate limits, retries, expired credentials, ranges", async () => {
    for (const d of getAdapter("zoho.books.in").manifest.datasets.map((x) => x.key)) {
      const r = await collect(ALICE, zohoConn, d, "full", {}, { transport: zt, pageSize: 2 });
      assert.equal(r.status, "completed", `${d}: ${r.error} ${JSON.stringify(r.issues)}`);
    }
    await assert.rejects(enqueueRun(webDb, ALICE, { connectionId: zohoConn, dataset: "customerpayments", mode: "range", since: "2025-05-01", until: "2025-06-01" }), /does not support date.range|does not support range/);
    const inv = await runOf((await one("select last_run_id from research.datasets where id = $1", [await dsId(zohoConn, "invoices")])).last_run_id);
    assert.equal(inv.pages, 3, "5 invoices at 2 per page");
    zoho.rateLimitNext = 3;
    assert.equal((await collect(ALICE, zohoConn, "contacts", "full", {}, { transport: zt })).status, "completed");
    zoho.dailyLimitNext = 50;
    const daily = await collect(ALICE, zohoConn, "contacts", "full", {}, { transport: zt });
    zoho.dailyLimitNext = 0;
    assert.equal(daily.status, "interrupted");
    // A two-hour provider wait on page two must preserve page one and free the lease.
    const { run: delayed } = await enqueueRun(webDb, ALICE, { connectionId: zohoConn, dataset: "invoices", mode: "full" });
    let limited = false;
    const longWaitTransport: typeof zt = async (req, limits) => {
      const u = new URL(req.url);
      if (!limited && u.pathname === "/books/v3/invoices" && u.searchParams.get("page") === "2") {
        limited = true; zoho.retryAfter = "7200"; zoho.rateLimitNext = 1;
      }
      return zt(req, limits);
    };
    const sleeps: number[] = [];
    assert.equal((await workOnce({ ...W, transport: longWaitTransport, pageSize: 2, sleep: async (ms) => { sleeps.push(ms); } }))?.status, "queued");
    zoho.retryAfter = "0";
    const waiting = await runOf(delayed.id);
    assert.equal(waiting.pages, 1);
    assert.equal(waiting.lease_token, null);
    assert.equal(waiting.lease_expires_at, null);
    assert.ok(new Date(waiting.next_attempt_at).getTime() - Date.now() > 119 * 60_000);
    assert.ok(sleeps.every((ms) => ms <= 1000), "only short request pacing may sleep; provider deferral releases the worker");
    assert.equal(await workOnce({ ...W, transport: zt }), null, "deferred work is not reclaimed before due");
    assert.equal((await finish(delayed.id, { transport: zt, pageSize: 2 })).status, "completed");
    const resumed = await runOf(delayed.id);
    assert.equal(resumed.pages, 3);
    assert.equal(resumed.versions_created, 0, "resumption preserves existing content versions");
    assert.deepEqual((await owner("select seq from research.import_checkpoints where run_id=$1 order by seq", [delayed.id])).rows.map((row) => row.seq), [1, 2, 3]);
    // Expired access token → refresh with the server-side research client; revoked refresh → authorization_required.
    const t = (await one("select 1 as x")); void t;
    for (const [k] of [...zoho.tokens.entries()].filter(([, v]) => v.orgs.includes(orgA.orgId) && v.dc === "in")) zoho.tokens.delete(k);
    assert.equal((await collect(ALICE, zohoConn, "items", "full", {}, { transport: zt })).status, "completed", "refreshed");
    zoho.expireAll = true;
    const exp = await collect(ALICE, zohoConn, "items", "full", {}, { transport: zt });
    zoho.expireAll = false;
    assert.equal(exp.status, "authorization_required");
    await owner("update research.connections set status = 'active' where id = $1", [zohoConn]);
    zoho.brokenPageContext = true;
    const bad = await collect(ALICE, zohoConn, "contacts", "full", {}, { transport: zt });
    zoho.brokenPageContext = false;
    assert.equal(bad.status, "failed");
    const range = await collect(ALICE, zohoConn, "invoices", "range", { since: "2025-05-20", until: "2025-05-31" }, { transport: zt });
    assert.equal(range.status, "completed");
    assert.equal(range.distinct_count, 3, "date_start/date_end subset (21, 23 and 31 May)");
    await assert.rejects(enqueueRun(webDb, ALICE, { connectionId: zohoConn, dataset: "invoices", mode: "incremental" }), /does not support incremental/);
    note("all 20 Zoho datasets collected with declared pagination; Locations uses its documented unpaged response; per-minute 429 retried; two-hour wait releases the lease, retains page one and resumes without duplicate versions; daily limit → interrupted; expired token refreshed; revoked → authorization_required; missing page_context → failed; date range returned the 3 invoices in range; incremental refused (not documented)");
  });

  await check("TZ10", "Zoho partial vs detail records, edits and voids", async () => {
    const ds = await dsId(zohoConn, "invoices");
    const ids = (await owner("select external_id from research.source_records where dataset_id = $1 order by external_id", [ds])).rows.map((r) => r.external_id);
    for (const key of ["invoices", "customerpayments", "creditnotes", "items", "vendorpayments", "vendorcredits"]) {
      const d = await dsId(zohoConn, key);
      for (const { external_id } of (await owner("select external_id from research.source_records where dataset_id = $1", [d])).rows)
        assert.equal((await collect(ALICE, zohoConn, key, "single", { externalId: external_id }, { transport: zt })).status, "completed");
    }
    const tiers = await one(`select array_agg(v.completeness order by v.version_no) t from research.record_versions v join research.source_records s on s.id = v.record_id where s.external_id = $1`, [ids[0]]);
    assert.deepEqual(tiers.t, ["summary", "detail"]);
    orgA.edit("invoices", ids[1], "invoice_id", { notes: "Edited in Zoho (synthetic)" });
    await collect(ALICE, zohoConn, "invoices", "full", {}, { transport: zt });
    const cur = await one(`select v.completeness, v.payload from research.source_records s join research.record_versions v on v.id = s.current_version_id where s.external_id = $1`, [ids[1]]);
    assert.equal(cur.completeness, "detail", "newer summary did not replace detail");
    const summaries = await one(`select count(*)::int n from research.record_versions v join research.source_records s on s.id = v.record_id where s.external_id = $1 and v.completeness = 'summary'`, [ids[1]]);
    assert.equal(summaries.n, 2, "edit observed as a new summary version");
    const voided = await one(`select source_state from research.source_records where external_id = '4600000000005004'`);
    assert.equal(voided.source_state, "cancelled");
    note("list = summary, GET by id = detail (tiers summary→detail); edited invoice → new summary version, detail kept current; void invoice = cancelled source state");
  });

  await check("TZ11", "Original and provider-generated documents keep exact bytes and checksums", async () => {
    const bill = (await one(`select id from research.source_records where external_id = '4600000000009001'`)).id;
    const inv = (await one(`select id from research.source_records where external_id = '4600000000005001'`)).id;
    const a = await fetchProviderDocument(webDb, ALICE, bill, zt);
    const p = await fetchProviderDocument(webDb, ALICE, inv, zt);
    assert.equal(a!.sha256, createHash("sha256").update(syntheticAttachment("jpeg", "4600000000009001")).digest("hex"));
    assert.equal(p!.sha256, createHash("sha256").update(syntheticAttachment("pdf", "4600000000005001")).digest("hex"));
    const expense = (await one("select id,external_id from research.source_records where external_id = '460000000001101'"));
    const receipt = await fetchProviderDocument(webDb, ALICE, expense.id, zt);
    assert.equal(receipt!.sha256, createHash("sha256").update(syntheticAttachment("jpeg", expense.external_id)).digest("hex"));
    const docs = await svc.listDocuments(db, ALICE, T1);
    assert.ok(docs.some((d: any) => d.filename.endsWith("-original-attachment.jpg") && d.media_type === "image/jpeg"));
    assert.ok(docs.some((d: any) => d.filename.endsWith("-provider-generated.pdf")));
    assert.ok(docs.some((d: any) => d.filename.endsWith("-original-receipt.jpg")));
    const dl = await svc.downloadDocument(db, ALICE, a!.documentId);
    assert.ok(Buffer.compare(Buffer.from(dl.content), syntheticAttachment("jpeg", "4600000000009001")) === 0);
    const noAttachment = (await one(`select id from research.source_records where external_id = '4600000000009002'`)).id;
    assert.equal(await fetchProviderDocument(webDb, ALICE, noAttachment, zt), null);
    const corrupt: typeof zt = async (req, l) => { const r = await zt(req, l); return req.url.includes("/attachment") ? { ...r, bytes: new Uint8Array([...r.bytes].map((b, i) => (i === 3 ? b ^ 1 : b))) } : r; };
    const wrongDoc: typeof zt = async (req, limits) => {
      const response = await zt(req, limits);
      return req.url.includes("/invoices/pdf") ? { ...response, headers: { ...response.headers, "x-record-id": "4600000000005002" } } : response;
    };
    await assert.rejects(fetchProviderDocument(webDb, ALICE, inv, wrongDoc), /document identity/);
    const wrongDetail: typeof zt = async (req, limits) => {
      const response = await zt(req, limits);
      if (!req.url.includes("/invoices/4600000000005001?")) return response;
      const body = JSON.parse(Buffer.from(response.bytes).toString());
      body.invoice.organization_id = orgB.orgId;
      return { ...response, bytes: Buffer.from(JSON.stringify(body)) };
    };
    const requestsBefore = zoho.requests.filter(req => req.path.endsWith("/invoices/pdf")).length;
    await assert.rejects(fetchProviderDocument(webDb, ALICE, inv, wrongDetail), /different organization/);
    assert.equal(zoho.requests.filter(req => req.path.endsWith("/invoices/pdf")).length, requestsBefore, "a mismatched detail must never reach the document route");
    await owner("delete from research.audit_events where false");
    await assert.rejects(fetchProviderDocument(webDb, ALICE, bill, corrupt), /checksum/);
    note("supplier bill attachment (JPEG, original evidence), expense receipt (JPEG, original evidence) and invoice PDF (provider-generated) stored byte-identical with sha256; download identical; missing attachment → none; corrupted bytes rejected by provider checksum");
  });

  await check("TZ12", "Sensitive fields masked in views, comparisons and exports", async () => {
    const leak = (x: unknown) => /@example\.test|\+91 9000|Synthetic Lane|27AAAPC|27ABCPD|50100000000001|HDFC0000001/.test(JSON.stringify(x));
    for (const [conn, key] of [[tallyConn, "ledgers"], [tallyConn, "company"], [zohoConn, "contacts"], [zohoConn, "invoices"]] as const) {
      const rows = await svc.listRecords(db, CAROL, await dsId(conn, key), { pageSize: 200 });
      assert.ok(rows.total > 0 && !leak(rows), `${key} leaks to Carol`);
    }
    const cmp = await runComparison(db, ALICE, { left: { datasetId: await dsId(tallyConn, "ledgers"), keyPath: "PARTYGSTIN" }, right: { datasetId: await dsId(zohoConn, "contacts"), keyPath: "gst_no" }, normalize: ["trim"] });
    assert.ok(!leak(await svc.comparisonDetail(db, CAROL, cmp.id, {})));
    for (const f of ["json", "csv"] as const) assert.ok(!leak((await svc.exportReport(db, ALICE, T1, f)).body), f);
    note("Carol (no sensitive scope) sees no phone, email, address, GSTIN or bank details in Tally ledgers/company or Zoho contacts/invoices; GSTIN-keyed comparison masked; exports clean");
  });

  await check("TZ13", "Research experiments E01–E10 (synthetic fixtures)", async () => {
    // Experiments use only their pinned completed full scans. Later per-record detail
    // runs are not interchangeable with that full collection basis.
    for (const k of ["vouchers", "ledgers", "items", "batches", "bills"]) await collect(ALICE, tallyConn, k);
    const t = await tallyExperiments(db, ALICE, tallyConn);
    const z = await zohoExperiments(db, ALICE, zohoConn);
    const by = (rs: any[], id: string) => rs.find((r) => r.id === id);
    assert.equal(by(t, "E01").status, "discrepancy_found");
    const mism = by(t, "E01").evidence.items.filter((i: any) => i.status === "mismatch");
    assert.deepEqual(mism.map((i: any) => [i.item, i.difference]), [["Cotton Dupatta Indigo", -1]], "only the unrecorded adjustment differs");
    assert.deepEqual(by(t, "E02").evidence.table.find((r: any) => r.field === "alias").duplicates, ["SYN-CD-004"]);
    assert.ok(by(t, "E03").evidence.lotIdentified > 0 && by(t, "E03").evidence.unattributed > 0);
    assert.ok(by(t, "E03").evidence.purchaseCostCohorts.some((row: any) => row.sourcePurchaseRate && row.receivedQuantity));
    assert.equal(by(t, "E05").status, "insufficient_evidence", "an absent native bill or voucher allocation is unknown, not an observed zero");
    const unknownBills = by(t, "E05").evidence.bills.filter((row: any) => row.status === "insufficient_evidence");
    assert.ok(unknownBills.length > 0);
    assert.ok(unknownBills.every((row: any) => row.fromVouchers === null || row.native === null));
    assert.ok(by(t, "E05").evidence.bills.some((row: any) => row.kind === "payable" && row.status === "match"));
    assert.equal(by(t, "E07").evidence.orders[0].order, "JW-ORD-01");
    assert.ok(by(t, "E08").evidence.counts.shopify >= 3 && by(t, "E08").evidence.counts.razorpay_payment >= 2);
    assert.ok(by(t, "E09").evidence.backdated.some((b: string) => b.startsWith("syn-vch-pur-003")));
    // TZ07 removed the salary voucher while this adversarial fixture deliberately
    // retains the previous native closing balances. Pinned complete scans must expose it.
    assert.equal(by(t, "E10").status, "discrepancy_found");
    assert.deepEqual(by(t, "E10").evidence.unbalancedVouchers, []);
    note("E10 closing discrepancies are intentional stale synthetic ledger input after salary-voucher deletion, not an assertion about live Tally behavior.");
    assert.deepEqual(by(t, "E10").evidence.ledgers.filter((row: any) => row.status === "mismatch").map((row: any) => [row.ledger, row.reconstructed - row.native]).sort(), [["HDFC Bank (synthetic)", -60000], ["Salaries (aggregated)", 60000]]);
    assert.equal(by(t, "E10").sourceEvidence.basis, "last_complete_run");
    assert.ok(!by(t, "E10").sourceEvidence.datasets.find((dataset: any) => dataset.dataset === "vouchers").versions.some((version: any) => version.externalId === "syn-vch-jv-salary"), "deleted voucher is absent from the pinned complete scan");
    assert.equal(by(z, "E01").status, "insufficient_evidence");
    assert.deepEqual(by(z, "E02").evidence.table.find((r: any) => r.field === "sku").duplicates, ["DUP-IND-04"]);
    assert.equal(by(z, "E02").status, "insufficient_evidence");
    assert.equal(by(z, "E05").status, "insufficient_evidence");
    assert.equal(by(z, "E07").status, "insufficient_evidence");
    assert.equal(by(z, "E10").status, "insufficient_evidence");
    experimentEvidence = { synthetic: true, note: "Fixture results only; no live merchant experiment has been run.", tally: t, zoho: z };
    note(`Tally: ${t.map((r) => `${r.id}=${r.status}`).join(", ")}`);
    note(`Zoho: ${z.map((r) => `${r.id}=${r.status}`).join(", ")}`);
  });

  await check("TZ14", "No operational writes; host client reuses only pure Bridge code", async () => {
    const pub = (await owner("select table_name from information_schema.tables where table_schema = 'public' order by 1")).rows.map((r) => r.table_name);
    assert.deepEqual(pub, ["research_migrations"]);
    const src = readFileSync(join(process.cwd(), "lib/research/hosts/tally-bridge-client.ts"), "utf8");
    const imports = [...src.matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]);
    assert.deepEqual(imports.filter((i) => i.startsWith("@/")).sort(), ["@/lib/bridge/erp/tally-research-task", "@/lib/bridge/erp/tally-shop"]);
    const shop = readFileSync(join(process.cwd(), "lib/bridge/erp/tally-shop.ts"), "utf8") + readFileSync(join(process.cwd(), "lib/bridge/erp/xml.ts"), "utf8");
    assert.ok(!/supabase|from\s+["']pg["']|\bfetch\(|getBridgeStore|from\s+["']\.\.?\/(store|service|context)["']/.test(shop), "reused Bridge modules are pure (no store, database or network)");
    for (const f of ["lib/research/adapters/tally.ts", "lib/research/adapters/zoho.ts"]) assert.ok(!/@\/lib\/(bridge|supabase|integrations)|from\s+["']pg["']|\bfetch\(/.test(readFileSync(join(process.cwd(), f), "utf8")), f);
    assert.ok(!/posting|post_|enqueue.*(sales|purchase|financial)/i.test(src.replace(/no activation[^\n]*/gi, "")), "host client references no posting path");
    note("research DB holds only research schema; host client imports only the pure Export builder/parser and types; adapters import nothing operational; no posting path referenced");
  });
  await check("TZ15", "Tally cursors cannot relay another tenant or relabel Bridge work", async () => {
    const task = { kind: "tally.read_collection", idempotencyKey: "status-binding", payload: { erpConnectionId: "erp-3", deviceId: "dev-3", companyGuid: co3.guid, dataset: "vouchers", from: 0, to: 100, asOf: "2026-03-31" } };
    const legitimate = localFor({ tenantId: T2 });
    const taskId = (await legitimate.submit(task)).taskId;
    assert.match((await localFor({ tenantId: T1 }).status(taskId)).error ?? "", /scope_mismatch/);
    const [jobId] = taskId.split(".");
    const forged = (patch: Record<string, unknown>) => `${jobId}.${Buffer.from(JSON.stringify({ kind: task.kind, payload: { ...task.payload, ...patch } })).toString("base64url")}`;
    for (const patch of [{ deviceId: "dev-1" }, { companyGuid: co1.guid }, { erpConnectionId: "erp-1" }, { to: 99 }]) {
      assert.equal((await legitimate.status(forged(patch))).state, "failed");
    }
    assert.equal((await legitimate.status(taskId)).state, "queued");
    assert.equal((await legitimate.status(taskId)).state, "done");
    note("The cursor is checked against both the host business and the exact Bridge-owned task before any result can be read.");
  });

  await check("TZ17", "Zoho documented shapes, grant-preserving refresh, revocation and conservative ID masking", async () => {
    const { maskPayload } = await import("../../lib/research/sensitive");
    const adapter = getAdapter("zoho.books.in");
    const sim = new ZohoBooksSim();
    const account = new ZohoOrgSim("900000000001234", "SYNTHETIC protocol contract");
    sim.addOrg("in", account);
    sim.grant("auth", "in", [account.orgId], readScope);
    const transport = zohoTransport(sim);
    const http = createGuardedHttp(adapter.manifest, transport);
    const token = await adapter.oauth!.exchangeCode({ code: "auth", host: null, redirectUri: "https://research.local/cb", codeVerifier: "fixture-verifier", callback: { kind: "zoho", location: "in", accountsServer: "https://accounts.zoho.in" }, http });
    const ctx = { connection: { id: "fixture", tenantId: T1, externalAccountId: account.orgId, host: null }, credentials: token.credentials, http };
    const req = (dataset: string) => ({ dataset, mode: "full" as const, cursor: null, pageSize: 1, positionKey: "fixture" });
    const profile = await adapter.fetchPage(ctx, req("organization"));
    assert.equal(profile.records[0].completeness, "detail");
    const safeProfile = maskPayload(profile.records[0].payload, adapter.manifest.sensitivePaths, "", adapter.manifest.identifierSemantics) as any;
    assert.match(safeProfile.contact_name, /masked/);
    assert.match(safeProfile.tax_id_value, /masked/);
    assert.equal(safeProfile.organization_id, account.orgId);
    assert.equal((profile.records[0].payload as any).fiscal_year_start_month, "april");
    assert.equal(sim.requests.at(-1)!.path, `/books/v3/organizations/${account.orgId}`);
    assert.equal(sim.requests.at(-1)!.query, "", "profile binds organization in its documented path");
    await assert.rejects(adapter.fetchRecord!(ctx, "organization", "900000000009999"), /must match the bound account/);
    const mismatchedProfile = createGuardedHttp(adapter.manifest, async () => ({ status: 200, headers: {}, bytes: new TextEncoder().encode(JSON.stringify({ code: 0, organization: { ...account.profile, organization_id: "900000000009999" } })) }));
    await assert.rejects(adapter.fetchPage({ ...ctx, http: mismatchedProfile }, req("organization")), /identity does not match/);
    const locations = await adapter.fetchPage(ctx, req("locations"));
    assert.equal(locations.records.length, 2, "documented unpaged list ignores requested page size");
    assert.equal(locations.nextCursor, null);
    const last = sim.requests.at(-1)!;
    assert.deepEqual([...new URLSearchParams(last.query).keys()], ["organization_id"]);
    assert.equal((await adapter.fetchPage(ctx, req("customerpayments"))).records.length, 1, "native customer_payments response key");
    assert.equal((await adapter.fetchPage(ctx, req("vendorcredits"))).records.length, 1, "native vendorcredits response key");
    sim.brokenPageContext = true;
    for (const dataset of ["currencies", "contacts", "customerpayments", "vendorcredits"])
      await assert.rejects(adapter.fetchPage(ctx, req(dataset)), /pagination could not be verified/, dataset);
    sim.brokenPageContext = false;
    const limited = (retryAfter: string) => createGuardedHttp(adapter.manifest, async () => ({ status: 429, headers: { "retry-after": retryAfter }, bytes: new TextEncoder().encode('{"code":44}') }));
    for (const invalid of ["NaN", "-1", "Infinity", "not-a-date", ""])
      await assert.rejects(adapter.fetchPage({ ...ctx, http: limited(invalid) }, req("contacts")), /invalid Retry-After/);
    const future = new Date(Date.now() + 2 * 60 * 60_000).toUTCString();
    await assert.rejects(adapter.fetchPage({ ...ctx, http: limited(future) }, req("contacts")), (error: any) => error.code === "rate_limited" && error.retryAfterMs > 119 * 60_000);
    await assert.rejects(adapter.fetchPage({ ...ctx, http: limited("90000") }, req("contacts")), (error: any) => error.code === "rate_limited" && error.retryAfterMs === 90_000_000, "adapter preserves over-budget waits for the shared worker to fail closed");
    const same = await adapter.refreshCredentials!(ctx);
    assert.equal(same.credentials.refresh_token, token.credentials.refresh_token, "documented access refresh retains its proven refresh grant");
    assert.equal(same.credentials.scope, readScope);
    const rotating = (scope?: string) => createGuardedHttp(adapter.manifest, async (r, limits) => {
      if (r.method === "POST" && new URL(r.url).pathname === "/oauth/v2/token") {
        sim.tokens.set("new-access", { dc: "in", orgs: [account.orgId], scope: scope ?? "" });
        return { status: 200, headers: { "content-type": "application/json" }, bytes: new TextEncoder().encode(JSON.stringify({ access_token: "new-access", refresh_token: "new-refresh", api_domain: "https://www.zohoapis.in", expires_in: 3600, ...(scope === undefined ? {} : { scope }) })) };
      }
      return transport(r, limits);
    });
    await assert.rejects(adapter.refreshCredentials!({ ...ctx, http: rotating() }), /verifiable granted scopes/);
    await assert.rejects(adapter.refreshCredentials!({ ...ctx, http: rotating(`${readScope},ZohoBooks.invoices.CREATE`) }), /write access/);
    assert.equal((await adapter.refreshCredentials!({ ...ctx, http: rotating(readScope) })).credentials.refresh_token, "new-refresh");
    // Updated credentials must still authorize exactly the permanently bound organization.
    const grant = [...sim.refresh.values()][0];
    grant.orgs = [];
    await assert.rejects(adapter.refreshCredentials!(ctx), /does not cover/);
    grant.orgs = [account.orgId];
    await adapter.revoke!(ctx);
    await assert.rejects(adapter.validate(ctx), /authorization is invalid or expired/);
    assert.equal(sim.refresh.size, 0);
    assert.equal([...sim.tokens.values()].filter((g) => g === grant).length, 0, "revoked refresh grant invalidates all issued access tokens");
    const number = "4111111111111111";
    const masked = maskPayload({ invoice_id: number, unrelated_id: number, card_number: number, tax_id: number, account_number: number }, adapter.manifest.sensitivePaths, "", adapter.manifest.identifierSemantics) as any;
    assert.equal(masked.invoice_id, number);
    for (const field of ["unrelated_id", "card_number", "tax_id", "account_number"]) assert.match(masked[field], /masked/);
    note("Official response keys and Locations shape modeled; missing paged termination refused; unchanged refresh grant retains verified proof, rotated grant needs new proof and same selected org; revoked grant removes its access tokens; sensitive names and undeclared IDs remain masked.");
  });

  await check("TZ16", "Bridge-owned SQL queue and authorized device transport", async () => {
    const { createTallyResearchService, checkTallyResearchGrant, tallyResearchRoute } = await import("../../lib/bridge/tally-research-service");
    const disabled = await tallyResearchRoute("worker")(new Request("https://bridge.fixture.invalid/api/bridge/research/tally", { method: "POST", body: "{}" }));
    assert.equal(disabled.status, 404);
    const bridgeDb = await cluster.connect("bridge_tally_research_fixture");
    const businessId = randomUUID(), otherBusiness = randomUUID(), deviceId = randomUUID(), otherDevice = randomUUID(), erpConnectionId = randomUUID();
    const token = randomBytes(32).toString("base64url"), grantId = randomUUID(), approval = "SYNTHETIC-BRIDGE-CONSENT";
    const hash = createHash("sha256").update(token).digest("hex");
    await bridgeDb.query(PLATFORM);
    await bridgeDb.query(`
      create table public.businesses (id uuid primary key);
      create table public.bridge_devices (id uuid primary key, business_id uuid, revoked_at timestamptz, token_version int);
      create table public.erp_connections (id uuid primary key, business_id uuid, device_id uuid, provider text, connection_mode text,
        status text, disconnected_at timestamptz, config jsonb);
      create table public.sync_jobs (id uuid primary key);
      create table public.bridge_financial_outbox (id uuid primary key);
    `);
    await bridgeDb.query(readFileSync(new URL("../../supabase/migrations/20261127200000_bridge_tally_research_reads.sql", import.meta.url), "utf8"));
    await bridgeDb.query("insert into businesses values ($1),($2)", [businessId, otherBusiness]);
    await bridgeDb.query("insert into bridge_devices values ($1,$2,null,1),($3,$2,null,1)", [deviceId, businessId, otherDevice]);
    await bridgeDb.query("insert into erp_connections values ($1,$2,$3,'tally','bridge_local_http','connected',null,$4)", [erpConnectionId, businessId, deviceId, { company: co1.name, companyGuid: co1.guid }]);
    await bridgeDb.query(`insert into bridge_tally_research_grants(id,token_hash,approval_reference,research_tenant_id,researcher_id,business_id,device_id,erp_connection_id,company_guid,expires_at)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,now()+interval '1 hour')`, [grantId, hash, approval, T1, ALICE, businessId, deviceId, erpConnectionId, co1.guid]);
    await owner("update research.tenants set operational_business_id = $1 where id = $2", [businessId, T1]);
    await owner("insert into research.store_meta(key,value) values ('live_authorization',$1) on conflict (key) do update set value = excluded.value", [approval]);

    const rpcDb = await cluster.connect("bridge_tally_research_fixture");
    await rpcDb.query("set role service_role");
    await assert.rejects(rpcDb.query("select token_hash from bridge_tally_research_grants"), /permission denied/);
    const appDb = await cluster.connect("bridge_tally_research_fixture");
    await appDb.query("set role authenticated");
    await assert.rejects(appDb.query("select bridge_tally_research_rpc('poll','{}')"), /permission denied/);
    await assert.rejects(appDb.query("select reply_xml from bridge_tally_research_reads"), /permission denied/);
    await assert.rejects(withActor(webDb, ALICE, (tx) => tx.query("select credential_ciphertext from research.connections")), /permission denied/);
    const service = createTallyResearchService({
      reference: () => approval,
      rpc: async (action, input) => (await rpcDb.query("select bridge_tally_research_rpc($1,$2) as result", [action, input])).rows[0].result,
      checkGrant: (scope, ref) => checkTallyResearchGrant(webDb, scope, ref),
    });
    const device = { id: deviceId, business_id: businessId, token_version: 1 };
    const ref = { erpConnectionId, deviceId, companyGuid: co1.guid };
    const payload = { ...ref, dataset: "vouchers", from: 0, to: 100, asOf: "2026-03-31" };
    const submit = { action: "submit", kind: "tally.read_collection", payload, ref, tenantId: T1, businessId, actorId: ALICE, idempotencyKey: "f".repeat(64) };
    const worker = (input: Record<string, unknown>) => service.worker(`Bearer ${token}`, input);
    const poll = async () => (await service.device(device, { action: "poll" }) as { task: { jobId: string; lease: string } }).task;
    const status = (jobId: string) => worker({ ...submit, action: "status", jobId });
    await assert.rejects(worker({ ...submit, actorId: BOB }), /scope_mismatch/);
    await assert.rejects(worker({ ...submit, tenantId: T2 }), /scope_mismatch/);
    await assert.rejects(worker({ ...submit, businessId: otherBusiness }), /scope_mismatch/);
    await assert.rejects(worker({ ...submit, ref: { ...ref, deviceId: otherDevice }, payload: { ...payload, deviceId: otherDevice } }), /scope_mismatch/);
    await assert.rejects(worker({ ...submit, ref: { ...ref, companyGuid: co2.guid }, payload: { ...payload, companyGuid: co2.guid } }), /scope_mismatch/);
    await assert.rejects(worker({ ...submit, kind: "tally.post_voucher" }), /invalid_request/);
    await assert.rejects(worker({ ...submit, payload: { ...payload, xml: "<TALLYREQUEST>Import</TALLYREQUEST>" } }), /invalid_request/);
    const { jobId } = await worker(submit) as { jobId: string };
    assert.deepEqual(await worker(submit), { jobId });
    assert.equal((await status(jobId) as any).state, "queued");
    assert.equal((await service.device({ ...device, id: otherDevice }, { action: "poll" }) as any).task, null);
    assert.equal((await service.device({ ...device, token_version: 2 }, { action: "poll" }) as any).task, null);
    const first = await poll();
    assert.equal(first.jobId, jobId);
    assert.equal(await poll(), null);
    await assert.rejects(service.device({ ...device, business_id: otherBusiness }, { action: "authorize", ...first }), /scope_mismatch/);
    await bridgeDb.query("update bridge_tally_research_reads set lease_until = now() - interval '1 second' where id = $1", [jobId]);
    const second = await poll();
    assert.notEqual(first.lease, second.lease);
    await assert.rejects(service.device(device, { action: "authorize", ...first }), /scope_mismatch/);
    const issued = await service.device(device, { action: "authorize", ...second }) as { xml: string; companyGuid: string };
    assert.equal(issued.companyGuid, co1.guid);
    assert.match(issued.xml, /<TALLYREQUEST>Export<\/TALLYREQUEST>/);
    assert.match(issued.xml, /\$MasterID &lt;= 100/);
    await assert.rejects(service.device(device, { action: "authorize", ...second }), /scope_mismatch/);
    await service.device(device, { action: "complete", ...second, errorCode: "tally_unavailable" });
    assert.equal((await status(jobId) as any).state, "queued");
    await bridgeDb.query("update bridge_tally_research_reads set available_at = now() where id = $1", [jobId]);
    const third = await poll();
    await service.device(device, { action: "authorize", ...third });
    const encodedXml = Buffer.from(co1.answer(issued.xml)).toString("base64");
    assert.deepEqual(await service.device(device, { action: "complete", ...third, encodedXml }), { ok: true });
    assert.deepEqual(await service.device(device, { action: "complete", ...third, encodedXml }), { ok: true });
    assert.deepEqual(await status(jobId), { state: "done", errorCode: null, encodedXml });
    assert.equal(await worker({ ...submit, action: "status", jobId, payload: { ...payload, to: 99 } }), null);

    const makePending = async (key: string) => {
      await worker({ ...submit, idempotencyKey: key.repeat(64) });
      return poll();
    };
    const malformed = await makePending("a");
    await service.device(device, { action: "authorize", ...malformed });
    await service.device(device, { action: "complete", ...malformed, encodedXml: Buffer.from("<broken>").toString("base64") });
    assert.equal((await status(malformed.jobId) as any).errorCode, "malformed");
    const exhausted = await makePending("c");
    await bridgeDb.query("update bridge_tally_research_reads set attempts = 5, lease_until = now() - interval '1 second' where id = $1", [exhausted.jobId]);
    assert.equal((await status(exhausted.jobId) as any).errorCode, "device_offline");
    assert.deepEqual(await worker({ ...submit, idempotencyKey: "c".repeat(64) }), { jobId: exhausted.jobId });
    const restarted = await poll();
    assert.equal(restarted.jobId, exhausted.jobId);
    assert.notEqual(restarted.lease, exhausted.lease);
    await assert.rejects(service.device(device, { action: "authorize", ...exhausted }), /scope_mismatch/);
    const pending = await makePending("e");
    await owner("update research.grants set revoked_at = now() where tenant_id = $1 and researcher_id = $2", [T1, ALICE]);
    await assert.rejects(service.device(device, { action: "authorize", ...pending }), /scope_mismatch/);
    await assert.rejects(status(jobId), /scope_mismatch/);
    await owner("update research.grants set revoked_at = null where tenant_id = $1 and researcher_id = $2", [T1, ALICE]);
    const { jobId: otherActorJob } = await worker({ ...submit, actorId: CAROL, idempotencyKey: "d".repeat(64) }) as { jobId: string };
    assert.equal(await status(otherActorJob), null, "the same grant cannot expose a different requester's job");
    const requesterLease = await poll();
    assert.equal(requesterLease.jobId, otherActorJob);
    await owner("update research.grants set revoked_at = now() where tenant_id = $1 and researcher_id = $2", [T1, CAROL]);
    await assert.rejects(service.device(device, { action: "authorize", ...requesterLease }), /scope_mismatch/);
    await owner("update research.grants set revoked_at = null where tenant_id = $1 and researcher_id = $2", [T1, CAROL]);
    const changed = await makePending("b");
    await bridgeDb.query("update erp_connections set config = jsonb_set(config, '{companyGuid}', to_jsonb($2::text)) where id = $1", [erpConnectionId, co2.guid]);
    await assert.rejects(service.device(device, { action: "authorize", ...changed }), /scope_mismatch/);
    await bridgeDb.query("update bridge_tally_research_grants set revoked_at = now() where id = $1", [grantId]);
    await rpcDb.query("select bridge_tally_research_prune()");
    assert.equal((await bridgeDb.query("select count(*)::int as n from bridge_tally_research_reads")).rows[0].n, 0);
    for (const table of ["sync_jobs", "bridge_financial_outbox"]) assert.equal((await bridgeDb.query(`select count(*)::int as n from ${table}`)).rows[0].n, 0);
    note("Real PostgreSQL migration and Bridge service, synthetic device, separate research web and worker roles. Scoped access, revocation, stale attempts, binding, offline recovery, malformed reply and retention exercised.");
  });

} finally {
  await Promise.all([db.end(), webDb.end(), workerDb.end()]).catch(() => undefined);
  await cluster.stop();
  const dir = join(process.cwd(), "docs/integrations/research/tally-zoho/evidence");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "acceptance.json"), JSON.stringify({ ran_at: new Date().toISOString(), synthetic: true, results }, null, 2) + "\n");
  if (experimentEvidence) writeFileSync(join(dir, "experiments.json"), JSON.stringify({ ran_at: new Date().toISOString(), ...(experimentEvidence as object) }, null, 2) + "\n");
  const failed = results.filter((r) => r.status !== "PASS");
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exitCode = failed.length ? 1 : 0;
}

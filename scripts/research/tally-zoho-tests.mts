/**
 * INT-RESEARCH-04 Tally and Zoho Books research adapter tests. SYNTHETIC providers, throwaway PostgreSQL 17.
 *   npm run test:research:tally-zoho
 * Writes docs/integrations/research/tally-zoho/evidence/{acceptance,experiments}.json.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { startCluster } from "../security-pg17-harness";

delete process.env.RESEARCH_CREDENTIAL_KEY;
process.env.RESEARCH_FIXTURE_TESTING = "1";
process.env.ZOHO_RESEARCH_CLIENT_ID = "synthetic-research-client";
process.env.ZOHO_RESEARCH_CLIENT_SECRET = "synthetic-research-secret";
for (const k of ["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_DB_URL", "DATABASE_URL"]) delete process.env[k];

const { createResearchPool, migrate, withActor, assertLoginRole } = await import("../../lib/research/db");
await import("../../lib/research/adapters/index");
const { enqueueRun, workOnce } = await import("../../lib/research/engine");
const { connectWithCredentials, beginOAuth, completeOAuth, fetchProviderDocument, checkHealth, useWorkerPool: setWorkerPool } = await import("../../lib/research/testing");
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
const { seal, open, connectionBinding } = await import("../../lib/research/sealing");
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
const urlFor = (user: string) => `postgresql://${user}@127.0.0.1:${cluster.port}/research_tally_zoho`;
const ownerDb = createResearchPool(urlFor("postgres"), 4);
const db = createResearchPool(urlFor("research_web"), 12);
const workerDb = createResearchPool(urlFor("research_collector"), 12);
setWorkerPool(workerDb);
const owner = (sql: string, p: unknown[] = []) => ownerDb.query(sql, p);
const one = async (sql: string, p: unknown[] = []) => (await owner(sql, p)).rows[0];
let experimentEvidence: unknown = null;

try {
  await migrate(ownerDb, { fixtureOnly: true });
  await assertLoginRole(db, "web"); await assertLoginRole(workerDb, "worker");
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
    const { run } = await enqueueRun(db, actor, { connectionId: conn, dataset, mode, ...extra });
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
    const { state, url } = await beginOAuth(db, actor, { tenantId, provider, redirectUri: "https://research.local/cb" });
    note(`authorize URL scopes: ${new URL(url).searchParams.get("scope")?.split(",").length} READ scopes`);
    return completeOAuth(db, actor, { state, code }, zt);
  };
  let tallyConn = "", zohoConn = "";

  await check("TZ01", "Contract kit: Tally (local connector) and every Zoho data-centre adapter", async () => {
    const k = await runAdapterContract(tallyResearch, { transport: zt, credentials: tallyCreds("erp-1", "dev-1", co1.guid), local: localFor({ tenantId: T1 }), maxPages: 200, maxPendingPolls: 200, sourceFile: join(process.cwd(), "lib/research/adapters/tally.ts") });
    assert.deepEqual(k.failures, []);
    let zohoChecks = 0;
    for (const dc of Object.keys(ZOHO_DATA_CENTRES) as Array<keyof typeof ZOHO_DATA_CENTRES>) {
      const kit = new ZohoBooksSim(), org = new ZohoOrgSim(`60000000000000${Object.keys(ZOHO_DATA_CENTRES).indexOf(dc) + 1}`, `SYNTHETIC ${dc} contract organization`);
      kit.addOrg(dc, org); kit.tokens.set(`kit-token-${dc}`, { dc, orgs: [org.orgId], scope: readScope });
      const report = await runAdapterContract(getAdapter(`zoho.books.${dc}`), { transport: zohoTransport(kit), credentials: { access_token: `kit-token-${dc}`, scope: readScope }, maxPages: 50, sourceFile: join(process.cwd(), "lib/research/adapters/zoho.ts") });
      assert.deepEqual(report.failures, [], `zoho.books.${dc}`);
      zohoChecks += report.checks.length;
    }
    note(`tally: ${k.checks.length} checks; all ${Object.keys(ZOHO_DATA_CENTRES).length} Zoho data-centre adapters pass ${zohoChecks} full contract checks`);
  });

  await check("TZ02", "Tally connect and full collection preserves native nested allocations, identifiers and decimals", async () => {
    const c = await connectWithCredentials(db, ALICE, { tenantId: T1, provider: "tally.bridge", credentials: tallyCreds("erp-1", "dev-1", co1.guid) }, zt, localFor({ tenantId: T1 }));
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
    await assert.rejects(connectWithCredentials(db, ALICE, { tenantId: T1, provider: "tally.bridge", credentials: tallyCreds("erp-3", "dev-3", co3.guid) }, zt, localFor({ tenantId: T1 })), /rejected/);
    // Device or company GUID that does not match the Bridge record.
    await assert.rejects(connectWithCredentials(db, ALICE, { tenantId: T1, provider: "tally.bridge", credentials: tallyCreds("erp-1", "dev-2", co1.guid) }, zt, localFor({ tenantId: T1 })), /rejected/);
    await assert.rejects(connectWithCredentials(db, ALICE, { tenantId: T1, provider: "tally.bridge", credentials: tallyCreds("erp-1", "dev-1", co2.guid) }, zt, localFor({ tenantId: T1 })), /rejected/);
    assert.equal(bridge.plansSeen.length, plans0, "no read reached Bridge for a mismatched scope");
    const base = { asOf: "2026-03-31", dataset: "units", from: 0, to: 0 };
    await assert.rejects(localFor({ tenantId: T1 }).submit({ kind: "tally.read_summary", idempotencyKey: "a", payload: { ...base, erpConnectionId: "erp-3", deviceId: "dev-3", companyGuid: co3.guid } }), /business/);
    await assert.rejects(localFor({ tenantId: T1 }).submit({ kind: "tally.read_summary", idempotencyKey: "b", payload: { ...base, erpConnectionId: "erp-1", deviceId: "dev-2", companyGuid: co1.guid } }), /device/);
    await assert.rejects(localFor({ tenantId: T1 }).submit({ kind: "tally.read_summary", idempotencyKey: "c", payload: { ...base, erpConnectionId: "erp-1", deviceId: "dev-1", companyGuid: co2.guid } }), /company GUID/);
    // The device has a different company open: the device refuses, nothing is read.
    bridge.loaded.set("dev-1", co2);
    const { run } = await enqueueRun(db, ALICE, { connectionId: tallyConn, dataset: "ledgers", mode: "full" });
    const st = await finish(run.id);
    bridge.loaded.set("dev-1", co1);
    assert.equal(st.status, "authorization_required");
    assert.equal((await one("select status from research.connections where id = $1", [tallyConn])).status, "authorization_required");
    // Reauthorize (same credentials, company loaded again) and continue.
    await connectWithCredentials(db, ALICE, { tenantId: T1, provider: "tally.bridge", credentials: tallyCreds("erp-1", "dev-1", co1.guid) }, zt, localFor({ tenantId: T1 }));
    // A second company of the same business is a separate account with separate records, even with identical voucher GUID patterns.
    const c2 = await connectWithCredentials(db, ALICE, { tenantId: T1, provider: "tally.bridge", credentials: tallyCreds("erp-2", "dev-2", co2.guid) }, zt, localFor({ tenantId: T1 }));
    assert.notEqual(c2.connection.id, tallyConn);
    assert.equal((await collect(ALICE, c2.connection.id, "vouchers")).status, "completed");
    const dup = await one(`select count(*)::int n from research.source_records where external_id = 'syn-vch-pur-001'`);
    assert.equal(dup.n, 2, "same native GUID in two companies → two records");
    // Bob (other business) connects his own company; cannot see Alice's.
    const cb = await connectWithCredentials(db, BOB, { tenantId: T2, provider: "tally.bridge", credentials: tallyCreds("erp-3", "dev-3", co3.guid) }, zt, localFor({ tenantId: T2 }));
    assert.ok(cb.connection.id);
    await assert.rejects(svc.listRecords(db, BOB, await dsId(tallyConn, "vouchers"), {}), /Not authorized/);
    note("cross-business ERP connection, wrong device, wrong company GUID refused before any device call; device with another company open → authorization_required; second company separate; Bob cannot read Alice's records");
  });

  await check("TZ04", "Asynchronous Bridge reads: pending, crash/resume, idempotent tasks", async () => {
    bridge.polls = 3;
    const before = bridge.jobs.size;
    const { run } = await enqueueRun(db, ALICE, { connectionId: tallyConn, dataset: "ledgers", mode: "full" });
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
    const rogue = await one("select * from research.connections where provider = 'tally.rogue'");
    const source = await one("select * from research.connections where id = $1", [tallyConn]);
    // The fixture owner rebinds its synthetic envelope so this regression reaches
    // the task guard. A copied revision-3 envelope would fail earlier and could
    // conceal a broken task allowlist behind a credential_unreadable result.
    await owner("update research.connections set credential_ciphertext = $2 where id = $1", [rogue.id, seal(open(source.credential_ciphertext, connectionBinding(source)), connectionBinding(rogue))]);
    const r = await collect(ALICE, rogue.id, "ledgers");
    assert.equal(r.status, "failed");
    assert.ok(r.issues.some((issue: { code: string }) => issue.code === "mutation_blocked"), "the undeclared write task is rejected by the worker guard");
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
    const { run } = await enqueueRun(db, ALICE, { connectionId: tallyConn, dataset: "units", mode: "full" });
    for (let i = 0; i < 4; i++) { await workOnce(W as any); await owner("update research.import_runs set next_attempt_at = now() where id = $1 and status = 'queued'", [run.id]); }
    const off = await runOf(run.id);
    assert.ok(off.issues.some((i: any) => i.code === "provider_retry_deferred" && i.reason === "transient"), "offline device → transient retry");
    bridge.fault = null;
    assert.equal((await finish(run.id)).status, "completed");
    assert.equal((await one("select last_complete_run_id from research.datasets where id = $1", [await dsId(tallyConn, "vouchers")])).last_complete_run_id, split.id);
    void complete;
    note("oversized windows halved until they fit (all vouchers read); malformed XML, LINEERROR and unsplittable oversize fail the run without advancing evidence; offline device retried, then completed");
  });

  await check("TZ07", "Source changes during a scan are detected; edits, deletions and backdating are evidence", async () => {
    const vds = await dsId(tallyConn, "vouchers");
    const before = (await one("select last_complete_run_id from research.datasets where id = $1", [vds])).last_complete_run_id;
    let touched = false;
    const { run } = await enqueueRun(db, ALICE, { connectionId: tallyConn, dataset: "vouchers", mode: "full" });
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
    // Several authenticated organizations require an explicit worker-backed choice.
    zoho.grant("c-multi", "in", [orgA.orgId, orgB.orgId], readScope);
    const multi = await zohoConnect(ALICE, T1, "zoho.books.in", "c-multi");
    assert.equal(multi.status, "account_selection_required");
    assert.deepEqual(multi.accountSelection.choices.map((choice: { externalAccountId: string }) => choice.externalAccountId).sort(), [orgA.orgId, orgB.orgId].sort());
    assert.equal((await one("select count(*)::int n from research.connections where provider like 'zoho.%'")).n, 1, "no organization was silently selected");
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
    const grants = [...new Set([...zoho.tokens.values()].filter((v) => v.dc === "in" && v.orgs.length === 1 && v.orgs[0] === orgA.orgId))];
    for (const g of grants) g.orgs = [orgB.orgId];
    const h = await checkHealth(db, ALICE, zohoConn, zt);
    for (const g of grants) g.orgs = [orgA.orgId];
    assert.equal(h.ok, false);
    await owner("update research.connections set status = 'active' where id = $1", [zohoConn]);
    note("cross-DC code and api_domain refused; multi-org grant requires explicit authenticated account choice; CREATE/DELETE/full-access grants refused and nothing stored; India client cannot reach .com, undeclared query names, POST or email endpoints; lost organization access flagged by health check");
  });

  await check("TZ09", "Zoho collection: pagination, rate limits, retries, expired credentials, ranges", async () => {
    for (const d of getAdapter("zoho.books.in").manifest.datasets.map((x) => x.key)) {
      const r = await collect(ALICE, zohoConn, d, "full", {}, { transport: zt, pageSize: 2 });
      assert.equal(r.status, "completed", `${d}: ${r.error} ${JSON.stringify(r.issues)}`);
    }
    const inv = await runOf((await one("select last_run_id from research.datasets where id = $1", [await dsId(zohoConn, "invoices")])).last_run_id);
    assert.equal(inv.pages, 3, "5 invoices at 2 per page");
    zoho.rateLimitNext = 3;
    assert.equal((await collect(ALICE, zohoConn, "contacts", "full", {}, { transport: zt })).status, "completed");
    zoho.dailyLimitNext = 50;
    const daily = await collect(ALICE, zohoConn, "contacts", "full", {}, { transport: zt });
    zoho.dailyLimitNext = 0;
    assert.equal(daily.status, "interrupted");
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
    await assert.rejects(enqueueRun(db, ALICE, { connectionId: zohoConn, dataset: "invoices", mode: "incremental" }), /does not support incremental/);
    note("all 20 Zoho datasets collected with page_context pagination; per-minute 429 retried; daily limit → interrupted; expired token refreshed; revoked → authorization_required; missing page_context → failed; date range returned the 3 invoices in range; incremental refused (not documented)");
  });

  await check("TZ10", "Zoho partial vs detail records, edits and voids", async () => {
    const ds = await dsId(zohoConn, "invoices");
    const ids = (await owner("select external_id from research.source_records where dataset_id = $1 order by external_id", [ds])).rows.map((r) => r.external_id);
    for (const key of ["invoices", "customerpayments", "creditnotes", "items"]) {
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
    const a = await fetchProviderDocument(db, ALICE, bill, zt);
    const p = await fetchProviderDocument(db, ALICE, inv, zt);
    assert.equal(a!.sha256, createHash("sha256").update(syntheticAttachment("jpeg", "4600000000009001")).digest("hex"));
    assert.equal(p!.sha256, createHash("sha256").update(syntheticAttachment("pdf", "4600000000005001")).digest("hex"));
    const expense = (await one(`select id from research.source_records where external_id = '460000000001101'`)).id;
    const receipt = await fetchProviderDocument(db, ALICE, expense, zt);
    assert.equal(receipt!.sha256, createHash("sha256").update(syntheticAttachment("jpeg", "460000000001101")).digest("hex"));
    const receiptBytes = await svc.downloadDocument(db, ALICE, receipt!.documentId);
    assert.equal(Buffer.compare(Buffer.from(receiptBytes.content), syntheticAttachment("jpeg", "460000000001101")), 0);
    const docs = await svc.listDocuments(db, ALICE, T1);
    assert.ok(docs.some((d: any) => d.filename.endsWith("-original-attachment.jpg") && d.media_type === "image/jpeg"));
    assert.ok(docs.some((d: any) => d.filename.endsWith("-provider-generated.pdf")));
    const dl = await svc.downloadDocument(db, ALICE, a!.documentId);
    assert.ok(Buffer.compare(Buffer.from(dl.content), syntheticAttachment("jpeg", "4600000000009001")) === 0);
    const noAttachment = (await one(`select id from research.source_records where external_id = '4600000000009002'`)).id;
    assert.equal(await fetchProviderDocument(db, ALICE, noAttachment, zt), null);
    const corrupt: typeof zt = async (req, l) => { const r = await zt(req, l); return req.url.includes("/attachment") ? { ...r, bytes: new Uint8Array([...r.bytes].map((b, i) => (i === 3 ? b ^ 1 : b))) } : r; };
    await owner("delete from research.audit_events where false");
    await assert.rejects(fetchProviderDocument(db, ALICE, bill, corrupt), /checksum/);
    note("supplier bill attachment (JPEG, original evidence) and invoice PDF (provider-generated) stored byte-identical with sha256; download identical; missing attachment → none; corrupted bytes rejected by provider checksum");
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

} finally {
  setWorkerPool(null);
  await Promise.all([db.end(), workerDb.end(), ownerDb.end()]);
  await cluster.stop();
  const dir = join(process.cwd(), "docs/integrations/research/tally-zoho/evidence");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "acceptance.json"), JSON.stringify({ ran_at: new Date().toISOString(), synthetic: true, results }, null, 2) + "\n");
  if (experimentEvidence) writeFileSync(join(dir, "experiments.json"), JSON.stringify({ ran_at: new Date().toISOString(), ...(experimentEvidence as object) }, null, 2) + "\n");
  const failed = results.filter((r) => r.status !== "PASS");
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exitCode = failed.length ? 1 : 0;
}

/** Regression: unchanged native payloads retain changed attribution/API/source context on immutable observations. */
import assert from "node:assert/strict";
import { startCluster } from "../security-pg17-harness";
import type { ResearchAdapter } from "../../lib/research/contract";
const { generateSealingKeyPair } = await import("../../lib/research/sealing");
const key = generateSealingKeyPair();
process.env.RESEARCH_CREDENTIAL_PUBLIC_KEY = key.publicKey;
process.env.RESEARCH_CREDENTIAL_PRIVATE_KEYS = key.privateKey;
for (const name of ["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_DB_URL", "DATABASE_URL"]) delete process.env[name];
const { createResearchPool, migrate, assertLoginRole } = await import("../../lib/research/db");
const { registerAdapter } = await import("../../lib/research/registry");
const { RawNumber } = await import("../../lib/research/json");
const { RESEARCH_CONTRACT_VERSION } = await import("../../lib/research/contract");
const { requestConnect, operationStatus } = await import("../../lib/research/connections");
const { drainOps } = await import("../../lib/research/operations");
const { enqueueRun, workOnce } = await import("../../lib/research/engine");
const { recordDetail, versionDetail, comparisonDetail } = await import("../../lib/research/service");
const { runComparison } = await import("../../lib/research/compare");
let attribution = "7d_click", api = "v22", source = "report-generated-1", amount = "100.00", repeatContexts = false;
const adapter: ResearchAdapter = {
  manifest: {
    id: "synthetic.observation-provenance", displayName: "SYNTHETIC provenance reports", adapterVersion: "1", contractVersion: RESEARCH_CONTRACT_VERSION, synthetic: true, kind: "api",
    auth: { method: "api_key", requiredPermissions: [], readOnlyCredentials: "yes", credentialFields: ["api_key"] },
    endpoints: [{ host: "observation.fixture.test", method: "GET", path: "/reports" }], rateLimit: { requestsPerSecond: 1000, maxRetries: 0, baseBackoffMs: 1 },
    capabilities: { oauth: false, fetchRecord: false, documents: false, health: false, revoke: false, discoverDatasets: false },
    datasets: ["reports", "other_reports"].map((key) => ({ key, label: key, objectTypes: ["report"], identity: { field: "id", semantics: "Synthetic report identity", scope: "account" }, pagination: { kind: "cursor", maxPageSize: 1, reportsTotal: false }, history: { available: true, note: "Synthetic" }, incremental: { supported: false, note: "Synthetic full scans" }, deletion: { semantics: "unknown", note: "No deletion inference" }, listCompleteness: "detail", consistency: "none" })),
    sensitivePaths: [], limitations: ["Synthetic fixture, no real provider"],
  },
  validate: async () => ({ externalAccountId: "SYNTHETIC-OBSERVATION-ACCOUNT", displayName: "SYNTHETIC attribution merchant", grantedPermissions: [] }),
  fetchPage: async (_ctx, req) => ({ records: [{ objectType: "report", externalId: "native-report-1", completeness: "detail", payload: { id: "SYN-REPORT-1", amount },
    provenance: { effective_attribution_windows: [req.cursor === null ? attribution : "1d_view"], contact_email: "synthetic.context@example.test", exact_context_count: new RawNumber("12345678901234567890") },
    sourceVersion: source, sourceUpdatedAt: source.endsWith("1") ? "2026-11-01T00:00:00Z" : "2026-11-02T00:00:00Z" }],
    nextCursor: repeatContexts && req.cursor === null ? 1 : null, apiVersion: api }),
};
registerAdapter(adapter);
let checks = 0;
const check = async (name: string, fn: () => Promise<void>) => { await fn(); checks++; console.log(`PASS OP${String(checks).padStart(2, "0")} ${name}`); };
const cluster = await startCluster("research_observation_provenance");
if (typeof cluster === "string") throw new Error(`BLOCKED: ${cluster}`);
const url = (login: string) => `postgresql://${login}@127.0.0.1:${cluster.port}/research_observation_provenance`;
const owner = createResearchPool(url("postgres")), web = createResearchPool(url("research_web")), worker = createResearchPool(url("research_collector"));
const one = async (sql: string, params: unknown[] = []) => (await owner.query(sql, params)).rows[0];
try {
  await migrate(owner, { fixtureOnly: true });
  await assertLoginRole(web, "web"); await assertLoginRole(worker, "worker");
  const actor = (await one("insert into research.researchers(external_user_id,display_name) values ('synthetic-provenance','SYNTHETIC provenance researcher') returning id")).id;
  const tenant = (await one("insert into research.tenants(label,consent_reference,consent_recorded_at) values ('SYNTHETIC attribution merchant','SYNTHETIC-CONSENT-ONLY',now()) returning id")).id;
  await owner.query("insert into research.grants(researcher_id,tenant_id,scopes,granted_by,reason) values ($1,$2,$3,'test','Synthetic provenance test')", [actor,tenant,["read","import","manage","export"]]);
  const pending = await requestConnect(web, actor, { tenantId: tenant, provider: adapter.manifest.id, credentials: { api_key: "SYNTHETIC-ONLY" } });
  await drainOps({ db: worker, workerId: "provenance-ops" });
  const op = await operationStatus(web, actor, pending.operation);
  assert.equal(op.status, "succeeded");
  const conn = (op.result as any).connection.id;
  const collect = async (dataset = "reports") => {
    const { run } = await enqueueRun(web, actor, { connectionId: conn, dataset, mode: "full" });
    await workOnce({ db: worker, workerId: "provenance-worker" });
    const result = await one("select * from research.import_runs where id=$1",[run.id]);
    assert.equal(result.status,"completed");
    return result;
  };
  const initial = await collect();
  const record = await one("select id,current_version_id from research.source_records where dataset_id=$1",[initial.dataset_id]);
  const initialVersion = await one("select * from research.record_versions where id=$1",[record.current_version_id]);
  const second = await collect("other_reports");
  const comparison = await runComparison(web, actor, { left: { datasetId: initial.dataset_id,keyPath:"id" },right: { datasetId:second.dataset_id,keyPath:"id" },normalize:[],fields:[{left:"amount",right:"amount"}],basis:"last_complete_run" });

  await check("Payload-identical later imports retain each changed attribution/API/source context without inventing content versions", async () => {
    attribution="1d_click";api="v23";source="report-generated-2";
    const run = await collect();
    assert.equal(run.versions_created,0);
    const versions = await one("select count(*)::int n from research.record_versions where record_id=$1",[record.id]);
    assert.equal(versions.n,1);
    const observations = (await owner.query("select provenance,api_version,source_version,source_updated_at,metadata_state from research.record_observations where record_id=$1 order by id",[record.id])).rows;
    assert.equal(observations.length,2);
    assert.deepEqual(observations.map(x=>x.provenance.effective_attribution_windows[0]),["7d_click","1d_click"]);
    assert.deepEqual(observations.map(x=>x.api_version),["v22","v23"]);
    assert.deepEqual(observations.map(x=>x.source_version),["report-generated-1","report-generated-2"]);
    assert.notEqual(String(observations[0].source_updated_at),String(observations[1].source_updated_at));
    assert.ok(observations.every(x=>x.metadata_state==="captured"));
    assert.ok(observations.every(x=>x.provenance.exact_context_count.source==="12345678901234567890"), "provenance retains exact numeric text");
    const unchanged = await one("select * from research.record_versions where id=$1",[record.current_version_id]);
    assert.equal(unchanged.api_version,initialVersion.api_version);
    assert.deepEqual(unchanged.provenance,initialVersion.provenance,"original immutable version metadata remains intact");
  });
  await check("Different provenance within one run survives while exact repeated observations deduplicate", async () => {
    repeatContexts=true;
    const run=await collect();
    assert.equal(run.versions_created,0);
    assert.equal((await one("select count(*)::int n from research.record_observations where record_id=$1 and run_id=$2",[record.id,run.id])).n,2);
    repeatContexts=false;
    const fixed = adapter.fetchPage;
    adapter.fetchPage=async (ctx,req)=>{ const page=await fixed(ctx,req); return {...page,records:[...page.records,...page.records]}; };
    adapter.manifest.datasets[0].pagination.maxPageSize=2;
    const duplicate=await collect();
    adapter.fetchPage=fixed;
    assert.equal((await one("select count(*)::int n from research.record_observations where record_id=$1 and run_id=$2",[record.id,duplicate.id])).n,1);
  });
  await check("Observation metadata is immutable and remains tenant-scoped", async () => {
    await assert.rejects(owner.query("update research.record_observations set provenance='{}'::jsonb where record_id=$1",[record.id]), /immutable/);
    await assert.rejects(owner.query("delete from research.record_observations where record_id=$1",[record.id]), /immutable/);
    const stranger=(await one("insert into research.researchers(external_user_id,display_name) values ('synthetic-provenance-stranger','SYNTHETIC unrelated researcher') returning id")).id;
    await assert.rejects(recordDetail(web,stranger,record.id), {code:"access_denied"});
  });
  await check("Explorer exposes captured observation context with sensitive provenance masked", async () => {
    const detail=await recordDetail(web,actor,record.id);
    assert.ok(detail.observation_history.length>=4);
    assert.equal(detail.observation_history_truncated,false);
    assert.ok(detail.observation_history.every((x:any)=>/masked/.test(x.provenance.contact_email)));
    assert.ok(detail.observation_history.some((x:any)=>x.provenance.effective_attribution_windows[0]==="1d_view"));
    const pinned=await versionDetail(web,actor,record.current_version_id);
    assert.equal(pinned.observation_history.length,detail.observation_history.length);
  });
  await check("Historical comparisons remain pinned to their original content versions after later content and context changes", async () => {
    amount="125.00";source="report-generated-3";attribution="28d_click";
    await collect();
    const now=await one("select current_version_id from research.source_records where id=$1",[record.id]);
    assert.notEqual(now.current_version_id,record.current_version_id);
    const result=await comparisonDetail(web,actor,comparison.id,{});
    assert.equal(result.rows.length,1);
    assert.deepEqual(result.rows[0].left_version_ids,[record.current_version_id]);
    assert.equal(result.rows[0].discrepancies,null);
    assert.equal((await versionDetail(web,actor,result.rows[0].left_version_ids[0])).payload.amount,"100.00");
  });
  console.log(`${checks}/${checks} observation provenance checks PASS`);
} finally { await Promise.all([owner.end(),web.end(),worker.end()]);await cluster.stop(); }

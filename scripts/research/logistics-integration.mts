/** Fixture-only end-to-end verification using the existing research store and services. */
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { startCluster } from "../security-pg17-harness";
import { shiprocket, SHIPROCKET_HOST } from "../../lib/research/adapters/shiprocket";
import { delhivery, DELHIVERY_HOST } from "../../lib/research/adapters/delhivery";
import { shiprocketFixtureCredentials, shiprocketFixtureTransport } from "./shiprocket-fixtures";
import { delhiveryCredentialsA, delhiveryCredentialsB, DelhiveryFixture } from "./delhivery-fixtures";
import type { Transport } from "../../lib/research/http";

// Never inherit an operational database or hosted application configuration.
for (const k of ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_DB_URL", "DATABASE_URL", "NEXT_PUBLIC_OPERATIONAL_BACKEND"]) delete process.env[k];
process.env.RESEARCH_CREDENTIAL_KEY = randomBytes(32).toString("base64");
const { createResearchPool, migrate, verifyStore, withActor } = await import("../../lib/research/db");
await import("../../lib/research/adapters/index");
const { connectWithCredentials } = await import("../../lib/research/connections");
const { enqueueRun, workOnce, retryRun } = await import("../../lib/research/engine");
const svc = await import("../../lib/research/service");
const { computeProfile } = await import("../../lib/research/profile");
const { runComparison } = await import("../../lib/research/compare");
const { ingestFile } = await import("../../lib/research/files/ingest");
const { canonicalJson } = await import("../../lib/research/json");

const cluster = await startCluster("logistics_fixtures");
if (typeof cluster === "string") throw new Error(cluster);
const url = `postgresql://postgres@127.0.0.1:${cluster.port}/logistics_fixtures`;
const db = createResearchPool(url);
const one = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows[0];
const evidence: Array<{ check: string; status: "PASS"; detail: unknown }> = [];
const passed = (check: string, detail: unknown) => { evidence.push({ check, status: "PASS", detail }); console.log(`PASS ${check}`); };
const dv = new DelhiveryFixture();
const sr = shiprocketFixtureTransport();
const requests: Array<{ host: string; method: string; path: string }> = [];
const transport: Transport = (req, limits) => {
  const u = new URL(req.url);
  requests.push({ host: u.hostname, method: req.method ?? "GET", path: u.pathname });
  if (u.hostname === SHIPROCKET_HOST) return sr(req, limits);
  if (u.hostname === DELHIVERY_HOST) return dv.transport(req, limits);
  throw new Error("No network fallback is permitted in logistics fixtures");
};

let server: ReturnType<typeof spawn> | undefined;
try {
  await migrate(db); await verifyStore(db);
  const alice = (await one("insert into research.researchers(external_user_id,display_name) values ('user-alice','Logistics fixture researcher') returning id")).id;
  const bob = (await one("insert into research.researchers(external_user_id,display_name) values ('user-bob','Second fixture merchant researcher') returning id")).id;
  await one("insert into research.researchers(external_user_id,display_name) values ('user-nobody','No logistics grants') returning id");
  const t1 = (await one("insert into research.tenants(label,consent_reference,consent_recorded_at) values ('SYNTHETIC logistics merchant A','SYNTHETIC-INT-RESEARCH-06-A',now()) returning id")).id;
  const t2 = (await one("insert into research.tenants(label,consent_reference,consent_recorded_at) values ('SYNTHETIC logistics merchant B','SYNTHETIC-INT-RESEARCH-06-B',now()) returning id")).id;
  for (const [actor, tenant] of [[alice, t1], [bob, t2]]) await db.query("insert into research.grants(researcher_id,tenant_id,scopes,granted_by,reason) values ($1,$2,$3,'logistics-fixture-harness','synthetic only')", [actor, tenant, ["read", "import", "export", "manage", "delete"]]);
  const a = await connectWithCredentials(db, alice, { tenantId: t1, provider: shiprocket.manifest.id, credentials: shiprocketFixtureCredentials("A") }, transport);
  const b = await connectWithCredentials(db, bob, { tenantId: t2, provider: shiprocket.manifest.id, credentials: shiprocketFixtureCredentials("B") }, transport);
  const da = await connectWithCredentials(db, alice, { tenantId: t1, provider: delhivery.manifest.id, credentials: delhiveryCredentialsA }, transport);
  const dbb = await connectWithCredentials(db, bob, { tenantId: t2, provider: delhivery.manifest.id, credentials: delhiveryCredentialsB }, transport);
  passed("L01 Shared encrypted connections bind separate merchants/accounts", { providers: 2, merchants: 2, accounts: 4 });
  const worker = { db, workerId: "logistics-fixture-worker", transport, sleep: async () => undefined, pageSize: 2, leaseSeconds: 30 };
  const run = async (actor: string, connection: string, dataset: string, pageSize = 2) => {
    const { run: queued } = await enqueueRun(db, actor, { connectionId: connection, dataset, mode: "full" });
    await workOnce({ ...worker, pageSize });
    const result = await one("select * from research.import_runs where id=$1", [queued.id]);
    assert.equal(result.status, "completed", `${dataset}: ${result.error ?? canonicalJson(result.issues)}`);
    return result;
  };
  for (const d of shiprocket.manifest.datasets) await run(alice, a.connection.id, d.key, d.key === "channels" ? 50 : 2);
  await run(bob, b.connection.id, "shipments");
  await run(alice, da.connection.id, "known_awb_tracking");
  await run(bob, dbb.connection.id, "known_awb_tracking");
  passed("L02 All declared datasets collect through shared engine", { shiprocket: shiprocket.manifest.datasets.map(d => d.key), delhivery: ["known_awb_tracking"] });
  const ds = async (connection: string, key: string) => (await one("select id from research.datasets where connection_id=$1 and dataset_key=$2", [connection, key])).id;
  const shipDs = await ds(a.connection.id, "shipments"), delDs = await ds(da.connection.id, "known_awb_tracking");
  const prior = await one("select count(*)::int n from research.record_versions");
  const repeat = await run(alice, a.connection.id, "shipments");
  assert.equal(repeat.versions_created, 0);
  assert.equal((await one("select count(*)::int n from research.record_versions")).n, prior.n);
  passed("L03 Unchanged provider replay preserves immutable versions", { newVersions: repeat.versions_created });
  const ids = (await db.query("select tenant_id,connection_id,external_id from research.source_records where external_id in ('9007199254740993','1234567890123')")).rows;
  assert.equal(new Set(ids.map(r => r.tenant_id)).size, 2);
  assert.ok(ids.filter(r => r.external_id === "1234567890123").length === 2);
  await assert.rejects(svc.listRecords(db, bob, shipDs, {}), /authorized/i);
  const forbidden = await withActor(db, bob, tx => tx.query("select id from research.source_records where dataset_id=$1", [shipDs]));
  assert.equal(forbidden.rows.length, 0);
  passed("L04 Reused AWB and large shipment ID remain isolated by merchant", { scopedRows: ids.length, crossMerchantRows: forbidden.rows.length });
  const list = await svc.listRecords(db, alice, shipDs, {});
  assert.ok(JSON.stringify(list).includes("‹masked"));
  assert.ok(!JSON.stringify(list).includes("customer@example.test"));
  const firstRec = (await one("select id from research.source_records where dataset_id=$1 and external_id='9007199254740993'", [shipDs])).id;
  await assert.rejects(svc.recordDetail(db, alice, firstRec, { unmask: true }), /sensitive/i);
  passed("L05 Existing Explorer services mask logistics personal data", { sensitiveScope: false, masked: true });
  const trackDs = await ds(a.connection.id, "tracking");
  const track = await one("select v.payload from research.source_records r join research.record_versions v on v.id=r.current_version_id where r.dataset_id=$1 and r.external_id='9007199254740993'", [trackDs]);
  assert.equal(track.payload.tracking_data.shipment_track_activities.length, 4);
  const dd = await one("select v.payload from research.source_records r join research.record_versions v on v.id=r.current_version_id where r.dataset_id=$1 and r.external_id='1234567890123'", [delDs]);
  assert.equal(dd.payload.Shipment.Scans.length, 5);
  passed("L06 Native repeated and out-of-order scan arrays survive storage", { shiprocketScans: 4, delhiveryScans: 5 });

  // Crash after a committed page; expire its lease, then recover using the same checkpoint.
  const { run: interrupted } = await enqueueRun(db, alice, { connectionId: a.connection.id, dataset: "shipments", mode: "full" });
  const ac = new AbortController();
  await workOnce({ ...worker, signal: ac.signal, onPage: async () => ac.abort() });
  const checkpoint = await one("select * from research.import_runs where id=$1", [interrupted.id]);
  assert.equal(checkpoint.status, "running"); assert.equal(checkpoint.pages, 1);
  await db.query("update research.import_runs set lease_expires_at=now()-interval '1 minute' where id=$1", [interrupted.id]);
  await workOnce(worker);
  const resumed = await one("select * from research.import_runs where id=$1", [interrupted.id]);
  assert.equal(resumed.status, "completed"); assert.equal(resumed.distinct_count, 6); assert.equal(resumed.versions_created, 0);
  passed("L07 Interrupted provider collection recovers from atomic checkpoint", { committedBeforeCrash: 1, finalPages: resumed.pages, distinctParcels: resumed.distinct_count });
  const { run: limited } = await enqueueRun(db, alice, { connectionId: da.connection.id, dataset: "known_awb_tracking", mode: "full" });
  const blocked: Transport = async () => ({ status: 429, headers: { "retry-after": "0" }, bytes: new TextEncoder().encode("{}") });
  await workOnce({ ...worker, transport: blocked });
  assert.equal((await one("select status from research.import_runs where id=$1", [limited.id])).status, "interrupted");
  await retryRun(db, alice, limited.id); await workOnce(worker);
  assert.equal((await one("select status from research.import_runs where id=$1", [limited.id])).status, "completed");
  passed("L08 Rate-limit exhaustion is visible and safely resumable", { initial: "interrupted", resumed: "completed" });
  const profile = await computeProfile(db, alice, shipDs);
  assert.equal(profile.coverage, "full");
  const comparison = await runComparison(db, alice, { left: { datasetId: shipDs, keyPath: "awb" }, right: { datasetId: delDs, keyPath: "Shipment.AWB" }, normalize: [], basis: "last_complete_run" });
  assert.equal(comparison.summary.counts.one_to_one, 1, "same parcel has two provider observations; comparison must retain the candidate");
  passed("L09 Shared profiling and comparison execute without identity adoption", { coverage: profile.coverage, comparison: comparison.summary });

  // Current evidence correction creates a second version; unchanged retrieval did not.
  const shipment = (dv.rows[delhiveryCredentialsA.client_name][0] as any).Shipment;
  shipment.Status.Status = "Delivered (provider correction)";
  await run(alice, da.connection.id, "known_awb_tracking");
  const versions = await one("select count(*)::int n from research.record_versions v join research.source_records r on r.id=v.record_id where r.dataset_id=$1 and r.external_id='1234567890123'", [delDs]);
  assert.equal(versions.n, 2);
  passed("L10 Changed provider claims create observed version history", { versions: versions.n, unobservedStatesInvented: 0 });
  const binary = Buffer.concat([Buffer.from("%PDF-1.7\n% SYNTHETIC freight invoice\n%"), Buffer.from([0xff, 0x80, 0x00, 0xe3]), Buffer.from("\n%%EOF\n")]);
  const upload = await ingestFile(db, alice, { tenantId: t1, filename: "SYNTHETIC-logistics-original.pdf", bytes: binary });
  const download = await svc.downloadDocument(db, alice, upload.documentId);
  assert.deepEqual(download.content, binary);
  await assert.rejects(svc.downloadDocument(db, bob, upload.documentId), /authorized/i);
  const digest = createHash("sha256").update(binary).digest("hex");
  assert.equal((await one("select sha256 from research.documents where id=$1", [upload.documentId])).sha256, digest);
  passed("L11 Original binary upload/download is byte-exact and account isolated", { sha256: digest, bytes: binary.length, origin: "upload; not provider API" });

  const { makeExplorerLogisticsRecords } = await import("./fixtures/logistics/index");
  const rows = makeExplorerLogisticsRecords("merchant-a");
  const file = await ingestFile(db, alice, { tenantId: t1, filename: "SYNTHETIC-logistics-export-evidence.json", bytes: Buffer.from(JSON.stringify(rows)) });
  passed("L12 Financial export fixtures use existing file ingestion", { records: rows.length, datasets: file.datasets, providerApiAvailabilityImplied: false });
  assert.ok(requests.every(r => [SHIPROCKET_HOST, DELHIVERY_HOST].includes(r.host) && r.method === "GET"));
  assert.equal((await one("select to_regclass('public.sales') as sales, to_regclass('public.stock_movements') as stock, to_regclass('public.payments') as payments")).sales, null);
  const operational = await one("select count(*)::int n from information_schema.tables where table_schema='public' and table_name not in ('research_migrations')");
  assert.equal(operational.n, 0);
  passed("L13 No live host, business mutation or operational table exists", { outboundRequests: requests.length, operationalTables: operational.n });
  const report = { synthetic: true, foundation: "d5d4462969862c7f8bd4ca2fed9d52edaf62201b", contract: "1", node: process.version, postgres: "disposable local 17", results: evidence };
  const out = join(process.cwd(), "docs/integrations/research/shiprocket-delhivery/evidence");
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "integration-results.json"), JSON.stringify(report, null, 2) + "\n");
  console.log(`${evidence.length}/${evidence.length} integration groups passed`);
  if (process.argv.includes("--explorer")) {
    const port = process.env.LOGISTICS_EXPLORER_PORT ?? "3194";
    const env = { ...process.env, RESEARCH_DATABASE_URL: url, RESEARCH_EXPLORER_ENABLED: "1", RESEARCH_DEV_IDENTITY: "1", RESEARCH_DEV_USER: "user-alice", RESEARCH_SIMULATORS: "1", NEXT_DIST_DIR: ".next-logistics", SATVASEEKR_APP_ENV: "development", NEXT_PUBLIC_SATVASEEKR_APP_ENV: "development", BRIDGE_USE_MEMORY: "1", NODE_ENV: "development" };
    console.log(`SYNTHETIC seeded Explorer: http://127.0.0.1:${port}/internal/research (read-only review; logistics transport stays in this harness)`);
    server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "-p", port, "--hostname", "127.0.0.1"], { stdio: "inherit", env });
    await new Promise<void>(resolve => { server!.once("exit", () => resolve()); for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => { server!.kill("SIGTERM"); resolve(); }); });
  }
} finally {
  server?.kill("SIGTERM");
  await db.end(); await cluster.stop();
}

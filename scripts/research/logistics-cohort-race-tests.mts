/** Disposable PostgreSQL regressions for report-partition connection/run serialization. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { startCluster } from "../security-pg17-harness";
import { delhiveryFixtureCredentials, delhiveryFixtureReport, DelhiveryFixture } from "./delhivery-fixtures";
import { syntheticDelhivery } from "../../lib/research/adapters/delhivery";
import { partitionDelhiveryReportCohort } from "../../lib/research/adapters/logistics-reports";
import { generateSealingKeyPair, operationBinding, seal } from "../../lib/research/sealing";

for (const key of ["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_DB_URL", "DATABASE_URL", "RESEARCH_LIVE_MODE", "RESEARCH_FIXTURE_TESTING"]) delete process.env[key];
const keys = generateSealingKeyPair();
process.env.RESEARCH_CREDENTIAL_PUBLIC_KEY = keys.publicKey;
process.env.RESEARCH_CREDENTIAL_PRIVATE_KEYS = keys.privateKey;
const { createResearchPool, migrate, withActor, assertLoginRole } = await import("../../lib/research/db");
await import("../../lib/research/adapters/index");
const { requestConnect, operationStatus } = await import("../../lib/research/connections");
// Use the same CommonJS server-module graph as connections.ts. A separate ESM
// fixture import would have a different private WeakMap, intentionally not shared.
const { preparedReportCredentials } = createRequire(import.meta.url)("../../lib/research/logistics-report-attestation.ts") as typeof import("../../lib/research/logistics-report-attestation");
const { drainOps, workOp } = await import("../../lib/research/operations");
const { enqueueRun, workOnce, retryRun, cancelRun } = await import("../../lib/research/engine");

const cluster = await startCluster("logistics_cohort_races");
if (typeof cluster === "string") throw new Error(cluster);
const url = `postgresql://postgres@127.0.0.1:${cluster.port}/logistics_cohort_races`;
const owner = createResearchPool(url), web = createResearchPool(url.replace("postgres@", "research_web@")), worker = createResearchPool(url.replace("postgres@", "research_collector@"));
const fixture = new DelhiveryFixture();
const provider = syntheticDelhivery.manifest.id;
const checks: string[] = [];
const pass = (name: string) => { checks.push(name); console.log(`PASS ${name}`); };
const one = async (sql: string, args: unknown[] = []) => (await owner.query(sql, args)).rows[0];

try {
  await migrate(owner, { fixtureOnly: true }); await assertLoginRole(web, "web"); await assertLoginRole(worker, "worker");
  const actor = (await one("insert into research.researchers(external_user_id,display_name) values ('cohort-race-user','Synthetic cohort researcher') returning id")).id;
  const tenant = (await one("insert into research.tenants(label,consent_reference,consent_recorded_at) values ('SYNTHETIC cohort merchant','SYN-COHORT-RACE-CONSENT',now()) returning id")).id;
  await owner.query("insert into research.grants(researcher_id,tenant_id,scopes,granted_by,reason) values ($1,$2,$3,'fixture','synthetic race tests')", [actor, tenant, ["read", "import", "manage", "export", "sensitive"]]);
  const credentials = (partitionIndex: number) => {
    const source = delhiveryFixtureReport("A", tenant);
    const partitions = partitionDelhiveryReportCohort(source.interpretation, { tenantId: tenant, accountId: source.cohort.accountId, clientName: source.cohort.clientName, reportDocumentId: source.cohort.report.documentId, reportSha256: source.cohort.report.sha256, authorizationRef: source.cohort.authorizationRef }, { maxSerializedBytes: 4096, maxAwbs: 1 });
    return { ...delhiveryFixtureCredentials("A", tenant), report_cohort: JSON.stringify(partitions[partitionIndex - 1]) };
  };
  const snapshot = async () => withActor(web, actor, async tx => (await tx.query("select id,credential_epoch from research.connections where tenant_id=$1 and provider=$2 and external_account_id='SYN-DELHIVERY-A'", [tenant, provider])).rows[0] ?? null);
  const prepared = async (partition: number) => {
    const current = await snapshot();
    return preparedReportCredentials(credentials(partition), { actor, tenantId: tenant, provider, accountId: "SYN-DELHIVERY-A", expectedConnectionId: current?.id ?? null, expectedCredentialEpoch: current?.credential_epoch ?? null });
  };
  const queue = async (partition: number) => requestConnect(web, actor, { tenantId: tenant, provider, credentials: await prepared(partition) });
  const ops = () => drainOps({ db: worker, workerId: "cohort-ops", transport: fixture.transport });
  const importWorker = { db: worker, workerId: "cohort-imports", transport: fixture.transport, sleep: async () => undefined, pageSize: 1 };
  const enqueue = async () => enqueueRun(web, actor, { connectionId: (await snapshot())!.id, dataset: "known_awb_tracking", mode: "full" });
  const errorCode = (code: string) => (e: unknown) => (e as { code?: string }).code === code;

  await assert.rejects(requestConnect(web, actor, { tenantId: tenant, provider, credentials: credentials(1) }), /stored-report workflow/);
  pass("C01 Generic forged report descriptors cannot queue a provider connection");

  const initial = await Promise.allSettled([queue(1), queue(2)]);
  assert.equal(initial.filter(r => r.status === "fulfilled").length, 1, JSON.stringify(initial.map(r => r.status === "rejected" ? { code: r.reason.code, message: r.reason.message } : { status: r.status })));
  assert.equal((initial.find(r => r.status === "rejected") as PromiseRejectedResult).reason.code, "cohort_connection_pending");
  await ops();
  const conn = await snapshot(); assert.ok(conn); assert.equal(conn.credential_epoch, 0);
  pass("C02 Concurrent first partition requests serialize without overwriting each other");

  const active = await enqueue();
  assert.equal(active.run.params.report_credential_epoch, 0);
  await assert.rejects(queue(2), errorCode("cohort_run_active"));
  await workOnce(importWorker);
  assert.equal((await one("select status from research.import_runs where id=$1", [active.run.id])).status, "completed");
  pass("C03 An active cohort run prevents replacement, with its epoch recorded at enqueue");

  const interrupted = await enqueue();
  // Fault simulation: a zero-page rate-limit interruption, leaving no adapter cursor.
  await owner.query("update research.import_runs set status='interrupted' where id=$1", [interrupted.run.id]);
  const replacement = await queue(2);
  await assert.rejects(enqueue(), errorCode("cohort_connection_pending"));
  await assert.rejects(retryRun(web, actor, interrupted.run.id), errorCode("cohort_connection_pending"));
  await ops();
  assert.equal((await operationStatus(web, actor, replacement.operation)).status, "succeeded");
  assert.equal((await snapshot()).credential_epoch, 1);
  await assert.rejects(retryRun(web, actor, interrupted.run.id), errorCode("cohort_connection_changed"));
  pass("C04 Pending replacement blocks enqueue/retry; old zero-page runs cannot resume a new cohort");

  // A legacy/raw queued run cannot silently consume the current descriptor either.
  await owner.query("update research.import_runs set status='queued' where id=$1", [interrupted.run.id]);
  const beforeStale = fixture.calls.length;
  await workOnce(importWorker);
  assert.equal((await one("select status from research.import_runs where id=$1", [interrupted.run.id])).status, "failed");
  assert.equal(fixture.calls.length, beforeStale);
  pass("C05 Execution rejects stale queued runs before making any provider request");

  const staleCredentials = await prepared(3);
  const secondReplacement = await queue(3); await ops();
  assert.equal((await operationStatus(web, actor, secondReplacement.operation)).status, "succeeded");
  await assert.rejects(requestConnect(web, actor, { tenantId: tenant, provider, credentials: staleCredentials }), errorCode("cohort_connection_changed"));
  pass("C06 Prepared snapshots cannot be reused after another partition changed the epoch");

  const defensiveReplacement = await queue(1);
  const current = await snapshot();
  const dataset = await one("select id from research.datasets where connection_id=$1 and dataset_key='known_awb_tracking'", [current.id]);
  let injectedRun: string | null = null;
  // Simulate an older producer inserting a queued run while provider validation is in flight.
  await drainOps({ db: worker, workerId: "cohort-defensive", transport: async (req, limits) => {
    if (!injectedRun) injectedRun = (await one("insert into research.import_runs(tenant_id,connection_id,dataset_id,mode,params,requested_by) values ($1,$2,$3,'full',$4,$5) returning id", [tenant, current.id, dataset.id, JSON.stringify({ report_credential_epoch: current.credential_epoch }), actor])).id;
    return fixture.transport(req, limits);
  } });
  const denied = await operationStatus(web, actor, defensiveReplacement.operation);
  assert.equal(denied.status, "failed"); assert.equal(denied.error_code, "cohort_run_active");
  assert.equal((await snapshot()).credential_epoch, current.credential_epoch);
  await cancelRun(web, actor, injectedRun!);
  pass("C07 Worker rechecks active runs under its connection/account lock before replacing credentials");

  const racingRunAndConnect = await Promise.allSettled([enqueue(), queue(2)]);
  assert.equal(racingRunAndConnect.filter(result => result.status === "fulfilled").length, 1);
  const loser = racingRunAndConnect.find(result => result.status === "rejected") as PromiseRejectedResult;
  assert.ok(["cohort_run_active", "cohort_connection_pending"].includes(loser.reason.code));
  if (racingRunAndConnect[0].status === "fulfilled") await cancelRun(web, actor, racingRunAndConnect[0].value.run.id);
  else { await ops(); assert.equal((await operationStatus(web, actor, (racingRunAndConnect[1] as PromiseFulfilledResult<{ operation: string }>).value.operation)).status, "succeeded"); }
  pass("C08 Concurrent enqueue and cohort replacement admit only one side");

  // Existing durable work from a pre-fix producer: two initial connect operations
  // both observed no connection. Private key remains worker-only; test owner seeds envelopes.
  const tenant2 = (await one("insert into research.tenants(label,consent_reference,consent_recorded_at) values ('SYNTHETIC concurrent worker merchant','SYN-COHORT-RACE-CONSENT-2',now()) returning id")).id;
  await owner.query("insert into research.grants(researcher_id,tenant_id,scopes,granted_by,reason) values ($1,$2,$3,'fixture','synthetic race tests')", [actor, tenant2, ["read", "import", "manage", "sensitive"]]);
  const operationIds: string[] = [];
  for (let i = 0; i < 2; i++) {
    const id = randomUUID(); operationIds.push(id);
    const input = delhiveryFixtureCredentials("A", tenant2);
    const row = { id, tenant_id: tenant2, provider, requested_by: actor };
    await owner.query("insert into research.connection_ops(id,tenant_id,provider,kind,required_scope,requested_by,params,sealed_input) values ($1,$2,$3,'connect','manage',$4,$5,$6)", [id, tenant2, provider, actor, JSON.stringify({ host: null, report_partition: { accountId: "SYN-DELHIVERY-A", expectedConnectionId: null, expectedCredentialEpoch: null } }), seal(input, operationBinding(row))]);
  }
  await Promise.all([workOp({ db: worker, workerId: "parallel-cohort-1", transport: fixture.transport }), workOp({ db: worker, workerId: "parallel-cohort-2", transport: fixture.transport })]);
  const outcomes = await Promise.all(operationIds.map(id => operationStatus(web, actor, id)));
  assert.equal(outcomes.filter(row => row.status === "succeeded").length, 1);
  assert.equal(outcomes.filter(row => row.error_code === "cohort_connection_changed").length, 1);
  assert.equal((await one("select credential_epoch from research.connections where tenant_id=$1 and provider=$2", [tenant2, provider])).credential_epoch, 0);
  pass("C09 Concurrent initial worker operations cannot overwrite the first established cohort");

  console.log(JSON.stringify({ synthetic: true, passed: checks.length, checks, migrationsAdded: 0, realNetworkRequests: 0 }, null, 2));
} finally { await web.end(); await worker.end(); await owner.end(); await cluster.stop(); }

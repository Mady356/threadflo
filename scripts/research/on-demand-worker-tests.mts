import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import "../../lib/research/adapters/index";
import { assertLoginRole, createResearchPool, migrate, withActor } from "../../lib/research/db";
import { requestConnect, operationStatus } from "../../lib/research/connections";
import { enqueueRun, retryRun, workOnce } from "../../lib/research/engine";
import { collectorAvailable, listRecords, tenantOverview } from "../../lib/research/service";
import { generateSealingKeyPair } from "../../lib/research/sealing";
import { LedgerSim, simulatorTransport } from "../../lib/research/simulators";
import { fixtureBusinessId, fixtureTallyCredentials } from "./fixture-config";
import { startCluster } from "../security-pg17-harness";

const cluster = await startCluster("research_on_demand");
if (typeof cluster === "string") throw new Error(cluster);
const scratch = mkdtempSync(join(tmpdir(), "threadflo-on-demand-tests-"));
const faults = join(scratch, "faults.json");
const url = (login: string) => `postgresql://${login}@127.0.0.1:${cluster.port}/research_on_demand`;
const owner = createResearchPool(url("postgres"));
const web = createResearchPool(url("research_web"));
const worker = createResearchPool(url("research_collector"));
const maintenance = createResearchPool(url("trial_test_retention"));
const keys = generateSealingKeyPair();
const env = { ...process.env, NODE_ENV: "development", RESEARCH_LIVE_MODE: "disabled", RESEARCH_SIMULATORS: "1",
  RESEARCH_WORKER_DATABASE_URL: url("research_collector"), RESEARCH_CREDENTIAL_PRIVATE_KEYS: keys.privateKey,
  RESEARCH_CREDENTIAL_PUBLIC_KEY: keys.publicKey, RESEARCH_FIXTURE_STATE_FILE: join(scratch, "source.json"), RESEARCH_DEV_FAULTS_FILE: faults };
for (const name of ["RESEARCH_FIXTURE_TESTING","VERCEL_ENV","VERCEL_GIT_PULL_REQUEST_ID"]) delete (env as NodeJS.ProcessEnv)[name];
Object.assign(process.env, env);
const one = async (sql: string, params: unknown[] = []) => (await owner.query(sql, params)).rows[0];
const runRow = (id: string) => one("select * from research.import_runs where id=$1", [id]);
const ledger = { api_key: "synthetic-ledger-key", company_code: "SYNCO" };

function launch(script: string, args: string[], extra: NodeJS.ProcessEnv = {}) {
  const child = spawn(process.execPath, ["--import", "tsx", `scripts/research/${script}.mts`, ...args],
    { env: { ...env, ...extra }, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  child.stdout.on("data", (part) => { output += String(part); });
  child.stderr.on("data", (part) => { output += String(part); });
  const done = new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => child.kill("SIGKILL"), 45_000);
    child.once("error", error => { clearTimeout(timer); reject(error); });
    child.once("close", (code, signal) => {
      clearTimeout(timer);
      if (code === 0) resolve(output);
      else reject(new Error(`${script} exited ${code ?? signal}: ${output}`));
    });
  });
  // Attaching an error observer now avoids an unhandled rejection before the caller awaits completion.
  void done.catch(() => {});
  return { child, done };
}
const collect = (...args: string[]) => launch("research-worker", args).done;
const shortSession = () => collect("--session", "--max-seconds=30", "--idle-seconds=2");
async function until(fn: () => Promise<boolean>) {
  for (let i = 0; i < 90; i++) {
    if (await fn()) return;
    await delay(75);
  }
  throw new Error("Timed out waiting for the collector state");
}

try {
  await migrate(owner, { fixtureOnly: true });
  await owner.query("create role trial_test_retention login; grant research_retention to trial_test_retention");
  const actor = randomUUID(), other = randomUUID(), tenant = randomUUID(), foreignTenant = randomUUID();
  await owner.query("insert into research.researchers(id,external_user_id,display_name) values ($1,'fixture-a','A'),($2,'fixture-b','B')", [actor, other]);
  await owner.query(`insert into research.tenants(id,label,operational_business_id,consent_reference,consent_recorded_at)
    values ($1,'A',$3,'synthetic',now()),($2,'B',null,'synthetic',now())`, [tenant, foreignTenant, fixtureBusinessId]);
  await owner.query(`insert into research.grants(researcher_id,tenant_id,scopes,granted_by,reason)
    values ($1,$2,'{read,import,manage}','test','fixture A'),($3,$4,'{read,import,manage}','test','fixture B')`, [actor, tenant, other, foreignTenant]);
  assert.equal(await collectorAvailable(web, actor, tenant), false);

  const first = await requestConnect(web, actor, { tenantId: tenant, provider: "tally.bridge", credentials: fixtureTallyCredentials });
  const second = await requestConnect(web, other, { tenantId: foreignTenant, provider: "synthetic.ledger", credentials: ledger });
  assert.equal((await tenantOverview(web, actor, tenant)).operations[0].activity, "queued");
  assert.equal((await tenantOverview(web, actor, tenant)).operations.some(o => o.id === second.operation), false);
  await shortSession();
  const tallyConnection = (await operationStatus(web, actor, first.operation)).result.connection.id;
  const ledgerConnection = (await operationStatus(web, other, second.operation)).result.connection.id;

  const tally = (await enqueueRun(web, actor, { connectionId: tallyConnection, dataset: "items", mode: "full" })).run;
  await collect("--once");
  const parked = await runRow(tally.id);
  assert.equal(parked.status, "queued");
  assert.ok(parked.pending_cursor);
  assert.equal(parked.lease_token, null);
  await shortSession();
  assert.equal((await runRow(tally.id)).status, "completed");
  assert.equal(await collectorAvailable(web, actor, tenant), false);
  const saved = await listRecords(web, actor, tally.dataset_id, {});
  assert.ok(saved.total > 0);
  await assert.rejects(listRecords(web, other, tally.dataset_id, {}), { code: "access_denied" });
  console.log("PASS OD01 bounded session settles queued connections and parked Tally collection; saved evidence stays isolated and readable offline");

  writeFileSync(faults, JSON.stringify({ scenario: { interruptAfterCheckpoint: true } }));
  const interrupted = (await enqueueRun(web, other, { connectionId: ledgerConnection, dataset: "vouchers", mode: "full" })).run;
  await collect("--once");
  const partial = await runRow(interrupted.id);
  assert.equal(partial.status, "interrupted");
  assert.ok(Number(partial.pages) > 0);
  writeFileSync(faults, "{}");
  await retryRun(web, other, interrupted.id);
  await shortSession();
  const recovered = await runRow(interrupted.id);
  assert.equal(recovered.status, "completed");
  assert.equal(recovered.issues.some((issue: { code: string }) => issue.code === "manual_retry"), true);
  assert.ok(Number(recovered.pages) >= Number(partial.pages));
  console.log("PASS OD02 restart continues an interrupted import from its durable checkpoint");

  const queued = (await enqueueRun(web, other, { connectionId: ledgerConnection, dataset: "ledgers", mode: "full" })).run;
  await workOnce({ db: worker, workerId: "fixture-throttle", transport: async () =>
    ({ status: 429, headers: { "retry-after": "3600" }, bytes: Buffer.from("{}") }) });
  const retry = await runRow(queued.id);
  assert.equal(retry.lease_token, null);
  assert.ok(retry.next_attempt_at.getTime() > Date.now() + 3_500_000);
  assert.equal((await tenantOverview(web, other, foreignTenant)).runs.find(r => r.id === queued.id)?.activity, "waiting_for_retry");
  assert.match(await collect("--session", "--idle-seconds=0"), /next durable wake /);
  assert.equal((await runRow(queued.id)).next_attempt_at.toISOString(), retry.next_attempt_at.toISOString());
  assert.equal((await runRow(queued.id)).attempt, retry.attempt);
  await owner.query("update research.import_runs set next_attempt_at=now() where id=$1", [queued.id]);
  await shortSession();
  assert.equal((await runRow(queued.id)).status, "completed");
  console.log("PASS OD03 provider-directed retry survives session exit, is not claimed early and executes after becoming eligible");

  const leased = (await enqueueRun(web, other, { connectionId: ledgerConnection, dataset: "vouchers", mode: "full" })).run;
  const slow = simulatorTransport({ ledger: new LedgerSim() });
  const stop = new AbortController();
  const interruptedInFlight = await workOnce({ db: worker, workerId: "stopping-test", releaseOnStop: true, signal: stop.signal,
    transport: slow, onPage: () => stop.abort() });
  assert.equal(interruptedInFlight?.status, "queued");
  const paused = await runRow(leased.id);
  assert.equal(Number(paused.pages), 1);
  assert.equal(paused.lease_token, null);
  await shortSession();
  assert.equal((await runRow(leased.id)).status, "completed");
  console.log("PASS OD04 graceful stop releases only its valid lease after the checkpoint and restarts without waiting for lease expiry");

  const revoked = (await enqueueRun(web, other, { connectionId: ledgerConnection, dataset: "ledgers", mode: "full" })).run;
  await owner.query("update research.grants set revoked_at=now() where researcher_id=$1", [other]);
  await shortSession();
  const denied = await runRow(revoked.id);
  assert.equal(denied.status, "failed");
  assert.equal(denied.pages, 0);
  assert.ok(denied.issues.some((issue: { code: string }) => issue.code === "authorization_revoked"));
  assert.equal((await listRecords(web, actor, tally.dataset_id, {})).total, saved.total);
  console.log("PASS OD05 authorization withdrawn while stopped prevents collection after restart");

  const live = launch("research-worker", ["--session", "--idle-seconds=30", "--max-seconds=2"]);
  await until(() => collectorAvailable(web, actor, tenant));
  assert.equal(await collectorAvailable(web, actor, foreignTenant), false);
  await assert.rejects(withActor(web, actor, tx => tx.query("select research.collector_heartbeat($1,true)", [randomUUID()])), { code: "42501" });
  assert.match(await live.done, /exited \(session budget\)/);
  assert.equal(await collectorAvailable(web, actor, tenant), false);
  assert.match(await collect("--session", "--idle-seconds=0"), /exited \(idle\)/);
  console.log("PASS OD06 availability is grant-scoped and cleared at budget or idle shutdown");

  await owner.query("update research.tenants set retention_until=current_date-1 where id=$1", [tenant]);
  await assert.rejects(listRecords(web, actor, tally.dataset_id, {}), { code: "access_denied" });
  await assertLoginRole(maintenance, "retention");
  await assert.rejects(maintenance.query("select * from research.source_records"), { code: "42501" });
  await assert.rejects(maintenance.query("select research.collector_next_due()"), { code: "42501" });
  await assert.rejects(withActor(web, actor, tx => tx.query("select research.purge_expired_evidence()")), { code: "42501" });
  assert.match(await launch("research-retention", [], { RESEARCH_RETENTION_DATABASE_URL: url("trial_test_retention") }).done, /purged 1 expired tenant/);
  assert.equal(await one("select id from research.tenants where id=$1", [tenant]), undefined);
  assert.ok(await one("select id from research.tenants where id=$1", [foreignTenant]));
  console.log("PASS OD07 expired evidence is immediately inaccessible and retention purges it under a separate login with the collector stopped");
} finally {
  await Promise.allSettled([owner.end(), web.end(), worker.end(), maintenance.end()]);
  await cluster.stop();
  rmSync(scratch, { recursive: true, force: true });
}

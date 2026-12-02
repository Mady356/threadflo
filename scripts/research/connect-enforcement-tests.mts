/**
 * Database and worker enforcement for Connect. Pure helper tests are not this file.
 * Synthetic providers only. The ordinary research worker performs one scheduled collection.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startCluster } from "../security-pg17-harness";

const { generateSealingKeyPair } = await import("../../lib/research/sealing");
const pair = generateSealingKeyPair();
const stateFile = join(mkdtempSync(join(tmpdir(), "connect-enforcement-")), "fixtures.json");
process.env.NODE_ENV = "development";
process.env.THREADFLO_INTEGRATION_ENVIRONMENT = "connect";
process.env.THREADFLO_KEY_SCOPE = "connect";
process.env.CONNECT_SYNTHETIC = "1";
process.env.RESEARCH_SIMULATORS = "1";
process.env.RESEARCH_LIVE_MODE = "disabled";
process.env.RESEARCH_ENABLE_SYNTHETIC = "1";
process.env.RESEARCH_CREDENTIAL_PUBLIC_KEY = pair.publicKey;
process.env.RESEARCH_CREDENTIAL_PRIVATE_KEYS = pair.privateKey;
process.env.RESEARCH_FIXTURE_STATE_FILE = stateFile;
delete process.env.CONNECT_DATABASE_URL;
delete process.env.RESEARCH_WORKER_DATABASE_URL;
delete process.env.RESEARCH_DATABASE_URL;
delete process.env.RESEARCH_FIXTURE_TESTING;
delete process.env.NEXT_PUBLIC_SUPABASE_URL;
delete process.env.SUPABASE_DB_URL;
delete process.env.DATABASE_URL;

const { createResearchPool, migrate, verifyStore } = await import("../../lib/research/db");
const { withActor } = await import("../../lib/research/db");
const { requestConnect, operationStatus } = await import("../../lib/research/connections");
const { drainOps } = await import("../../lib/research/operations");
const { LedgerSim, simulatorTransport } = await import("../../lib/research/simulators/index");
const { assertCollectionConsent } = await import("../../lib/research/consent");
const { ingestFile } = await import("../../lib/research/files/ingest");
const { assertProviderPermitted } = await import("../../lib/research/gate");
const { createDevelopmentFixtures } = await import("../../lib/research/simulators/development");
const { createIdentityBroker } = await import("../../lib/research/identity");
const { getAdapter } = await import("../../lib/research/registry");
await import("../../lib/research/adapters/index");

const cluster = await startCluster("connect_enforcement");
if (typeof cluster === "string") { console.error(`BLOCKED: ${cluster}`); process.exit(2); }
const database = "connect_enforcement";
const urlFor = (user: string, name = database) => `postgresql://${user}@127.0.0.1:${cluster.port}/${name}`;
const ownerDb = createResearchPool(urlFor("postgres"), 4);
const webDb = createResearchPool(urlFor("research_web"), 4);
const workerDb = createResearchPool(urlFor("research_collector"), 4);
const q = (sql: string, params: unknown[] = []) => ownerDb.query(sql, params);
const one = async (sql: string, params: unknown[] = []) => (await q(sql, params)).rows[0];

const business = "11111111-1111-4111-8111-111111111111";
const account = "syn-company-0001";

try {
  await migrate(ownerDb, { fixtureOnly: true });
  await q("update research.store_meta set value = 'connect' where key = 'integration_environment'");
  await verifyStore(workerDb);

  const alice = (await one(`insert into research.researchers(external_user_id, display_name) values ('connect-alice', 'Connect Alice') returning id`)).id;
  const tenant = (await one(`insert into research.tenants(label, consent_reference, consent_recorded_at) values ('Synthetic Connect', 'SYNTHETIC-CONNECT', now()) returning id`)).id;
  await q(`insert into research.grants(researcher_id, tenant_id, scopes, granted_by, reason) values ($1,$2,'{read,import,export,sensitive,manage,delete}','enforcement','synthetic')`, [alice, tenant]);

  const consent = async (extra: string) => (await one(
    `insert into research.merchant_consents(tenant_id, business_id, provider, account_id, datasets, capabilities, history_start, history_end, purpose, retention_until, consent_version, granted_by, subprocessors ${extra.includes("revoked") ? ", revoked_at" : ""})
     values ($1,$2,'synthetic.ledger',$3,'{vouchers,ledgers}','{accounting.books,commerce.catalog}','2020-01-01','2027-12-31','operational records','2027-12-31','1','alice','{}' ${extra.includes("revoked") ? ", now()" : ""}) returning id`,
    [tenant, business, account])).id;

  assert.equal((await one("select research.connection_consent_ok($1,'synthetic.ledger',$2) as ok", [tenant, account])).ok, false, "unbound tenant");
  let activeConsent = await consent("");
  await q("begin");
  await q("select set_config('research.actor', $1, true)", [alice]);
  await q("select research.bind_consent_business($1)", [activeConsent]);
  await q("commit");
  assert.equal((await one("select operational_business_id from research.tenants where id = $1", [tenant])).operational_business_id, business);

  await q("update research.merchant_consents set datasets = '{}' where id = $1", [activeConsent]);
  assert.equal((await one("select research.connection_consent_ok($1,'synthetic.ledger',$2) as ok", [tenant, account])).ok, false, "empty dataset list");
  await q("update research.merchant_consents set datasets = '{vouchers,ledgers}', capabilities = '{}' where id = $1", [activeConsent]);
  assert.equal((await one("select research.connection_consent_ok($1,'synthetic.ledger',$2) as ok", [tenant, account])).ok, false, "empty capability list");
  await q("update research.merchant_consents set capabilities = '{accounting.books,commerce.catalog}' where id = $1", [activeConsent]);
  const newer = await consent("revoked");
  assert.equal((await one("select research.connection_consent_ok($1,'synthetic.ledger',$2) as ok", [tenant, account])).ok, false, "newer revoked consent supersedes");
  await q("delete from research.merchant_consents where id = $1", [newer]);
  assert.equal((await one("select research.connection_consent_ok($1,'synthetic.ledger',$2) as ok", [tenant, account])).ok, true);

  const bare = (await one(
    `insert into research.connections(tenant_id, provider, adapter_version, contract_version, external_account_id, display_name, auth_method, created_by, status)
     values ($1,'synthetic.ledger','1.0.0','1','other-account','SQL','api_key',$2,'active') returning id`, [tenant, alice])).id;
  await q(`insert into research.datasets(tenant_id, connection_id, dataset_key, descriptor) values ($1,$2,'vouchers',$3::jsonb)`, [tenant, bare, JSON.stringify({ businessCapabilities: [{ capability: "accounting.books", support: "declared" }], incremental: { supported: false }, history: { rangeSupported: false }, identity: { scope: "account" } })]);
  assert.equal((await one("select research.collection_consent_ok($1,$2,'vouchers',null,null) as ok", [tenant, bare])).ok, false, "account mismatch");
  await q("update research.connections set external_account_id = $2 where id = $1", [bare, account]);
  assert.equal((await one("select research.collection_consent_ok($1,$2,'vouchers',null,null) as ok", [tenant, bare])).ok, false, "unbounded history");
  assert.equal((await one("select research.collection_consent_ok($1,$2,'vouchers','yesterday','2026-06-01') as ok", [tenant, bare])).ok, false, "invalid since");
  assert.equal((await one("select research.collection_consent_ok($1,$2,'vouchers','2019-01-01','2026-06-01') as ok", [tenant, bare])).ok, false, "before history");
  assert.equal((await one("select research.collection_consent_ok($1,$2,'vouchers','2024-01-01','2026-06-01') as ok", [tenant, bare])).ok, true);
  assert.equal((await one("select research.collection_consent_ok($1,$2,'missing','2024-01-01','2026-06-01') as ok", [tenant, bare])).ok, false, "dataset not granted");
  await q("update research.merchant_consents set retention_until = current_date - 1 where id = $1", [activeConsent]);
  assert.equal((await one("select research.collection_consent_ok($1,$2,'vouchers','2024-01-01','2026-06-01') as ok", [tenant, bare])).ok, false, "retention");
  await q("update research.merchant_consents set retention_until = '2027-12-31' where id = $1", [activeConsent]);

  const withCapability = (dataset: object | undefined, capability: string) => ({
    ...dataset,
    businessCapabilities: [{ capability, support: "declared" }],
  });
  const descriptor = withCapability(getAdapter("synthetic.ledger").manifest.datasets.find((d) => d.key === "vouchers"), "accounting.books");
  const ledgerDescriptor = withCapability(getAdapter("synthetic.ledger").manifest.datasets.find((d) => d.key === "ledgers"), "commerce.catalog");
  await q("delete from research.connections where id = $1", [bare]);

  const transport = simulatorTransport({ ledger: new LedgerSim() });
  await assert.rejects(requestConnect(webDb, alice, { tenantId: tenant, provider: "synthetic.ledger", credentials: { api_key: "synthetic-ledger-key", company_code: "SYNCO" } }).then(async ({ operation }) => {
    await q("delete from research.merchant_consents where tenant_id = $1", [tenant]);
    await drainOps({ db: workerDb, workerId: "ops", transport, keys: undefined });
    const row = await operationStatus(webDb, alice, operation);
    if (row.status === "failed") throw new Error(row.error ?? "failed");
  }), /consent|failed|required/);
  if ((await one("select count(*)::int n from research.merchant_consents where tenant_id = $1 and revoked_at is null", [tenant])).n === 0) {
    activeConsent = await consent("");
    await q("begin");
    await q("select set_config('research.actor', $1, true)", [alice]);
    await q("select research.bind_consent_business($1)", [activeConsent]);
    await q("commit");
  }
  const connected = await requestConnect(webDb, alice, { tenantId: tenant, provider: "synthetic.ledger", credentials: { api_key: "synthetic-ledger-key", company_code: "SYNCO" } });
  await drainOps({ db: workerDb, workerId: "ops", transport });
  const op = await operationStatus(webDb, alice, connected.operation);
  assert.equal(op.status, "succeeded", JSON.stringify(op));
  const connection = (await one("select id from research.connections where tenant_id = $1 and provider = 'synthetic.ledger' and external_account_id = $2", [tenant, account])).id;
  await q(`insert into research.datasets(tenant_id, connection_id, dataset_key, descriptor) values ($1,$2,'vouchers',$3::jsonb),($1,$2,'ledgers',$4::jsonb)`, [tenant, connection, JSON.stringify(descriptor), JSON.stringify(ledgerDescriptor)]);

  const schedule = async (key: string, kind: string, mode: string, priority: number) => (await one(
    `insert into research.sync_schedules(tenant_id, connection_id, dataset_key, kind, mode, cadence_seconds, window_start, window_end, priority, next_run_at, requested_by)
     values ($1,$2,$3,$4,$5,60,'2024-01-01','2026-12-31',$6,now(),$7) returning id`,
    [tenant, connection, key, kind, mode, priority, alice])).id;
  const poll = await schedule("vouchers", "poll", "full", 30);
  const unsupported = await schedule("vouchers", "incremental", "incremental", 10);
  await q(`insert into research.connections(tenant_id, provider, adapter_version, contract_version, external_account_id, display_name, auth_method, created_by, status)
    values ($1,'tally.bridge','1.0.0','1','company-guid','Bridge','local_device',$2,'active')`, [tenant, alice]);
  const bridge = (await one("select id from research.connections where provider = 'tally.bridge' and tenant_id = $1", [tenant])).id;
  await q(`insert into research.datasets(tenant_id, connection_id, dataset_key, descriptor) values ($1,$2,'vouchers',$3::jsonb)`, [tenant, bridge, JSON.stringify(descriptor)]);
  await q(`insert into research.merchant_consents(tenant_id, business_id, provider, account_id, datasets, capabilities, purpose, retention_until, consent_version, granted_by)
    values ($1,$2,'tally.bridge','company-guid','{vouchers}','{accounting.books}','bridge','2027-12-31','1','alice')`, [tenant, business]);
  await q(`insert into research.sync_schedules(tenant_id, connection_id, dataset_key, kind, mode, cadence_seconds, window_start, window_end, priority, next_run_at, requested_by)
    values ($1,$2,'vouchers','poll','full',60,'2024-01-01','2026-12-31',30,now(),$3)`, [tenant, bridge, alice]);

  const a = await cluster.connect(database);
  const b = await cluster.connect(database);
  await a.query("begin");
  await a.query("update research.store_meta set value = '1' where key = 'connect_provider_run_cap'");
  const first = await a.query("select research.enqueue_due_schedules(5) as n");
  await b.query("begin");
  const second = await b.query("select research.enqueue_due_schedules(5) as n");
  assert.equal(Number(second.rows[0].n), 0, "concurrent scheduler skipped locked schedules");
  assert.ok(Number(first.rows[0].n) >= 1);
  const pressure = await a.query("select last_skip from research.sync_schedules where connection_id = $1 and dataset_key = 'ledgers'", [connection]);
  await a.query("rollback");
  await b.query("rollback");
  await a.end();
  await b.end();
  assert.equal((await one("select count(*)::int n from research.import_runs where tenant_id = $1", [tenant])).n, 0, "scheduler proof rolled back");

  await q("update research.store_meta set value = '1' where key = 'connect_provider_run_cap'");
  await schedule("ledgers", "poll", "full", 30);
  const capped = await one("select research.enqueue_due_schedules(5) as n");
  assert.equal(Number(capped.n), 1, "provider account cap admits one run");
  assert.equal((await one("select last_skip from research.sync_schedules where id = $1", [unsupported])).last_skip, "unsupported_incremental");
  assert.equal((await one("select last_skip from research.sync_schedules where connection_id = $1", [bridge])).last_skip, "bridge_unavailable");
  const skipped = (await one("select count(*)::int n from research.sync_schedules where tenant_id = $1 and last_skip = 'backpressure'", [tenant])).n;
  assert.ok(skipped >= 1, "backpressure");
  await q("update research.sync_schedules set next_run_at = now() where id = $1", [poll]);
  const duplicate = await one("select research.enqueue_due_schedules(5) as n");
  assert.equal(Number(duplicate.n), 0, "live run deduped");
  assert.equal((await one("select last_skip from research.sync_schedules where id = $1", [poll])).last_skip, "duplicate");
  await q("delete from research.import_runs where tenant_id = $1", [tenant]);
  await q("update research.sync_schedules set next_run_at = now(), last_skip = null, paused = false where id = $1", [poll]);
  await q("update research.sync_schedules set paused = true where id <> $1", [poll]);
  await q("update research.store_meta set value = '2' where key = 'connect_provider_run_cap'");

  const worker = spawnSync(process.execPath, ["--import", "tsx", "scripts/research/research-worker.mts", "--once"], {
    cwd: process.cwd(), env: { ...process.env, RESEARCH_WORKER_DATABASE_URL: urlFor("research_collector") },
    encoding: "utf8", timeout: 120000,
  });
  if (worker.status !== 0) {
    console.error(worker.stdout);
    console.error(worker.stderr);
    throw new Error(`worker exited ${worker.status}`);
  }
  assert.match(worker.stdout, /scheduled [1-9]/);
  const run = await one("select status, params->>'sync_token' as token from research.import_runs where connection_id = $1 and status = 'completed' order by created_at desc limit 1", [connection]);
  assert.equal(run.status, "completed");
  const observed = await one("select count(*)::int n from research.record_observations where tenant_id = $1", [tenant]);
  assert.ok(observed.n > 0, "worker stored observations");
  const envelope = (await one("select envelope from research.evidence_outbox where event_type = 'observation' and tenant_id = $1 limit 1", [tenant])).envelope;
  assert.equal(envelope.contractVersion, "1.2");
  assert.equal(envelope.evidenceClass, "synthetic");
  assert.equal(envelope.evidenceOrigin, "synthetic_adapter");
  assert.equal(envelope.synthetic, true);
  assert.equal(typeof envelope.payloadHash, "string");
  assert.equal(Object.prototype.hasOwnProperty.call(envelope, "sourceUpdatedAt"), true);
  assert.equal(envelope.parentId, undefined);
  assert.equal(envelope.verifiedProvider, false);
  assert.equal(typeof envelope.versionNo, "number");
  assert.equal(envelope.chronology, "sourceUpdatedAt,versionNo,observedAt");
  assert.equal(envelope.providerAccountId, account);
  assert.ok(envelope.deliveryId.startsWith("observation:"));
  assert.notEqual(envelope.deliveryId, envelope.versionId);
  await q("update research.datasets set sync_token = '\"cursor-1\"'::jsonb, descriptor = jsonb_set(descriptor, '{incremental,supported}', 'true') where connection_id = $1 and dataset_key = 'vouchers'", [connection]);
  await q("update research.sync_schedules set paused = false, next_run_at = now(), last_skip = null where id = $1", [unsupported]);
  await one("select research.enqueue_due_schedules(5)");
  const cursor = await one("select params from research.import_runs where params->>'schedule_id' = $1 order by created_at desc limit 1", [unsupported]);
  assert.equal(cursor.params.sync_token, "cursor-1");
  assert.equal(cursor.params.since, "2024-01-01");
  const backfill = await schedule("ledgers", "backfill", "full", 40);
  await q("update research.sync_schedules set paused = false, next_run_at = now() where id = $1", [backfill]);
  await q(`insert into research.import_runs(tenant_id, connection_id, dataset_id, mode, params, status, requested_by, finished_at)
    select $1, $2, id, 'full', jsonb_build_object('schedule_id', $3::text), 'completed', $4, now() from research.datasets where connection_id = $2 and dataset_key = 'ledgers'`, [tenant, connection, backfill, alice]);
  await one("select research.enqueue_due_schedules(5)");
  assert.equal((await one("select last_skip from research.sync_schedules where id = $1", [backfill])).last_skip, "backfill_complete");
  assert.equal((await one("select research.child_native_id('parent-guid:child','parent-guid') as id")).id, "child");
  assert.equal((await one("select research.child_native_id('other:child','parent-guid') as id")).id, "other:child");
  const source = await one("select research.evidence_source($1, $2) as src", [Number(envelope.observationId), business]);
  assert.equal(source.src.sensitiveRestricted, true);
  assert.equal(source.src.payloadIntegrity, "redacted");
  assert.equal(typeof source.src.consentCheckedAt, "string");
  assert.equal(typeof source.src.payloadHash, "string");
  assert.equal(typeof source.src.objectType, "string");
  assert.equal(JSON.stringify(source.src.payload).includes("@"), false);
  await assert.rejects(q("select research.evidence_source($1, $2)", [Number(envelope.observationId), "00000000-0000-4000-8000-000000000000"]), /business_unauthorized/);
  const staleConsent = (await one(
    `insert into research.merchant_consents(tenant_id, business_id, provider, account_id, datasets, capabilities, history_start, history_end, purpose, retention_until, consent_version, granted_by, granted_at)
     values ($1,$2,'synthetic.ledger',$3,'{vouchers}','{accounting.books}','2020-01-01','2027-12-31','old','2020-01-01','0','alice', now() - interval '2 days') returning id`,
    [tenant, business, account])).id;
  await one("select research.apply_consent_retention()");
  assert.ok((await one("select purged_at from research.merchant_consents where id = $1", [staleConsent])).purged_at);
  assert.equal((await one("select count(*)::int n from research.connections where id = $1", [connection])).n, 1, "a newer consent keeps the account");
  assert.equal((await one("select count(*)::int n from research.consent_tombstones where consent_id = $1", [staleConsent])).n, 0);
  const sheetKey = "sheet:Palitu sheet:csv";
  await q(`insert into research.merchant_consents(tenant_id, business_id, provider, account_id, datasets, capabilities, purpose, retention_until, consent_version, granted_by)
    values ($1,$2,'file.upload','uploads',array[$3],'{documents.files}','files','2027-12-31','1','alice')`, [tenant, business, sheetKey]);
  const submission = { declaredSource: "Palitu sheet", capability: "documents.files" as const, columnMap: { Order: "id" }, importVersion: "1", evidenceClass: "manual" as const, idColumn: "Order" };
  const firstFile = await ingestFile(ownerDb, alice, { tenantId: tenant, filename: "sheet.csv", bytes: Buffer.from("Order\nA-1\n"), submission });
  const revised = await ingestFile(ownerDb, alice, { tenantId: tenant, filename: "sheet.csv", bytes: Buffer.from("Order,Note\nA-1,edited\n"), submission });
  assert.equal(firstFile.duplicate, false);
  assert.equal(revised.duplicate, false);
  assert.equal((await one("select count(*)::int n from research.datasets where connection_id = (select id from research.connections where tenant_id = $1 and provider = 'file.upload') and dataset_key = $2", [tenant, sheetKey])).n, 1);
  assert.ok((await one("select count(*)::int n from research.record_versions v join research.source_records r on r.id = v.record_id where r.tenant_id = $1 and r.external_id = 'A-1'", [tenant])).n >= 2);

  const pending = await one("select research.pending_evidence(20) as rows");
  const firstDelivery = pending.rows.find((row: { envelope: { event: string } }) => row.envelope.event === "observation");
  const ack = await one("select research.acknowledge_evidence($1,'receipt-1') as result", [firstDelivery.id]);
  assert.equal(ack.result, "ack");
  assert.equal((await one("select research.acknowledge_evidence($1,'receipt-1') as result", [firstDelivery.id])).result, "replay");
  assert.equal((await one("select research.acknowledge_evidence($1,'receipt-2') as result", [firstDelivery.id])).result, "conflict");

  const record = await one("select id from research.source_records where tenant_id = $1 limit 1", [tenant]);
  await q("update research.source_records set source_state = 'cancelled' where id = $1", [record.id]);
  assert.equal((await one("select envelope->>'sourceState' as state from research.evidence_outbox where dedupe_key = $1", [`deletion:${record.id}:cancelled`])).state, "cancelled");
  await q("update research.source_records set source_state = 'deleted' where id = $1", [record.id]);
  assert.equal((await one("select event_type from research.evidence_outbox where dedupe_key = $1", [`deletion:${record.id}:deleted`])).event_type, "deletion");

  await q("delete from research.import_runs where connection_id = $1 and status in ('queued','running')", [connection]);
  await q("update research.import_runs set status = 'running', lease_owner = 'crashed', lease_token = gen_random_uuid(), lease_expires_at = now() - interval '1 minute' where id = (select id from research.import_runs where connection_id = $1 and status = 'completed' limit 1)", [connection]);
  const recovered = await workerDb.query("select recovered from research.claim_run('recovery', 30)");
  assert.equal(recovered.rows[0].recovered, true);

  await q("begin");
  await q("select set_config('research.actor', $1, true)", [alice]);
  await q("select research.revoke_merchant_consent($1,'alice')", [activeConsent]);
  await q("commit");
  await withActor(webDb, alice, async (tx) => {
    await assert.rejects(assertCollectionConsent(tx, tenant, connection, "vouchers", "2024-01-01", "2026-12-31"), /consent/);
  });
  const after = await one("select research.pending_evidence(50) as rows");
  assert.equal(after.rows.some((row: { envelope: { event: string; provider: string } }) => row.envelope.event === "observation" && row.envelope.provider === "synthetic.ledger"), false, "queued ledger observations suppressed");
  assert.equal(after.rows.some((row: { envelope: { event: string } }) => row.envelope.event === "revocation"), true);
  await assert.rejects(q("select research.evidence_source($1, $2)", [Number(envelope.observationId), business]), /consent_revoked/);

  const sacrificial = (await one(`insert into research.tenants(label, consent_reference, consent_recorded_at, retention_until) values ('Purge me', 'SYNTHETIC-PURGE', now(), current_date - 1) returning id`)).id;
  const dump = join(tmpdir(), `connect-enforcement-${process.pid}.dump`);
  execFileSync("pg_dump", ["-h", "127.0.0.1", "-p", String(cluster.port), "-U", "postgres", "-d", database, "-Fc", "-f", dump], { env: { ...process.env, PGHOST: "127.0.0.1" } });
  await q("select research.apply_retention()");
  await assert.rejects(q("insert into research.tenants(id, label, consent_reference, consent_recorded_at) values ($1,'resurrected','x',now())", [sacrificial]), /purged tenant/);
  const tombstones = (await one("select research.export_privacy_tombstones() as ids")).ids;
  const restored = "connect_restore";
  await cluster.connect(restored).then(async (client) => { await client.end(); });
  execFileSync("pg_restore", ["-h", "127.0.0.1", "-p", String(cluster.port), "-U", "postgres", "-d", restored, "--no-owner", dump], { env: process.env });
  const restoredDb = createResearchPool(urlFor("postgres", restored), 1);
  await restoredDb.query("select research.import_privacy_tombstones($1::jsonb)", [JSON.stringify(tombstones)]);
  const removed = await restoredDb.query("select research.reapply_privacy_tombstones() as n");
  assert.ok(Number(removed.rows[0].n) >= 1, "restore reapplied the purge");
  await assert.rejects(restoredDb.query("insert into research.tenants(id, label, consent_reference, consent_recorded_at) values ($1,'again','x',now())", [sacrificial]), /purged tenant/);
  await restoredDb.end();

  const researchDbName = "research_marker";
  const researchClient = await cluster.connect(researchDbName);
  await researchClient.end();
  const researchOwner = createResearchPool(urlFor("postgres", researchDbName), 1);
  await migrate(researchOwner, { fixtureOnly: true });
  await assert.rejects(verifyStore(researchOwner), /this process is connect/);
  await researchOwner.end();

  assert.throws(() => assertProviderPermitted({ id: "shopify", synthetic: false }), /Connect live provider access is disabled/);
  process.env.RESEARCH_WORKER_DATABASE_URL = urlFor("research_collector");
  await assert.rejects(createDevelopmentFixtures().transport({ url: "https://api.shopify.com/admin", method: "GET" }, { maxBytes: 1000, timeoutMs: 1000 }), /No synthetic fixture/);
  assert.throws(() => createIdentityBroker(ownerDb, "http://127.0.0.1:54321", "public"), /HTTPS/);
  assert.equal((await one("select has_function_privilege('research_web', 'research.issue_actor_ticket(uuid,text,timestamptz)', 'execute') as ok")).ok, false);
  assert.equal((await one("select has_function_privilege('connect_projection', 'research.evidence_source(bigint, text)', 'execute') as ok")).ok, true);
  assert.equal((await one("select has_function_privilege('research_web', 'research.evidence_source(bigint, text)', 'execute') as ok")).ok, false);
  await assert.rejects(q("set role connect_projection; select credential_ciphertext from research.connections"), /permission denied|row-level/);

  console.log("connect-enforcement: ok");
  void pressure;
} finally {
  await ownerDb.end();
  await webDb.end();
  await workerDb.end();
  await cluster.stop();
}

import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { migrationFiles, migrationText, PLATFORM, startCluster } from "../security-pg17-harness";
import { bindResearchIdentity, createResearchPool, migrate, withActor } from "../../lib/research/db";
import { createDatabaseTallyVerifier, issueTallyInvocation } from "../../lib/research/hosts/tally-bridge-authority";
import { createTallyResearchService } from "../../lib/bridge/tally-research-service";
import { callTallyResearchQueue, tallyResearchPool } from "../../lib/bridge/tally-research-db";
import { tallyResearch } from "../../lib/research/adapters/tally";
import { ZOHO_DATA_CENTRES, zohoResearchAdapters } from "../../lib/research/adapters/zoho";
import { ZohoBooksSim, ZohoOrgSim } from "../../lib/research/simulators/zoho";
import { assertLiveRecorded, assertTrialRequest } from "../../lib/research/gate";
import { beginOAuth, completeOAuth, operationStatus } from "../../lib/research/connections";
import { drainOps } from "../../lib/research/operations";
import { enqueueRun, workOnce } from "../../lib/research/engine";
import { generateSealingKeyPair } from "../../lib/research/sealing";
import { pinnedHttpsTransport, type Transport } from "../../lib/research/http";
import { canonicalJson, type JsonValue } from "../../lib/research/json";

const cluster = await startCluster("research_first_trial");
if (typeof cluster === "string") throw new Error(cluster);
for (const key of ["CI", "VERCEL_ENV", "VERCEL_GIT_PULL_REQUEST_ID", "RESEARCH_SIMULATORS", "RESEARCH_FIXTURE_TESTING"])
  delete process.env[key];
const ref = "synthetic-local-first-trial";
const zoho = zohoResearchAdapters.find(a => a.manifest.id === "zoho.books.in")!;
const keys = generateSealingKeyPair();
Object.assign(process.env, {
  NODE_ENV: "development",
  RESEARCH_LIVE_MODE: "authorized",
  RESEARCH_LIVE_AUTHORIZATION_REF: ref,
  RESEARCH_LIVE_PROVIDERS: "tally.bridge,zoho.books.in",
  RESEARCH_CREDENTIAL_PUBLIC_KEY: keys.publicKey,
  RESEARCH_CREDENTIAL_PRIVATE_KEYS: keys.privateKey,
  ZOHO_RESEARCH_CLIENT_ID_IN: "synthetic-research-client",
  ZOHO_RESEARCH_CLIENT_SECRET_IN: "synthetic-no-egress",
});

const pool = (login: string) => createResearchPool(`postgresql://${login}@127.0.0.1:${cluster.port}/research_first_trial`);
const owner = pool("postgres");
const web = pool("research_web");
const broker = pool("trial_test_identity");
const worker = pool("trial_test_worker");
const staleWorker = pool("research_collector");
const bridge = pool("trial_test_bridge");
const staleBridge = pool("trial_old_bridge");
const verifier = createDatabaseTallyVerifier(bridge);
let queuePool: Awaited<ReturnType<typeof tallyResearchPool>> | undefined;
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const one = async (sql: string, params: unknown[] = []) => (await owner.query(sql, params)).rows[0];

try {
  await migrate(owner);
  await owner.query(`
    create role trial_test_worker login;
    create role trial_test_bridge login;
    create role trial_old_bridge login;
    create role trial_test_identity login;
    grant research_worker to trial_test_worker;
    grant research_bridge_verifier to trial_test_bridge,trial_old_bridge;
    grant research_identity_broker to trial_test_identity;
  `);
  const actor = randomUUID(), tenant = randomUUID(), business = randomUUID(), subject = randomUUID();
  const erp = randomUUID(), device = randomUUID(), connection = randomUUID(), otherConnection = randomUUID();
  const company = "SYNTHETIC-TALLY-GUID";
  const bridgeOrigin = "https://trial-bridge.invalid";
  const orgId = "4600000000000042", wrongOrg = "4600000000000043";
  const apiOrigin = `https://${ZOHO_DATA_CENTRES.in.api}`, authOrigin = `https://${ZOHO_DATA_CENTRES.in.accounts}`;
  await owner.query("insert into research.store_meta values ('live_authorization',$1)", [ref]);
  await owner.query("insert into research.researchers(id,external_user_id,display_name) values ($1,$2,'Synthetic researcher')", [actor, subject]);
  await owner.query(`insert into research.tenants(id,label,operational_business_id,consent_reference,consent_recorded_at,consent_expires_at,retention_until)
    values ($1,'Synthetic trial',$2,'synthetic',now(),now()+interval '1 hour',current_date+1)`, [tenant, business]);
  await owner.query(`insert into research.grants(researcher_id,tenant_id,scopes,granted_by,reason)
    values ($1,$2,'{manage,read,import}','synthetic-owner','local test')`, [actor, tenant]);
  const webIdentity = bindResearchIdentity(web, async () => {
    const ticket = randomBytes(32).toString("base64url");
    const issued = (await broker.query("select research.issue_actor_ticket($1,$2,now()+interval '30 seconds') as actor", [subject, hash(ticket)])).rows[0];
    return issued.actor ? { actor: issued.actor, ticket } : null;
  });
  const deployDigest = "sha256:" + "1".repeat(64);
  const deploy = (await one(`insert into research.trial_deployments
    (environment_id,build_digest,worker_login,verifier_login,attestation_reference,attested_at,expires_at)
    values ('local-synthetic', $1, 'trial_test_worker', 'trial_test_bridge', 'disposable fixture certificate', now(), now()+interval '1 hour') returning id`, [deployDigest])).id;
  for (const manifest of [tallyResearch.manifest, zoho.manifest]) {
    await owner.query(`insert into research.live_provider_approvals (tenant_id,provider,approval_reference,adapter_version,expires_at)
      values ($1,$2,$3,$4,now()+interval '1 hour')`, [tenant, manifest.id, ref, manifest.adapterVersion]);
  }
  const tallyVersion = tallyResearch.manifest.adapterVersion;
  await owner.query(`insert into research.connections(id,tenant_id,provider,adapter_version,contract_version,external_account_id,display_name,auth_method,created_by,credential_epoch)
    values ($1,$2,'tally.bridge',$3,'1',$4,'synthetic','local_device',$5,7),
      ($6,$2,'tally.bridge',$3,'1','different-company','synthetic','local_device',$5,7)`, [connection, tenant, tallyVersion, company, actor, otherConnection]);
  await owner.query(`insert into research.trial_provider_approvals
    (deployment_id,environment_id,build_digest,tenant_id,provider,approval_reference,adapter_version,external_account_id,
     provider_origin,datasets,expires_at,research_connection_id,erp_connection_id,device_id,company_guid,tally_as_of)
    values ($1,'local-synthetic',$2,$3,'tally.bridge',$4,$5,$6,$7,'{items}',now()+interval '1 hour',$8,$9,$10,$6,'2025-04-30')`,
    [deploy, deployDigest, tenant, ref, tallyVersion, company, bridgeOrigin, connection, erp, device]);
  const dataset = (await one(`insert into research.datasets(tenant_id,connection_id,dataset_key,descriptor)
    values ($1,$2,'items','{}') returning id`, [tenant, connection])).id;
  await assert.rejects(withActor(worker, actor, tx => tx.query(`insert into research.import_runs(tenant_id,connection_id,dataset_id,mode,requested_by)
    values ($1,$2,$3,'full',$4)`, [tenant, connection, dataset, actor]), "research_worker"), /verified researcher/);
  const { run } = await enqueueRun(webIdentity, actor, { connectionId: connection, dataset: "items", mode: "full" });
  const held = await one("select * from research.claim_run('synthetic-test',60)");
  assert.equal(held.run_id, run.id);
  const intent = { kind: "collection" as const, id: run.id, lease: held.lease_token };
  const target = { erpConnectionId: erp, deviceId: device, companyGuid: company };
  const describe = { action: "describe", ref: target };
  const submit = { action: "submit", ref: target, kind: "tally.read_collection",
    payload: { ...target, dataset: "items", from: 0, to: 20, asOf: "2025-04-30" }, idempotencyKey: hash("approved-page") };
  const issue = (request: JsonValue = describe, lease = intent.lease, origin = bridgeOrigin) =>
    issueTallyInvocation(worker, { ...intent, lease }, origin, request);
  const use = (proof: string, body: JsonValue = describe) => verifier.verifyInvocation(proof, hash(canonicalJson(body)), body);

  assert.equal(await verifier.ready(ref), true);
  assert.equal(await createDatabaseTallyVerifier(staleBridge).ready(ref), false);
  assert.equal(await use("invalid"), null);
  const altered = await issue();
  assert.equal(await use(altered, { ...describe, action: "status" }), null);
  assert.equal(await use(altered), null, "tampered redemption consumes the nonce");
  const proof = await issue();
  const binding = await use(proof);
  assert.ok(binding);
  assert.equal(await use(proof), null);
  assert.deepEqual(binding, {
    actorId: actor, tenantId: tenant, businessId: business, provider: "tally.bridge", intentId: run.id,
    intentKind: "collection", connectionId: connection, credentialEpoch: 7, approvalId: binding.approvalId, ...target,
  });
  const racing = await issue();
  const redemptions = await Promise.all([use(racing), use(racing)]);
  assert.equal(redemptions.filter(Boolean).length, 1);
  assert.deepEqual(await use(await issue()), binding, "identical idempotent retry uses a fresh proof");
  console.log("PASS I01 independent issuance binds the verified researcher and redeems a canonical request once");

  for (const wrong of [{ ...target, companyGuid: "other" }, { ...target, deviceId: randomUUID() }, { ...target, erpConnectionId: randomUUID() }])
    await assert.rejects(issue({ ...describe, ref: wrong }), /independent authority refused/);
  for (const key of ["tenantId", "businessId", "connectionId", "intentId", "deviceId", "erpConnectionId", "companyGuid", "actorId"] as const)
    assert.equal(await verifier.isCurrent({ ...binding, [key]: randomUUID() }), false);
  await assert.rejects(issue(submit, randomUUID()), /independent authority refused/);
  await assert.rejects(issue(submit, intent.lease, "https://other-origin.invalid"), /independent authority refused/);
  await assert.rejects(issue({ ...submit, payload: { ...submit.payload, dataset: "vouchers" } }), /independent authority refused/);
  await assert.rejects(issue({ ...submit, payload: { ...submit.payload, asOf: "2025-05-01" } }), /independent authority refused/);
  await assert.rejects(issueTallyInvocation(staleWorker, intent, bridgeOrigin, describe), /independent authority refused/);
  await assert.rejects(withActor(worker, actor, tx => tx.query("update research.import_runs set requested_by=$2 where id=$1", [run.id, randomUUID()]), "research_worker"), /immutable/);
  await assert.rejects(web.query("select research.consume_tally_invocation('x','{}')"), { code: "42501" });
  await assert.rejects(bridge.query("select * from research.tally_invocation_proofs"), { code: "42501" });
  await assert.rejects(bridge.query("set role research_worker"), { code: "42501" });
  console.log("PASS I02 other targets, stale leases, forged intents, unreviewed logins and mismatched dates or datasets are refused");

  const expired = await issue();
  await owner.query("update research.tally_invocation_proofs set expires_at=now()-interval '1 second' where digest=$1", [hash(expired)]);
  assert.equal(await use(expired), null);
  const beforePark = await issue();
  await owner.query(`update research.import_runs set status='queued', pending_cursor='{}', pending_since=now(),
    lease_token=null, lease_expires_at=null where id=$1`, [run.id]);
  assert.equal(await verifier.isCurrent(binding), true, "accepted device work survives explicit durable parking");
  assert.equal(await use(beforePark), null);
  await assert.rejects(issue(submit), /independent authority refused/);
  const resumed = await one("select * from research.claim_run('synthetic-resumed',60)");
  assert.deepEqual(await use(await issue(describe, resumed.lease_token)), binding);
  const epochProof = await issue(describe, resumed.lease_token);
  await owner.query("update research.connections set credential_epoch=8 where id=$1", [connection]);
  assert.equal(await use(epochProof), null);
  assert.equal(await verifier.isCurrent(binding), false);
  await assert.rejects(issue(submit, resumed.lease_token), /independent authority refused/);
  await owner.query("update research.connections set credential_epoch=7 where id=$1", [connection]);
  console.log("PASS I03 expired and previous-epoch proofs fail and parked jobs survive worker recovery");

  let queueCalls = 0;
  const job = randomUUID(), deviceLease = randomUUID(), token = randomBytes(32).toString("base64url");
  const service = createTallyResearchService({ authority: verifier, reference: () => ref, rpc: async action => {
    queueCalls++;
    if (action === "inspect") return { binding, businessId: business, deviceId: device, erpConnectionId: erp, companyGuid: company, company: "synthetic", kind: submit.kind, payload: submit.payload };
    if (action === "describe") return { ...target, businessId: business, company: "synthetic" };
    if (action === "dispatch") throw new Error("revoked job attempted dispatch");
    return null;
  } });
  await service.worker(`Bearer ${token}`, await issue(describe, resumed.lease_token), describe);
  const beforeRevoke = await issue(describe, resumed.lease_token);
  await owner.query("update research.grants set revoked_at=now() where researcher_id=$1", [actor]);
  const priorCalls = queueCalls;
  await assert.rejects(service.worker(`Bearer ${token}`, beforeRevoke, describe), /scope_mismatch/);
  assert.equal(queueCalls, priorCalls);
  await assert.rejects(service.device({ id: device, business_id: business, token_version: 1 }, { action: "authorize", jobId: job, lease: deviceLease }), /scope_mismatch/);
  await assert.rejects(service.device({ id: device, business_id: business, token_version: 1 }, { action: "complete", jobId: job, lease: deviceLease, errorCode: "tally_unavailable" }), /scope_mismatch/);
  await owner.query("update research.grants set revoked_at=null where researcher_id=$1", [actor]);
  await owner.query("update research.tenants set consent_expires_at=now()-interval '1 second' where id=$1", [tenant]);
  assert.equal(await verifier.isCurrent(binding), false);
  await assert.rejects(issue(describe, resumed.lease_token), /independent authority refused/);
  await owner.query("update research.tenants set consent_expires_at=now()+interval '1 hour' where id=$1", [tenant]);
  await owner.query("update research.import_runs set status='cancelled' where id=$1", [run.id]);
  console.log("PASS I04 current grant and consent stop Bridge dispatch, result acceptance and retrieval");

  await assert.rejects(owner.query(`insert into research.trial_provider_approvals
    (deployment_id,environment_id,build_digest,tenant_id,provider,approval_reference,adapter_version,external_account_id,
     provider_origin,identity_origin,datasets,expires_at)
    values ($1,'other-environment',$2,$3,$4,$5,$6,$7,$8,$9,'{invoices}',now()+interval '1 hour')`,
    [deploy, deployDigest, tenant, zoho.manifest.id, ref, zoho.manifest.adapterVersion, orgId, apiOrigin, authOrigin]), { code: "23503" });
  await assert.rejects(owner.query(`insert into research.trial_provider_approvals
    (deployment_id,environment_id,build_digest,tenant_id,provider,approval_reference,adapter_version,external_account_id,
     provider_origin,identity_origin,datasets,expires_at)
    values ($1,'local-synthetic',$2,$3,$4,$5,$6,$7,$8,$9,'{invoices}',now()+interval '1 hour')`,
    [deploy, "sha256:" + "9".repeat(64), tenant, zoho.manifest.id, ref, zoho.manifest.adapterVersion, orgId, apiOrigin, authOrigin]), { code: "23503" });
  const zohoApproval = (await one(`insert into research.trial_provider_approvals
    (deployment_id,environment_id,build_digest,tenant_id,provider,approval_reference,adapter_version,external_account_id,
     provider_origin,identity_origin,datasets,expires_at,enroll_until,collection_start,collection_end)
    values ($1,'local-synthetic',$2,$3,$4,$5,$6,$7,$8,$9,'{invoices}',now()+interval '1 hour',now()+interval '10 minutes','2025-04-01','2025-06-30') returning id`,
    [deploy, deployDigest, tenant, zoho.manifest.id, ref, zoho.manifest.adapterVersion, orgId, apiOrigin, authOrigin])).id;
  await assert.rejects(assertLiveRecorded(staleWorker, zoho.manifest, tenant), /authenticated deployment/);
  const policy = await assertLiveRecorded(worker, zoho.manifest, tenant);
  assert.ok(policy);
  const invoices = `${apiOrigin}/books/v3/invoices?organization_id=${orgId}&date_start=2025-04-01&date_end=2025-06-30`;
  assert.throws(() => assertTrialRequest(policy, "enrollment", { method: "GET", url: invoices }), /outside the trial approval/);
  assert.throws(() => assertTrialRequest(policy, "identity", { method: "GET", url: invoices }), /outside the trial approval/);
  const window = { since: "2025-04-01", until: "2025-06-30" };
  assert.throws(() => assertTrialRequest(policy, "collection", { method: "GET", url: invoices.replace(apiOrigin, "https://www.zohoapis.com") }, window), /outside the trial approval/);
  assert.throws(() => assertTrialRequest(policy, "collection", { method: "GET", url: invoices.replace(orgId, wrongOrg) }, window), /outside the trial approval/);
  console.log("PASS I05 database approval requires the exact attested environment and build, account, origin, endpoint and window");

  await assert.rejects(pinnedHttpsTransport({ method: "GET", url: "https://never-resolve.invalid" }, { timeoutMs: 1, maxBytes: 1 }),
    /requires an isolated production runtime/);
  const sim = new ZohoBooksSim();
  const fixtureTransport: Transport = async ({ method, url, headers, body }) => sim.handle(method, new URL(url), headers ?? {}, body);
  sim.addOrg("in", new ZohoOrgSim(orgId, "Synthetic approved organization"));
  sim.addOrg("in", new ZohoOrgSim(wrongOrg, "Synthetic other organization"));
  const settingsScope = "ZohoBooks.settings.READ";
  const collectionScopes = `${settingsScope},ZohoBooks.invoices.READ`;
  const enroll = async (code: string, ids: string[], scopes: string, connectionId?: string) => {
    sim.grant(code, "in", ids, scopes);
    const start = await beginOAuth(webIdentity, actor, { tenantId: tenant, provider: zoho.manifest.id,
      redirectUri: "https://fixture.invalid/oauth", connectionId });
    assert.equal(new URL(start.url).searchParams.get("scope"), connectionId ? collectionScopes : settingsScope);
    const op = await completeOAuth(webIdentity, actor, { state: start.state, code });
    await drainOps({ db: worker, workerId: "fixture-worker", transport: fixtureTransport });
    return operationStatus(webIdentity, actor, op.operation);
  };
  assert.equal((await enroll("wrong", [wrongOrg], settingsScope)).status, "failed");
  assert.equal((await enroll("excess", [orgId], collectionScopes)).status, "failed");
  assert.equal((await one("select count(*) as n from research.connections where provider=$1", [zoho.manifest.id])).n, 0);
  const enrolled = await enroll("identity", [wrongOrg, orgId], settingsScope);
  assert.equal(enrolled.status, "succeeded", JSON.stringify({ code: enrolled.error_code, error: enrolled.error, calls: sim.requests.map(r => r.path) }));
  const zohoConnection = (await one("select * from research.connections where provider=$1", [zoho.manifest.id])).id;
  assert.ok(zohoConnection);
  assert.ok(sim.requests.every(r => r.path === "/oauth/v2/token" || r.path === "/books/v3/organizations"));
  const invoiceCalls = () => sim.requests.filter(r => r.path === "/books/v3/invoices");
  const collect = async (dates = window) => {
    const { run: queued } = await enqueueRun(webIdentity, actor, { connectionId: zohoConnection, dataset: "invoices", mode: "range", ...dates });
    await workOnce({ db: worker, workerId: "synthetic-invoices", transport: fixtureTransport });
    return one("select status,pages,retrieved_count from research.import_runs where id=$1", [queued.id]);
  };
  assert.equal((await collect()).status, "failed");
  await owner.query("update research.trial_provider_approvals set research_connection_id=$2 where id=$1", [zohoApproval, zohoConnection]);
  assert.equal((await collect()).status, "failed", "settings-only grant cannot collect data even if owner confirms");
  assert.equal(invoiceCalls().length, 0);
  assert.equal((await enroll("collection", [orgId], collectionScopes, zohoConnection)).status, "succeeded");
  assert.equal((await collect({ ...window, since: "2025-03-01" })).status, "failed");
  assert.equal(invoiceCalls().length, 0);
  const completed = await collect();
  assert.equal(completed.status, "completed");
  assert.ok(completed.retrieved_count > 0);
  assert.deepEqual([...new Set(invoiceCalls().map(r => new URLSearchParams(r.query).get("organization_id")))], [orgId]);
  await owner.query("update research.trial_provider_approvals set revoked_at=now() where id=$1", [zohoApproval]);
  const used = invoiceCalls().length;
  assert.equal((await collect()).status, "failed");
  assert.equal(invoiceCalls().length, used);
  console.log("PASS I06 two-stage Zoho OAuth requires the authenticated account and owner binding before bounded invoice collection");

  const operational = await cluster.connect("bridge_first_trial");
  await operational.query(PLATFORM);
  for (const file of await migrationFiles(true)) await operational.query(await migrationText(file));
  await operational.query(`
    create role trial_test_queue login;
    create role trial_test_pruner login;
    grant bridge_research_runtime to trial_test_queue;
    grant bridge_research_cleanup to trial_test_pruner;
  `);
  process.env.BRIDGE_TALLY_RESEARCH_DATABASE_URL = `postgresql://trial_test_queue@127.0.0.1:${cluster.port}/bridge_first_trial`;
  queuePool = await tallyResearchPool();
  const pruner = createResearchPool(`postgresql://trial_test_pruner@127.0.0.1:${cluster.port}/bridge_first_trial`);
  try { await pruner.query("select bridge_research.prune()"); } finally { await pruner.end(); }

  const companyName = "Synthetic approved company";
  await operational.query("insert into public.businesses(id,name) values ($1,'Synthetic isolated business')", [business]);
  await operational.query("insert into public.bridge_devices(id,business_id,name,secret_hash) values ($1,$2,'Synthetic isolated device','fixture-digest')", [device, business]);
  await operational.query(`insert into public.erp_connections(id,business_id,device_id,provider,display_name,status,connection_mode,config)
    values ($1,$2,$3,'tally','Synthetic isolated ERP','connected','bridge_local_http',$4)`,
    [erp, business, device, { company: companyName, companyGuid: company, host: "127.0.0.1", port: 9000 }]);
  await operational.query(`insert into bridge_research.grants(token_hash,approval_reference,tenant_id,business_id,device_id,erp_connection_id,company_guid,expires_at)
    values ($1,$2,$3,$4,$5,$6,$7,now()+interval '5 minutes')`, [hash(token), ref, tenant, business, device, erp, company]);

  const { run: queued } = await enqueueRun(webIdentity, actor, { connectionId: connection, dataset: "items", mode: "full" });
  const nextLease = await one("select * from research.claim_run('synthetic-bridge',60)");
  assert.equal(nextLease.run_id, queued.id);
  const endToEndIntent = { kind: "collection" as const, id: queued.id, lease: nextLease.lease_token };
  const bridgeService = createTallyResearchService({ authority: verifier, reference: () => ref, rpc: callTallyResearchQueue });
  const invoke = async (request: Record<string, JsonValue>) => bridgeService.worker(
    `Bearer ${token}`, await issueTallyInvocation(worker, endToEndIntent, bridgeOrigin, request), request,
  );
  const accepted = await invoke(submit);
  assert.deepEqual(await invoke(submit), accepted);
  const scopedDevice = { id: device, business_id: business, token_version: 1 };
  const { task } = await bridgeService.device(scopedDevice, { action: "poll" });
  assert.equal(task.jobId, accepted.jobId);
  const prepared = await bridgeService.device(scopedDevice, { action: "prepare", ...task });
  assert.equal(prepared.companyGuid, company);
  assert.equal(prepared.spec.asOf, "2025-04-30");
  await bridgeService.device(scopedDevice, { action: "authorize", ...task });
  const xml = "<ENVELOPE><HEADER><STATUS>1</STATUS></HEADER><BODY><DATA><COLLECTION><STOCKITEM><GUID>synthetic-item</GUID><MASTERID>5</MASTERID></STOCKITEM></COLLECTION></DATA></BODY></ENVELOPE>";
  await bridgeService.device(scopedDevice, { action: "complete", ...task, encodedXml: Buffer.from(xml).toString("base64") });
  const status = { action: "status", jobId: accepted.jobId, ref: submit.ref, kind: submit.kind, payload: submit.payload };
  const done = await invoke(status);
  assert.equal(done.state, "done");
  assert.equal(done.sha256, hash(xml));
  const revokedProof = await issueTallyInvocation(worker, endToEndIntent, bridgeOrigin, status);
  await owner.query("delete from research.store_meta where key='live_authorization'");
  assert.equal(await verifier.ready(ref), false);
  await assert.rejects(bridgeService.worker(`Bearer ${token}`, revokedProof, status), /scope_mismatch/);
  const writes = await operational.query(`select
    (select count(*) from public.sync_jobs) as sync_jobs,
    (select count(*) from public.bridge_financial_outbox) as financial,
    (select count(*) from public.inventory_units) as inventory`);
  assert.deepEqual(writes.rows[0], { sync_jobs: "0", financial: "0", inventory: "0" });
  console.log("PASS I07 actual verifier and operational queue interoperate; withdrawal stops result retrieval and operational rows stay unchanged");
} finally {
  await queuePool?.end();
  await Promise.allSettled([owner, web, broker, worker, staleWorker, bridge, staleBridge].map(db => db.end()));
  await cluster.stop();
}

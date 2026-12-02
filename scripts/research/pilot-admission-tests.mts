/**
 * Protected merchant admission. Synthetic identities only. The committed gate stays closed.
 */
import assert from "node:assert/strict";
import { pilotDecision, type PilotFacts, type PilotRequest } from "../../lib/research/pilot-admission";
import { assertProviderPermitted } from "../../lib/research/gate";
import { SHOPIFY_TRIAL_SCOPES } from "../../lib/research/trial-rules";
import { buildEvidenceEnvelope } from "../../lib/research/delivery";
import { deliveryAuthorization, emptyDestination, MemoryDestination, ProjectionWorker } from "../../lib/provider-normalizers/projection-worker";
import { startCluster } from "../security-pg17-harness";

const business = "11111111-1111-4111-8111-111111111111";
const host = "https://shop-1.myshopify.com";
const request: PilotRequest = {
  businessId: business, accountId: "shop-1", provider: "shopify.research", dataset: "orders",
  operation: "read", since: "2026-10-01", until: "2026-11-30", host,
};
const ready = (over: Partial<PilotFacts> = {}): PilotFacts => ({
  gate: "owner-enabled", environment: "connect", stage: "active_access", businessId: business, accountId: "shop-1",
  provider: "shopify.research", datasets: ["orders", "products", "locations"], capabilities: ["commerce.orders"],
  permissions: [...SHOPIFY_TRIAL_SCOPES], historyStart: "2026-01-01", historyEnd: "2026-11-30", purpose: "pilot books",
  retentionUntil: "2027-11-30", subprocessors: [], sensitiveRestricted: true, transportOrigin: host,
  boundHost: "shop-1.myshopify.com", sessionSeconds: 900, operatorRef: "founder", ownerEnabled: true, privacyHold: false,
  credentialStatus: "active", consent: "allow", revoked: false, today: "2026-11-30", ...over,
});

assert.equal(pilotDecision(ready(), request), "allow");
assert.equal(pilotDecision(ready({ gate: "closed", ownerEnabled: false }), request), "gate_closed");
assert.equal(pilotDecision(ready({ gate: "stopped" }), request), "emergency_stop");
assert.equal(pilotDecision(ready(), { ...request, businessId: "22222222-2222-4222-8222-222222222222" }), "unauthorized_business");
assert.equal(pilotDecision(ready(), { ...request, accountId: "" }), "wrong_account");
assert.equal(pilotDecision(ready({ permissions: ["read_products"] }), request), "missing_permission");
assert.equal(pilotDecision(ready({ provider: "tally.bridge" }), { ...request, provider: "tally.bridge" }), "unapproved_provider");
assert.equal(pilotDecision(ready(), { ...request, until: "2027-01-01" }), "excessive_history");
assert.equal(pilotDecision(ready(), { ...request, since: "2026-09-01" }), "excessive_history");
assert.equal(pilotDecision(ready({ permissions: [...SHOPIFY_TRIAL_SCOPES, "read_all_orders"] }), { ...request, since: "2026-09-01" }), "allow");
assert.equal(pilotDecision(ready({ consent: "expired" }), request), "expired_consent");
assert.equal(pilotDecision(ready({ consent: "revoked" }), request), "revoked");
assert.equal(pilotDecision(ready(), { ...request, host: "https://other.myshopify.com" }), "forbidden_host");
assert.equal(pilotDecision(ready(), { ...request, operation: "write" }), "forbidden_operation");
assert.equal(pilotDecision(ready({ datasets: [] }), request), "empty_scope");
assert.equal(pilotDecision(ready({ provider: "shiprocket", permissions: ["orders"], transportOrigin: "https://apiv2.shiprocket.in", boundHost: "apiv2.shiprocket.in" }), { ...request, provider: "shiprocket", host: "https://apiv2.shiprocket.in" }), "read_only_unproven");
assert.equal(pilotDecision(ready({
  provider: "file.upload", permissions: ["documents.files"], datasets: ["sheet:Palitu:csv"], transportOrigin: "file:local", boundHost: null,
}), { ...request, provider: "file.upload", dataset: "sheet:Palitu:csv", host: "file:local" }), "allow");
process.env.RESEARCH_LIVE_MODE = "authorized";
process.env.RESEARCH_LIVE_PROVIDERS = "shopify.research";
assert.equal(pilotDecision(ready({ gate: "closed", ownerEnabled: false }), request), "gate_closed");
delete process.env.RESEARCH_LIVE_MODE;
delete process.env.RESEARCH_LIVE_PROVIDERS;

process.env.THREADFLO_INTEGRATION_ENVIRONMENT = "connect";
process.env.THREADFLO_KEY_SCOPE = "connect";
process.env.CONNECT_SYNTHETIC = "1";
process.env.RESEARCH_LIVE_MODE = "authorized";
assert.throws(() => assertProviderPermitted({ id: "shopify.research", synthetic: false }), /Connect live provider access is disabled/);
delete process.env.RESEARCH_LIVE_MODE;
delete process.env.THREADFLO_INTEGRATION_ENVIRONMENT;
delete process.env.THREADFLO_KEY_SCOPE;
delete process.env.CONNECT_SYNTHETIC;

assert.equal(deliveryAuthorization(null), "consent_revoked");
assert.equal(deliveryAuthorization({ consentCheckedAt: "not-a-time" }), "consent_revoked");
assert.equal(deliveryAuthorization({ consentCheckedAt: "2026-11-30T00:00:00.000Z" }, "2026-11-30T00:00:00.000Z"), "current");
assert.equal(deliveryAuthorization({ consentCheckedAt: "2026-10-01T00:00:00.000Z" }, "2026-11-30T00:00:00.000Z"), "consent_revoked");

const now = "2026-11-30T00:00:00.000Z";
const envelope = buildEvidenceEnvelope({
  event: "observation", deliveryId: "observation:pilot", tenantId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", businessId: business,
  connectionId: null, provider: "shopify.research", providerAccountId: "shop-1", datasetKey: "orders", objectType: "pilot_probe",
  nativeId: "1", identityScope: "account", parentKey: null, recordId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  versionId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", versionNo: 1, payloadHash: "abc", sourceVersion: null, synthetic: true,
  evidenceOrigin: "fixture_transport", purpose: "pilot", observationId: "1", sourceCreatedAt: null, sourceUpdatedAt: null,
  observedAt: now, runId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", completeness: "summary", runCompleteness: "completed",
  sourceState: "present", outOfOrder: false, evidenceClass: "synthetic", verifiedProvider: false, consentId: null,
  sensitiveRestricted: true, subprocessors: [], thirdPartyAi: false,
});
const source = { observationId: "1", payload: {}, payloadHash: "abc", payloadIntegrity: "original" as const, purpose: "pilot", objectType: "pilot_probe", nativeId: "1", identityScope: "account" as const, parentKey: null, sourceCreatedAt: null, sourceUpdatedAt: null, sensitiveRestricted: true };
const held = await new ProjectionWorker({
  pendingEvidence: async () => [envelope],
  acknowledgeEvidence: async () => "ack",
  evidenceSource: async () => source,
}, new MemoryDestination(emptyDestination(business, "synthetic_isolated")), { now: () => now }).runBatch();
assert.equal(held.effects.held, 1);
const stamped = await new ProjectionWorker({
  pendingEvidence: async () => [envelope],
  acknowledgeEvidence: async () => "ack",
  evidenceSource: async () => ({ ...source, consentCheckedAt: now }),
}, new MemoryDestination(emptyDestination(business, "synthetic_isolated")), { now: () => now }).runBatch();
assert.equal(stamped.effects.held, undefined);
const stale = await new ProjectionWorker({
  pendingEvidence: async () => [envelope],
  acknowledgeEvidence: async () => "ack",
  evidenceSource: async () => ({ ...source, consentCheckedAt: "2026-10-01T00:00:00.000Z" }),
}, new MemoryDestination(emptyDestination(business, "synthetic_isolated")), { now: () => now }).runBatch();
assert.equal(stale.effects.held, 1);
const expiredAfterRead = await new ProjectionWorker({
  pendingEvidence: async () => [envelope],
  acknowledgeEvidence: async () => "ack",
  evidenceSource: async () => ({ ...source, consentCheckedAt: now }),
  confirmAuthorization: async () => "consent_revoked",
}, new MemoryDestination(emptyDestination(business, "synthetic_isolated")), { now: () => now }).runBatch();
assert.equal(expiredAfterRead.effects.held, 1);

const cluster = await startCluster("pilot_admission");
if (typeof cluster === "string") { console.error(`BLOCKED: ${cluster}`); process.exit(2); }
const { createResearchPool, migrate } = await import("../../lib/research/db");
const owner = createResearchPool(`postgresql://postgres@127.0.0.1:${cluster.port}/pilot_admission`, 2);
try {
  await migrate(owner, { fixtureOnly: true });
  await owner.query("update research.store_meta set value = 'connect' where key = 'integration_environment'");
  const alice = (await owner.query(`insert into research.researchers(external_user_id, display_name) values ('pilot-operator', 'Pilot Operator') returning id`)).rows[0].id;
  const tenant = (await owner.query(`insert into research.tenants(label, consent_reference, consent_recorded_at) values ('Fictional', 'SYNTHETIC-PILOT', now()) returning id`)).rows[0].id;
  await owner.query(`insert into research.grants(researcher_id, tenant_id, scopes, granted_by, reason) values ($1,$2,'{manage}','pilot','synthetic')`, [alice, tenant]);
  const connection = (await owner.query(
    `insert into research.connections(tenant_id, provider, adapter_version, contract_version, external_account_id, account_host, display_name, auth_method, created_by)
     values ($1,'shopify.research','0.2.0','1','shop-1','shop-1.myshopify.com','Fictional Shop','oauth2',$2) returning id`,
    [tenant, alice])).rows[0].id;
  await owner.query(
    `insert into research.datasets(tenant_id, connection_id, dataset_key, descriptor) values ($1,$2,'orders',$3::jsonb)`,
    [tenant, connection, JSON.stringify({ businessCapabilities: [{ capability: "commerce.orders", support: "declared" }] })]);
  const consent = (await owner.query(
    `insert into research.merchant_consents(tenant_id, business_id, provider, account_id, connection_id, datasets, capabilities, history_start, history_end, purpose, retention_until, consent_version, granted_by)
     values ($1,$2,'shopify.research','shop-1',$3,'{orders}','{commerce.orders}','2026-01-01','2026-11-30','pilot books','2027-11-30','1','founder') returning id`,
    [tenant, business, connection])).rows[0].id;
  const client = await owner.connect();
  try {
    await client.query("begin");
    await client.query("select set_config('research.actor', $1, true)", [alice]);
    await client.query("select research.bind_consent_business($1)", [consent]);
    await client.query("commit");
  } finally { client.release(); }
  const enrollment = (await owner.query(
    `insert into research.merchant_enrollments(tenant_id, business_id, provider, account_id, stage, datasets, capabilities, permissions, history_start, history_end, purpose, retention_until, transport_origin, session_seconds, operator_ref, owner_enabled, connection_id)
     values ($1,$2,'shopify.research','shop-1','active_access','{orders}','{commerce.orders}',$3,'2026-01-01','2026-11-30','pilot books','2027-11-30',$4,900,'founder',true,$5) returning id`,
    [tenant, business, SHOPIFY_TRIAL_SCOPES, host, connection])).rows[0].id;
  assert.equal(await (await import("../../lib/research/pilot-admission")).decideFromStore(owner, enrollment, request, "2026-11-30"), "gate_closed");
  await owner.query("update research.store_meta set value = 'owner-enabled' where key = 'connect_pilot_gate'");
  const { runAdmitted, assertAdmittedCall, pausePilotSession } = await import("../../lib/research/pilot-admission");
  const ticket = await runAdmitted(owner, enrollment, request, "2026-11-30");
  assertAdmittedCall(ticket, request);
  assert.throws(() => assertAdmittedCall(ticket, { ...request, accountId: "other-shop" }), /Connect live provider access is disabled/);
  assert.throws(() => assertProviderPermitted({ id: "shopify.research", synthetic: false }, { ...process.env, THREADFLO_INTEGRATION_ENVIRONMENT: "connect", THREADFLO_KEY_SCOPE: "connect", CONNECT_SYNTHETIC: "1", RESEARCH_LIVE_MODE: "authorized" }), /Connect live provider access is disabled/);
  await pausePilotSession(owner, ticket.sessionId);
  assert.equal((await owner.query("select status, cancel_requested from research.pilot_sessions where id = $1", [ticket.sessionId])).rows[0].status, "paused");
  const denied = await owner.connect();
  try {
    await denied.query("begin");
    await denied.query("set local role research_app");
    await assert.rejects(denied.query("update research.merchant_enrollments set datasets = '{orders,customers}' where id = $1", [enrollment]), /permission denied/);
    await denied.query("rollback");
  } finally { denied.release(); }
  const stopped = await owner.query("select research.pilot_emergency_stop() as n");
  assert.ok(Number(stopped.rows[0].n) >= 1);
  assert.equal(await (await import("../../lib/research/pilot-admission")).decideFromStore(owner, enrollment, request, "2026-11-30"), "emergency_stop");
  console.log("pilot-admission: ok");
} finally {
  await owner.end();
  await cluster.stop();
}

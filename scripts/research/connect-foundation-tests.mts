import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { BUSINESS_CAPABILITIES, validateDataset, type DatasetDescriptor } from "../../lib/research/contract";
import { declaredTechnicalCapabilities, syncLimitations } from "../../lib/research/capabilities";
import { consentDecision } from "../../lib/research/consent";
import { ackDecision, buildEvidenceEnvelope, uncommittedResponseDisposition } from "../../lib/research/delivery";
import { allowsSyntheticDatabaseHost, assertDatabaseBoundary, integrationEnvironment } from "../../lib/research/environment";
import { duplicateIds, validateSubmission } from "../../lib/research/files/submission";
import { freshness, nextRunAt, scheduleAdmission, schedulePriority } from "../../lib/research/scheduler";
import { decryptSecret, encryptSecret, encryptSecretV2, reencryptPlan } from "../../lib/integrations/accounting/crypto";
import { assertProviderPermitted } from "../../lib/research/gate";

const dataset = (): DatasetDescriptor => ({
  key: "orders", label: "Orders", objectTypes: ["order"],
  identity: { field: "id", semantics: "account order id", scope: "account" },
  pagination: { kind: "cursor", maxPageSize: 50, reportsTotal: false },
  history: { available: true, note: "bounded" },
  incremental: { supported: false, note: "repeat a window" },
  deletion: { semantics: "unknown", note: "absence is not deletion" },
  listCompleteness: "summary", consistency: "none",
});

const base = dataset();
assert.deepEqual(validateDataset(base), []);
assert.deepEqual(validateDataset({ ...base, businessCapabilities: [{ capability: "commerce.orders", support: "declared" }] }), []);
assert.ok(validateDataset({ ...base, businessCapabilities: [{ capability: "commerce.orders", support: "primary" as "declared" }] }).length > 0);
assert.equal(BUSINESS_CAPABILITIES.includes("production.jobs"), true);
assert.equal(declaredTechnicalCapabilities("shopify", "orders")[0]?.support, "declared");
assert.equal(syncLimitations(base).absenceIsNotDeletion, true);
assert.equal(syncLimitations(base).updatedSince, false);

const now = "2026-11-30T00:00:00.000Z";
const row = { datasets: ["orders"], expiresAt: null, revokedAt: null, historyStart: "2026-01-01", historyEnd: "2026-12-31", crossTenantUse: false, modelTraining: false };
assert.equal(consentDecision(null, { dataset: "orders", now }), "absent");
assert.equal(consentDecision({ ...row, revokedAt: now }, { dataset: "orders", now }), "revoked");
assert.equal(consentDecision({ ...row, expiresAt: "2026-11-01T00:00:00.000Z" }, { dataset: "orders", now }), "expired");
assert.equal(consentDecision(row, { dataset: "orders", since: "2025-01-01", now }), "window");
assert.equal(consentDecision(row, { dataset: "orders", since: "2026-02-01", now }), "allow");
assert.equal(consentDecision({ ...row, crossTenantUse: true }, { dataset: "orders", now }), "cross_tenant");

assert.equal(schedulePriority("incremental") < schedulePriority("backfill"), true);
assert.equal(nextRunAt(new Date("2026-11-30T00:00:00.000Z"), 3600).toISOString(), "2026-11-30T01:00:00.000Z");
assert.equal(freshness(null, 3600, new Date()), "never");
assert.equal(freshness("2026-11-30T00:00:00.000Z", 3600, new Date("2026-11-30T03:00:00.000Z")), "stale");
assert.equal(scheduleAdmission({ paused: false, due: true, consent: "allow", connectionActive: true, liveRun: true, tenantLive: 0, tenantCap: 4, providerRunning: 0, providerCap: 2 }).reason, "duplicate");
assert.equal(scheduleAdmission({ paused: false, due: true, consent: "allow", connectionActive: true, liveRun: false, tenantLive: 4, tenantCap: 4, providerRunning: 0, providerCap: 2 }).reason, "tenant_cap");
assert.equal(scheduleAdmission({ paused: false, due: true, consent: "revoked", connectionActive: true, liveRun: false, tenantLive: 0, tenantCap: 4, providerRunning: 0, providerCap: 2 }).reason, "consent");
assert.equal(scheduleAdmission({ paused: false, due: true, consent: "allow", connectionActive: true, liveRun: false, tenantLive: 1, tenantCap: 4, providerRunning: 2, providerCap: 2 }).reason, "backpressure");

const saved = { ...process.env };
try {
  process.env.THREADFLO_INTEGRATION_ENVIRONMENT = "connect";
  process.env.THREADFLO_KEY_SCOPE = "connect";
  process.env.RESEARCH_LIVE_MODE = "authorized";
  assert.throws(() => assertDatabaseBoundary("postgres://worker@127.0.0.1/connect"), /live provider access is disabled/);
  process.env.RESEARCH_LIVE_MODE = "disabled";
  assert.doesNotThrow(() => assertDatabaseBoundary("postgres://worker@127.0.0.1/connect"));
  process.env.CONNECT_DATABASE_URL = "postgres://worker@127.0.0.1/connect";
  process.env.RESEARCH_WORKER_DATABASE_URL = "postgres://worker@127.0.0.1/connect";
  assert.throws(() => assertDatabaseBoundary("postgres://worker@127.0.0.1/connect"), /cannot share a database URL/);
  delete process.env.CONNECT_DATABASE_URL;
  delete process.env.RESEARCH_WORKER_DATABASE_URL;
  process.env.RESEARCH_CREDENTIAL_PRIVATE_KEYS = "research-key";
  process.env.CONNECT_CREDENTIAL_PRIVATE_KEYS = "connect-key";
  assert.throws(() => assertDatabaseBoundary("postgres://worker@127.0.0.1/connect"), /only RESEARCH_CREDENTIAL_PRIVATE_KEYS/);
  delete process.env.CONNECT_CREDENTIAL_PRIVATE_KEYS;
  delete process.env.RESEARCH_CREDENTIAL_PRIVATE_KEYS;
  process.env.CONNECT_SYNTHETIC = "1";
  process.env.NODE_ENV = "development";
  assert.throws(() => assertDatabaseBoundary("postgres://worker@db.supabase.co/postgres"), /hosted Supabase/);
  assert.equal(allowsSyntheticDatabaseHost("db", process.env), true);
  assert.throws(() => assertProviderPermitted({ id: "shopify", synthetic: false }, process.env), /Connect live provider access is disabled/);
  assert.equal(integrationEnvironment({}), "research");
} finally {
  process.env = saved;
}

assert.throws(() => validateSubmission({ declaredSource: "shopify", capability: "commerce.orders", columnMap: { Order: "id" }, importVersion: "1", evidenceClass: "uploaded" }, ["Order"]), /live provider id/);
validateSubmission({ declaredSource: "Palitu spreadsheet", capability: "commerce.orders", columnMap: { Order: "id" }, importVersion: "1", evidenceClass: "manual" }, ["Order"]);
assert.deepEqual(duplicateIds(["a", "b", "a"]), ["a"]);

const envelope = buildEvidenceEnvelope({
  event: "observation", tenantId: "t", businessId: null, connectionId: "c", provider: "shopify", providerAccountId: "shop",
  datasetKey: "orders", nativeId: "1", identityScope: "account", versionId: "v", sourceVersion: "9", observationId: "o",
  runId: "r", observedAt: now, completeness: "summary", sourceState: "present", outOfOrder: false, evidenceClass: "provider", verifiedProvider: true,
});
assert.equal(envelope.contractVersion, "1.1");
assert.equal(ackDecision(null, "receipt-1"), "missing");
assert.equal(ackDecision({ deliveredAt: null, receipt: null }, "receipt-1"), "ack");
assert.equal(ackDecision({ deliveredAt: now, receipt: "receipt-1" }, "receipt-1"), "replay");
assert.equal(ackDecision({ deliveredAt: now, receipt: "receipt-1" }, "receipt-2"), "conflict");
assert.equal(uncommittedResponseDisposition("revoked"), "discard");

const legacy = randomBytes(32);
const v1 = encryptSecret("legacy-token", legacy);
assert.equal(decryptSecret(v1, legacy), "legacy-token");
assert.equal(v1.startsWith("v1:"), true);
const kidKey = randomBytes(32).toString("base64");
const v2env = { TOKEN_ENCRYPTION_KEY_ID: "ops-1", TOKEN_ENCRYPTION_KEYS: `ops-1:${kidKey}` } as NodeJS.ProcessEnv;
const v2 = encryptSecretV2("rotated-token", v2env);
process.env.TOKEN_ENCRYPTION_KEYS = v2env.TOKEN_ENCRYPTION_KEYS;
process.env.TOKEN_ENCRYPTION_KEY_ID = "ops-1";
try {
  assert.equal(v2.startsWith("v2:ops-1:"), true);
  assert.equal(decryptSecret(v2, null), "rotated-token");
  assert.equal(decryptSecret(v1, legacy), "legacy-token");
  const plan = reencryptPlan([v1, v2, "plaintext"]);
  assert.deepEqual({ v1: plan.v1, v2: plan.v2, invalid: plan.invalid, writes: plan.writes }, { v1: 1, v2: 1, invalid: 1, writes: false });
  assert.throws(() => encryptSecretV2("x", { TOKEN_ENCRYPTION_KEY_ID: "ops-1", TOKEN_ENCRYPTION_KEYS: "ops-1:cGFzc3BocmFzZQ==" }), /32-byte/);
} finally {
  delete process.env.TOKEN_ENCRYPTION_KEYS;
  delete process.env.TOKEN_ENCRYPTION_KEY_ID;
}

console.log("connect-foundation: ok");

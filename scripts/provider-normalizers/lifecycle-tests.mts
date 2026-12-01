/**
 * Worker lifecycle against the in-memory destination. These checks are the defects called out
 * for the pilot: reauthorization, consent scope, stale deletion, tenant fail-closed, and ack meaning.
 * The destination is MemoryDestination. Persistent writes are the separate acceptance script.
 */
import assert from "node:assert/strict";
import { shopify } from "../../lib/research/adapters/shopify";
import { buildEvidenceEnvelope, type EvidenceEnvelope } from "../../lib/research/delivery";
import { ConnectSimulator } from "../../lib/provider-normalizers/fixtures/connect-sim";
import * as S from "../../lib/provider-normalizers/fixtures/scenario";
import { MemoryDestination, ProjectionWorker, currentRecords, emptyDestination, type ConnectTransport } from "../../lib/provider-normalizers/projection-worker";
import { salesByVariant } from "../../lib/provider-normalizers/reports";

let tick = Date.parse("2026-11-26T00:00:00Z");
const clock = () => new Date((tick += 1000)).toISOString();
const window = { from: "2026-11-01T00:00:00Z", to: "2026-12-01T00:00:00Z", days: 30 };
const shopCreds = { access_token: "shpat_synthetic", refresh_token: "synthetic", refresh_expires_at: "2099-01-01T00:00:00Z" };
const passed: string[] = [];
async function check(label: string, work: () => Promise<void>) {
  await work();
  passed.push(label);
  console.log(`PASS ${label}`);
}

const sim = new ConnectSimulator(S.TENANT, S.BUSINESS, clock);
const stage: S.ScenarioStage = { o2Version: 2, stockContradiction: false };
await sim.collect({ adapter: shopify, transport: S.shopifyTransport(stage), account: S.SHOP_A.id, host: S.SHOP_A.host, credentials: shopCreds, dataset: "orders", pageSize: 10 });
const destination = new MemoryDestination(emptyDestination(S.BUSINESS, "synthetic_isolated"));
const worker = new ProjectionWorker(sim, destination, { now: clock, scan: 500 });
await worker.drain(50);
const before = Object.keys(destination.state.subjects).length;
assert.ok(before > 0, "orders projected");

await check("revocation does not keep the account out after a later consent", async () => {
  sim.revoke("shopify.research", S.SHOP_A.id);
  await worker.drain(20);
  const held = salesByVariant(destination.state, window, clock());
  assert.equal(held.rows.length, 0);
  assert.equal(held.coverage.providers[0].state, "revoked");
  const observations = sim.outbox.filter((row) => row.envelope.event === "observation" && row.envelope.providerAccountId === S.SHOP_A.id);
  sim.revoked.clear();
  observations.slice(1).forEach((row, index) => sim.outbox.push({
    envelope: { ...row.envelope, deliveryId: `observation:reauth-${index}`, consentId: "consent_reauthorized" },
    deliveredAt: null, receipt: null, suppressed: false,
  }));
  await worker.drain(50);
  const visible = salesByVariant(destination.state, window, clock());
  assert.ok(visible.rows.length > 0, "the later consent is projected");
  assert.equal(visible.coverage.providers[0].state, "active");
  assert.ok(Object.values(destination.state.subjects).some((subject) => subject.consentId !== "consent_reauthorized"));
});

await check("a consent purge removes that consent and leaves a later consent", async () => {
  const kept = Object.values(destination.state.subjects).filter((subject) => subject.consentId === "consent_reauthorized").length;
  assert.ok(kept > 0);
  sim.outbox.push({
    envelope: buildEvidenceEnvelope({
      event: "privacy_purge", deliveryId: "privacy_purge:old-consent", tenantId: S.TENANT, businessId: S.BUSINESS,
      connectionId: null, provider: "shopify.research", providerAccountId: S.SHOP_A.id, datasetKey: null, objectType: null,
      nativeId: null, identityScope: null, parentKey: null, recordId: null, versionId: null, versionNo: null, payloadHash: null,
      sourceVersion: null, synthetic: true, observationId: null, sourceCreatedAt: null, sourceUpdatedAt: null, observedAt: clock(),
      runId: null, completeness: null, runCompleteness: null, sourceState: null, outOfOrder: false, evidenceClass: null,
      verifiedProvider: false, evidenceOrigin: null, purpose: null, consentId: `consent_shopify.research_${S.SHOP_A.id}`,
      sensitiveRestricted: false, subprocessors: [], thirdPartyAi: false,
    }),
    deliveredAt: null, receipt: null, suppressed: false,
  });
  await worker.drain(20);
  const remaining = Object.values(destination.state.subjects);
  assert.ok(remaining.every((subject) => subject.consentId === "consent_reauthorized"));
  assert.equal(remaining.length, kept);
});

await check("an older deletion does not replace a newer source state", async () => {
  const order = Object.values(destination.state.subjects).find((subject) => subject.kind === "commerce_order")!;
  const source = sim.outbox.find((row) => row.envelope.nativeId === order.key.externalId && row.envelope.event === "observation")!;
  sim.outbox.push({
    envelope: buildEvidenceEnvelope({
      ...source.envelope, event: "deletion", deliveryId: "deletion:stale-0001", sourceState: "deleted",
      sourceUpdatedAt: "2020-01-01T00:00:00Z", observationId: null, runId: null, versionNo: null,
    }),
    deliveredAt: null, receipt: null, suppressed: false,
  });
  await worker.drain(20);
  assert.equal(order.sourceState, "present");
  assert.ok(currentRecords(destination.state).some((row) => row.subject.identityId === order.identityId));
});

await check("a blank or other business fails closed and does not acknowledge", async () => {
  const known = sim.outbox.find((row) => row.envelope.event === "observation" && row.deliveredAt)!;
  const beforeStatus = destination.state.inbox[known.envelope.deliveryId].status;
  sim.outbox.push({
    envelope: { ...known.envelope, businessId: "", deliveryId: known.envelope.deliveryId },
    deliveredAt: null, receipt: null, suppressed: false,
  });
  sim.outbox.push({
    envelope: { ...known.envelope, businessId: "someone-else", deliveryId: "observation:other-business" },
    deliveredAt: null, receipt: null, suppressed: false,
  });
  await worker.drain(20);
  assert.equal(destination.state.inbox[known.envelope.deliveryId].status, beforeStatus);
  const other = sim.outbox.find((row) => row.envelope.deliveryId === "observation:other-business")!;
  assert.equal(other.deliveredAt, null);
  assert.equal(destination.state.inbox[other.envelope.deliveryId].status, "held");
});

await check("a missing acknowledgement is not a successful delivery", async () => {
  const target = sim.outbox.find((row) => row.envelope.deliveryId === "observation:reauth-0")!;
  target.deliveredAt = null;
  target.receipt = null;
  destination.state.inbox[target.envelope.deliveryId].status = "applied";
  const transport: ConnectTransport = {
    pendingEvidence: (limit) => sim.pendingEvidence(limit),
    evidenceSource: (id, business) => sim.evidenceSource(id, business),
    acknowledgeEvidence: async (id, receipt) => id === target.envelope.deliveryId ? "missing" : sim.acknowledgeEvidence(id, receipt),
  };
  const once = new ProjectionWorker(transport, destination, { now: clock, scan: 500 });
  const batch = await once.runBatch(20);
  assert.ok((batch.effects.ack_missing ?? 0) >= 1);
  assert.equal(destination.state.inbox[target.envelope.deliveryId].status, "applied");
  assert.equal(destination.state.inbox[target.envelope.deliveryId].lastError, "ack_missing");
  assert.equal(target.deliveredAt, null);
});

await check("the newest ambiguous normalizer is not hidden by an older one", () => {
  const subject = Object.values(destination.state.subjects).find((item) => item.kind === "commerce_order")!;
  const older = Object.entries(subject.projection.currentBySubject)[0];
  subject.projection.currentBySubject[JSON.stringify([subject.material, "shopify.orders", "9.0.0"])] = {
    sourceVersionId: null, selection: "ambiguous", freshnessAt: clock(),
  };
  const visible = currentRecords(destination.state).filter((row) => row.subject.identityId === subject.identityId);
  assert.equal(visible.length, 0);
  delete subject.projection.currentBySubject[JSON.stringify([subject.material, "shopify.orders", "9.0.0"])];
  assert.ok(older);
});

await check("a held foreign delivery does not stop a later observation", async () => {
  const fresh = new ConnectSimulator(S.TENANT, S.BUSINESS, clock);
  await fresh.collect({ adapter: shopify, transport: S.shopifyTransport(stage), account: S.SHOP_A.id, host: S.SHOP_A.host, credentials: shopCreds, dataset: "orders", pageSize: 10 });
  const foreign: EvidenceEnvelope = { ...fresh.outbox[0].envelope, businessId: "someone-else", deliveryId: "observation:foreign-head" };
  fresh.outbox.unshift({ envelope: foreign, deliveredAt: null, receipt: null, suppressed: false });
  const local = new MemoryDestination(emptyDestination(S.BUSINESS, "synthetic_isolated"));
  await new ProjectionWorker(fresh, local, { now: clock, scan: 50 }).drain(1);
  assert.equal(local.state.inbox[foreign.deliveryId].status, "held");
  assert.equal(fresh.outbox[0].deliveredAt, null);
  assert.ok(Object.keys(local.state.subjects).length > 0);
});

console.log(`lifecycle ${passed.length} checks`);

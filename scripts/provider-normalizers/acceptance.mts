/**
 * End-to-end SYNTHETIC acceptance: collection -> evidence -> payload read -> normalization -> identity ->
 * projection -> replay -> reports -> revocation and purge. Real adapters, fixture transports, in-memory
 * Connect and an isolated synthetic destination. Golden figures: lib/provider-normalizers/fixtures/golden-results.json.
 *   node --import tsx scripts/provider-normalizers/acceptance.mts [--write-results]
 */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { shopify } from "../../lib/research/adapters/shopify";
import { razorpay } from "../../lib/research/adapters/razorpay";
import { syntheticShiprocket } from "../../lib/research/adapters/shiprocket";
import { canonicalJson, parseLossless, payloadHash } from "../../lib/research/json";
import { NORMALIZERS } from "../../lib/provider-normalizers/index";
import { ConnectSimulator } from "../../lib/provider-normalizers/fixtures/connect-sim";
import * as S from "../../lib/provider-normalizers/fixtures/scenario";
import { canonicalInstant, projectionSubjectKey } from "../../lib/canonical/projection";
import { MemoryDestination, ProjectionWorker, currentRecords, emptyDestination, type EvidenceSourceRow } from "../../lib/provider-normalizers/projection-worker";
import { reconcile } from "../../lib/provider-normalizers/reconciliation";
import { inventoryHealth, orderPaymentReconciliation, salesByVariant, settlementDiscrepancies, shippingReports } from "../../lib/provider-normalizers/reports";

const golden = JSON.parse(readFileSync(new URL("../../lib/provider-normalizers/fixtures/golden-results.json", import.meta.url), "utf8"));
const window = golden.window;
let tick = Date.parse("2026-11-26T00:00:00Z");
const clock = () => new Date((tick += 1000)).toISOString().replace(".000Z", "Z");
const passed: string[] = [];
async function check(label: string, work: () => unknown | Promise<unknown>) {
  await work();
  passed.push(label);
  console.log(`PASS ${label}`);
}

const sim = new ConnectSimulator(S.TENANT, S.BUSINESS, clock);
let sourceReads = 0;
const counted = { ...sim, pendingEvidence: (n: number) => sim.pendingEvidence(n), acknowledgeEvidence: (d: string, r: string) => sim.acknowledgeEvidence(d, r),
  evidenceSource: async (id: string, businessId: string): Promise<EvidenceSourceRow | null> => { sourceReads += 1; return sim.evidenceSource(id, businessId); }, confirmAuthorization: (id: string) => sim.confirmAuthorization(id) };
const stage: S.ScenarioStage = { o2Version: 2, stockContradiction: false };
const shopCreds = { access_token: "shpat_synthetic", refresh_token: "synthetic", refresh_expires_at: "2099-01-01T00:00:00Z" };
const razorCreds = { access_token: "eyJhbGciOiJSUzI1NiJ9.eyJzeW50aGV0aWMiOnRydWV9.synthetic", refresh_token: "synthetic", account_id: S.RAZORPAY_ACCOUNT, issuer_merchant: "synthetic", granted_scope: "read_only" };
const sr = (a: "A" | "B") => ({ access_token: `fixture-shiprocket-${a}`, company_id: `SYN-SR-${a}`, write_access_exception_reference: "SYNTHETIC-ONLY" });

async function collectShopify(datasets = ["orders", "products", "inventory", "locations"], shops = [S.SHOP_A, S.SHOP_B]) {
  for (const shop of shops) for (const dataset of datasets) {
    if (shop === S.SHOP_B && !["orders", "locations"].includes(dataset)) continue;
    await sim.collect({ adapter: shopify, transport: S.shopifyTransport(stage), account: shop.id, host: shop.host, credentials: shopCreds, dataset, pageSize: 4 });
  }
}
async function collectRazorpay() {
  for (const dataset of ["payments", "refunds", "settlements", "settlement_reconciliation"])
    await sim.collect({ adapter: razorpay, transport: S.razorpayTransport(), account: S.RAZORPAY_ACCOUNT, credentials: razorCreds, dataset, mode: "range", since: "2026-11-01", until: "2026-12-01", pageSize: 3 });
}
async function collectShiprocket() {
  for (const a of ["A", "B"] as const) for (const dataset of a === "A" ? ["orders", "shipments", "tracking"] : ["orders", "shipments"])
    await sim.collect({ adapter: syntheticShiprocket, transport: S.shiprocketTransport(), account: `SYN-SR-${a}`, credentials: sr(a), dataset, pageSize: 4 });
}

// ------------------------------------------------------------------ 1-2 collection and evidence
await collectShopify();
await collectRazorpay();
await collectShiprocket();

await check("1 original fixture records are collected through the real adapters and preserved immutably", () => {
  assert.ok(sim.records.size >= 40, `records ${sim.records.size}`);
  for (const r of sim.records.values()) for (const v of r.versions) assert.equal(payloadHash(parseLossless(v.text)), v.hash);
  const o6 = [...sim.records.values()].find((r) => r.nativeId === S.ORDER.O6)!;
  assert.equal((JSON.parse(o6.versions[0].text).lineItems.nodes as unknown[]).length, 12, "nested line-item pagination assembled by the adapter");
});

await check("2 evidence is emitted as Connect 1.2 envelopes, labelled synthetic and never verified provider evidence", () => {
  assert.ok(sim.outbox.length >= sim.records.size);
  for (const { envelope } of sim.outbox) {
    assert.equal(envelope.contractVersion, "1.2");
    assert.equal(envelope.synthetic, true);
    assert.equal(envelope.verifiedProvider, false);
    assert.equal(envelope.evidenceClass, "synthetic");
    assert.ok(Object.hasOwn(envelope, "sourceUpdatedAt"));
  }
});

await check("2b a merchant destination refuses synthetic evidence and acknowledges nothing", async () => {
  const merchant = new ProjectionWorker(counted, new MemoryDestination(emptyDestination(S.BUSINESS, "merchant")), { now: clock });
  const batch = await merchant.runBatch(10);
  assert.deepEqual(Object.keys(batch.effects), ["synthetic_not_merchant_evidence"]);
  assert.equal((await sim.pendingEvidence(10_000)).length, sim.outbox.length);
});

// ------------------------------------------------------------------ 3-6 retrieval, normalization, identity, projection
const destination = new MemoryDestination(emptyDestination(S.BUSINESS, "synthetic_isolated"));
const firstObservation = sim.outbox[0].envelope.deliveryId;
const crashOnce = new Set([sim.outbox[1].envelope.deliveryId]);
sim.dropAckOnce.add(firstObservation);
const worker = new ProjectionWorker(counted, destination, { now: clock, failAfterApply: (id) => crashOnce.delete(id) });
const firstDrain = await worker.drain(25);

await check("3 payloads are read through evidence_source, once per delivery, and hash-checked against the envelope", () => {
  assert.equal(sourceReads, sim.outbox.length);
  assert.equal(firstDrain.totals.ack_lost, 1);
  assert.equal(firstDrain.totals.crash_after_apply, 1);
  assert.equal(firstDrain.totals.already_applied, 2, "lost ack and crash after apply are re-acknowledged, not re-applied");
});

await check("4 records normalize into Agent 2's NormalizedRecord kinds with provenance", () => {
  const kinds: Record<string, number> = {};
  for (const { record } of currentRecords(destination.state)) {
    kinds[`${record.provider}.${record.kind}`] = (kinds[`${record.provider}.${record.kind}`] ?? 0) + 1;
    assert.equal(record.originalRef.sourceVersionId, record.sourceVersionId);
    assert.ok(record.normalizerId && record.normalizerVersion && record.collectedAt);
    assert.equal(record.attributes.evidence_synthetic?.state, "value");
  }
  assert.deepEqual(kinds, {
    "shopify.commerce_order": 7, "shopify.commerce_line": 18, "shopify.refund": 2, "shopify.catalogue_product": 3, "shopify.catalogue_variant": 4,
    "shopify.inventory_snapshot": 12, "razorpay.payment": 7, "razorpay.refund": 2, "razorpay.settlement": 2, "razorpay.settlement_allocation": 5,
    "shiprocket.commerce_order": 6, "shiprocket.shipment": 7, "shiprocket.return_record": 1, "shiprocket.tracking_event": 13,
  });
  const reasons = destination.state.issues.map((i) => i.reason).sort();
  assert.deepEqual(reasons, ["no_canonical_kind:location", "no_canonical_kind:location", "no_canonical_kind:location", "tracking_unavailable"]);
});

await check("5 identities are scoped by provider account: the same native id in two accounts is two subjects", () => {
  const o1 = Object.values(destination.state.subjects).filter((s) => s.key.objectType === "order" && s.key.externalId === S.ORDER.O1);
  assert.deepEqual(o1.map((s) => s.key.providerAccountId).sort(), [S.SHOP_A.id, S.SHOP_B.id]);
  const sr5001 = Object.values(destination.state.subjects).filter((s) => s.key.provider === "shiprocket" && s.key.objectType === "order" && s.key.externalId === "5001");
  assert.equal(sr5001.length, 2);
  for (const s of Object.values(destination.state.subjects)) assert.equal(s.key.businessId, S.BUSINESS);
});

const subjectsAfterFirst = Object.keys(destination.state.subjects).length;
const versionsAfterFirst = Object.values(destination.state.subjects).reduce((n, s) => n + s.projection.versions.length, 0);
await check("6 observations project once; every delivery is acknowledged only after its write", async () => {
  assert.equal((await sim.pendingEvidence(10_000)).length, 0);
  assert.ok(Object.values(destination.state.inbox).every((e) => e.status === "acknowledged"));
  assert.equal(versionsAfterFirst, subjectsAfterFirst);
});

// ------------------------------------------------------------------ 7 replay
await collectShopify();
await collectRazorpay();
await collectShiprocket();
const replay = await worker.drain(50);
await check("7 a repeated collection of unchanged data refreshes freshness without new business records", () => {
  // An inventory item with no levels has nothing to project; that is not a new version either.
  assert.deepEqual(Object.keys(replay.totals).filter((k) => !["issues_recorded", "nothing_to_project"].includes(k)), ["freshness_only"]);
  assert.equal(Object.keys(destination.state.subjects).length, subjectsAfterFirst);
  assert.equal(Object.values(destination.state.subjects).reduce((n, s) => n + s.projection.versions.length, 0), versionsAfterFirst);
});
await check("7b Connect re-delivery of already applied observations is idempotent on the canonical receipt", async () => {
  const count = sim.redeliver((e) => e.provider === "razorpay.research");
  const again = await worker.drain(50);
  assert.ok(count > 0);
  assert.deepEqual(Object.keys(again.totals), ["freshness_only"]);
  assert.equal(Object.keys(destination.state.subjects).length, subjectsAfterFirst);
});

// ------------------------------------------------------------------ 8 reports against hand-prepared goldens
const recon = reconcile(destination.state, S.SYNTHETIC_HUMAN_DECISIONS);
const refreshedAt = "2026-11-30T00:00:00Z";
const sales = salesByVariant(destination.state, window, refreshedAt);
const health = inventoryHealth(destination.state, recon, window, refreshedAt);
const payments = orderPaymentReconciliation(destination.state, recon, refreshedAt);
const settlements = settlementDiscrepancies(destination.state, refreshedAt);
const shipping = shippingReports(destination.state, recon, refreshedAt);

await check("8a Shopify sales by variant, best sellers and velocity match the golden figures", () => {
  for (const [key, g] of Object.entries<any>(golden.salesByVariant)) {
    if (key === "excluded") continue;
    const row = sales.rows.find((r) => (r.variantRef ?? "unattributed") === key)!;
    assert.ok(row, key);
    assert.equal(row.rank, g.rank, key);
    assert.equal(row.unitsCurrent, g.unitsCurrent, key);
    assert.equal(row.grossLineAmount?.minor, g.grossLineAmount, key);
    if (g.discountAllocated) assert.equal(row.discountAllocated?.minor, g.discountAllocated, key);
    if (g.velocity) assert.deepEqual([row.velocityPerDay.numerator, row.velocityPerDay.denominator], g.velocity, key);
  }
  assert.ok(sales.assumptions.some((a) => a.includes("Cancelled orders excluded (1 lines)")));
  assert.equal(sales.coverage.synthetic, true);
});

await check("8b inventory, days of cover, slow movers and missing inventory match the golden figures", () => {
  for (const [variant, g] of Object.entries<any>(golden.inventoryHealth)) {
    const row = health.rows.find((r) => r.variantRef === variant)!;
    assert.equal(row.availableToSell, g.availableToSell, variant);
    assert.equal(row.unitsSold, g.unitsSold, variant);
    assert.deepEqual(row.daysOfCover && row.daysOfCover !== "no_outbound_sales" ? [row.daysOfCover.numerator, row.daysOfCover.denominator] : row.daysOfCover, g.daysOfCover, variant);
    assert.deepEqual(row.flags, g.flags, variant);
  }
});

await check("8c order-to-payment, unmatched payments and refund checks match the golden figures", () => {
  for (const [key, g] of Object.entries<any>(golden.orderToPayment)) {
    const [shop, order] = [key.slice(0, 1), key.slice(2)];
    const row = payments.orders.rows.find((r) => r.orderRef === order && r.shopifyAccount === (shop === "A" ? S.SHOP_A.id : S.SHOP_B.id))!;
    assert.equal(row.status, g.status, key);
    if ("netCaptured" in g) assert.equal(row.netCaptured?.minor ?? null, g.netCaptured, key);
    if (g.verifiedPayments) assert.deepEqual(row.verifiedPayments, g.verifiedPayments, key);
    if (g.candidatePayments) assert.deepEqual(row.candidatePayments.map((c) => c.paymentRef), g.candidatePayments, key);
    if (g.gatewayRefunds) assert.equal(row.gatewayRefunds?.minor, g.gatewayRefunds, key);
    if (g.shopifyRefunds) assert.equal(row.shopifyRefunds?.minor, g.shopifyRefunds, key);
    if ("refundDiscrepancy" in g) assert.equal(row.refundDiscrepancy, g.refundDiscrepancy, key);
    if (g.notes) assert.deepEqual(row.notes.filter((n) => n.startsWith("shopify")), g.notes, key);
  }
  assert.deepEqual(Object.fromEntries(payments.unmatchedPayments.rows.map((r) => [r.paymentRef, r.captureStage])), golden.unmatchedPayments);
  assert.ok(payments.orders.unresolvedLinkIds.length > 0, "candidates are reported as unresolved");
});

await check("8d gateway settlement discrepancies match the golden figures; bank receipt stays unproven", () => {
  for (const [id, g] of Object.entries<any>(golden.settlements)) {
    const row = settlements.rows.find((r) => r.settlementRef === id)!;
    assert.deepEqual([row.reportedAmount?.minor, row.credits?.minor, row.debits?.minor, row.fees?.minor, row.expectedFromEntries?.minor, row.difference?.minor, row.gatewayStatus, row.bankReceipt],
      [g.reported, g.credits, g.debits, g.fees, g.expected, g.difference, g.gatewayStatus, g.bankReceipt], id);
  }
  assert.equal(settlements.status, "discrepancy_found");
});

await check("8e delivery, courier RTO, unresolved shipments, COD exposure and shipping cost match the golden figures", () => {
  for (const [courier, g] of Object.entries<any>(golden.delivery)) {
    const row = shipping.delivery.rows.find((r) => r.courier === courier)!;
    for (const [k, v] of Object.entries(g)) {
      if (k === "rtoRate") assert.deepEqual([row.rtoRate!.numerator, row.rtoRate!.denominator], v, courier);
      else assert.equal((row as any)[k], v, `${courier}.${k}`);
    }
  }
  assert.deepEqual(shipping.unresolvedShipments.rows.map((r) => r.shipmentRef), golden.unresolvedShipments);
  for (const [id, g] of Object.entries<any>(golden.codExposure)) {
    const row = shipping.codExposure.rows.find((r) => r.shipmentRef === id)!;
    assert.equal(row.codAmount?.minor, g.codAmount); assert.equal(row.remittance, g.remittance);
  }
  assert.ok(shipping.shippingCost.assumptions.some((a) => a.includes(`Reported freight total ${golden.shippingCost.freightTotal}`)));
  assert.deepEqual(shipping.shippingCost.missing, golden.shippingCost.missingFreight.map((s: string) => `freight:${s}`));
});

await check("8f relationships: deterministic same-account keys verify; cross-provider claims stay candidates until a person decides", () => {
  const verifiedMethods = new Set(recon.links.filter((l) => l.status === "verified").map((l) => l.method));
  assert.deepEqual([...verifiedMethods].sort(), ["deterministic_key", "human_review"]);
  for (const l of recon.links.filter((x) => x.ruleId === "razorpay.notes.shopify_order_id" || x.ruleId === "shiprocket.channel_order_id")) assert.notEqual(l.status, "verified");
  assert.equal(recon.links.filter((l) => l.relation === "settles" && l.status === "verified").length, 5);
  assert.equal(recon.links.filter((l) => l.relation === "returns" && l.status === "verified").length, 2);
  assert.equal(recon.allocations.length, 4, "captured payments allocated to the orders they verifiably pay");
  assert.deepEqual(recon.duplicateSkus.map((g) => [g.sku, g.subjectIds.length]), golden.reconciliation.duplicateSkus.map((g: any) => [g.sku, g.variants]));
  assert.deepEqual(recon.sharedNativeIds.map((s) => `${s.provider} ${s.objectType} ${s.externalId} in ${s.identities.length} accounts`).sort(), [...golden.reconciliation.sharedNativeIds].sort());
  assert.equal(recon.refusals.length, 0);
});

// ------------------------------------------------------------------ out-of-order, contradiction, upgrade
await check("out-of-order: an older source version arriving later is stored but does not become current", async () => {
  stage.o2Version = 1;
  await collectShopify(["orders"], [S.SHOP_A]);
  await worker.drain(50);
  const o2 = Object.values(destination.state.subjects).find((s) => s.key.providerAccountId === S.SHOP_A.id && s.key.objectType === "order" && s.key.externalId === S.ORDER.O2)!;
  assert.equal(o2.projection.versions.length, 2);
  assert.equal(o2.projection.versions.find((v) => v.sourceUpdatedAt === canonicalInstant("2026-11-05T06:00:00Z"))!.outOfOrder, true);
  const current = currentRecords(destination.state).find((c) => c.subject === o2 || c.subject.identityId === o2.identityId)!;
  assert.equal(current.record.money.current_total.state === "value" && current.record.money.current_total.value.minor, BigInt(70000));
  stage.o2Version = 2;
});

await check("contradictory stock: two quantities at one location and one instant stay a stock conflict; the report has no sellable quantity and the same record is ordered by lineage version", async () => {
  stage.stockContradiction = true;
  await collectShopify(["inventory"], [S.SHOP_A]);
  await worker.drain(50);
  const r = reconcile(destination.state, S.SYNTHETIC_HUMAN_DECISIONS);
  assert.deepEqual(r.stockConflicts.map((c) => [c.location, c.kind, c.quantities]), [["gid://shopify/Location/1", "available_to_sell", ["10", "9"]]]);
  // Contract 1.1.0 orders equal source times by lineage version on the same record, so the pointer is not ambiguous. Both quantities remain a stock conflict.
  assert.deepEqual(r.ambiguousCurrent, []);
  const contradicted = Object.values(destination.state.subjects).filter((s) => s.key.parentKey === "gid://shopify/InventoryLevel/50111" && s.key.externalId === "available");
  assert.equal(contradicted.length, 1);
  assert.equal(Object.values(contradicted[0].projection.currentBySubject)[0]?.selection, "lineage_version");
  const v1 = inventoryHealth(destination.state, r, window, refreshedAt).rows.find((x) => x.variantRef === S.VARIANT.V1)!;
  assert.deepEqual([v1.availableToSell, v1.coverStatus, v1.flags], [null, "insufficient_evidence", ["stock_conflict"]]);
});

await check("normalizer upgrade: a new version writes its own pointer and the old version stays readable", async () => {
  const base = NORMALIZERS.find((n) => n.provider === "razorpay" && n.objectTypes.includes("settlement"))!;
  const upgraded = { ...base, version: "1.1.0", normalize: (src: Parameters<typeof base.normalize>[0], at: string) => {
    const out = base.normalize(src, at);
    return { ...out, records: out.records.map((r) => ({ ...r, normalizerVersion: "1.1.0" })) };
  } };
  const rebuild = new ProjectionWorker(counted, destination, { now: clock, resolve: (p, o) => (p === "razorpay" && o === "settlement" ? upgraded : NORMALIZERS.find((n) => n.provider === p && n.objectTypes.includes(o)) ?? null) });
  sim.redeliver((e) => e.objectType === "settlement");
  await rebuild.drain(50);
  const setl = Object.values(destination.state.subjects).find((s) => s.key.objectType === "settlement" && s.key.externalId === "setl_1")!;
  assert.deepEqual(Object.keys(setl.projection.currentBySubject).sort(), [
    projectionSubjectKey({ identityMaterial: setl.material, normalizerId: "razorpay.v1.settlement", normalizerVersion: "1.0.0" }),
    projectionSubjectKey({ identityMaterial: setl.material, normalizerId: "razorpay.v1.settlement", normalizerVersion: "1.1.0" }),
  ].sort());
  assert.equal(currentRecords(destination.state).find((c) => c.subject.identityId === setl.identityId)!.record.normalizerVersion, "1.1.0");
  assert.equal(currentRecords(destination.state, () => "1.0.0").find((c) => c.subject.identityId === setl.identityId)!.record.normalizerVersion, "1.0.0");
});

await check("security: the destination holds normalized facts, not provider payloads", () => {
  const text = canonicalJson(JSON.parse(JSON.stringify(destination.state, (_k, v) => (typeof v === "bigint" ? v.toString() : v))));
  for (const needle of ["descriptionHtml", "<p>Synthetic</p>", "shpat_", "access_token", "SYNUTR0001", "cdn.synthetic.test"]) assert.ok(!text.includes(needle), needle);
});

// ------------------------------------------------------------------ 9 lifecycle: cancellation, deletion, revocation, purge
await check("9a batch cancellation leaves work pending; source cancellation and deletion propagate; deletion tombstones and touches no operational table", async () => {
  sim.markSource("shopify.research", S.SHOP_A.id, "order", S.ORDER.O6, "cancelled");
  sim.markSource("shopify.research", S.SHOP_A.id, "order", S.ORDER.O5, "deleted");
  const stop = new AbortController();
  stop.abort();
  const cancelled = await worker.runBatch(10, stop.signal);
  assert.deepEqual([cancelled.stoppedBy, cancelled.processed, (await sim.pendingEvidence(10)).length], ["cancelled", 0, 2]);
  const out = await worker.drain(10);
  assert.deepEqual(out.totals, { source_cancelled: 1, source_deleted: 1 });
  const subjects = Object.values(destination.state.subjects).filter((s) => s.key.providerAccountId === S.SHOP_A.id);
  assert.equal(subjects.find((s) => s.key.externalId === S.ORDER.O6)!.sourceState, "cancelled");
  assert.ok(!currentRecords(destination.state).some((c) => c.record.identity!.externalId === S.ORDER.O5 && c.record.providerAccountId === S.SHOP_A.id));
  assert.ok(subjects.filter((s) => s.sourceKey.includes(S.ORDER.O5)).every((s) => Object.keys(s.records).length === 0));
});

await check("9b consent revocation quarantines the account, suppresses queued evidence and removes it from reports", async () => {
  await collectRazorpay();
  sim.revoke("razorpay.research", S.RAZORPAY_ACCOUNT);
  const out = await worker.drain(50);
  assert.deepEqual(out.totals, { account_quarantine: 1 });
  const after = orderPaymentReconciliation(destination.state, reconcile(destination.state, S.SYNTHETIC_HUMAN_DECISIONS), refreshedAt);
  assert.equal(after.orders.coverage.providers.find((p) => p.provider === "razorpay")!.state, "revoked");
  assert.ok(after.orders.rows.every((r) => r.verifiedPayments.length === 0));
  await assert.rejects(sim.evidenceSource([...sim.observations.values()].find((o) => o.recordId === [...sim.records.values()].find((r) => r.provider === "razorpay.research")!.id)!.id), /consent_revoked/);
});

await check("9c consent-specific privacy purge removes that account's projected subjects only", async () => {
  const before = Object.values(destination.state.subjects).length;
  sim.privacyPurge("razorpay.research", S.RAZORPAY_ACCOUNT);
  await worker.drain(10);
  const left = Object.values(destination.state.subjects);
  assert.equal(left.filter((s) => s.key.provider === "razorpay").length, 0);
  assert.equal(before - left.length, 16);
  assert.ok(left.some((s) => s.key.provider === "shopify"));
  assert.equal(destination.state.purges.at(-1)!.subjectsRemoved, 16);
});

await check("9d tenant-wide purge removes every projected subject and refuses later evidence for the business", async () => {
  sim.tenantPurge();
  await worker.drain(10);
  assert.equal(Object.keys(destination.state.subjects).length, 0);
  assert.equal(destination.state.issues.length, 0);
  await collectShiprocket();
  const late = await worker.drain(50);
  assert.deepEqual(Object.keys(late.totals), ["tenant_purged"]);
  assert.equal(Object.keys(destination.state.subjects).length, 0);
});

if (process.argv.includes("--write-results")) {
  const json = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x), 2);
  writeFileSync(new URL("../../docs/architecture/provider-normalizers/evidence/report-fixtures.json", import.meta.url),
    json({ _note: "SYNTHETIC report outputs from scripts/provider-normalizers/acceptance.mts, step 8. Typed by lib/provider-normalizers/reports.ts.", sales, health, payments, settlements, shipping, reconciliation: { ...recon, links: recon.links.length, linksByStatus: Object.fromEntries(["verified", "candidate", "superseded"].map((s) => [s, recon.links.filter((l) => l.status === s).length])) } }) + "\n");
}
console.log(`\n${passed.length} acceptance checks passed. Synthetic evidence only; no merchant accuracy is claimed.`);

/**
 * Report figures must not look complete when the evidence is not.
 * Synthetic records only. No merchant destination and no live provider.
 */
import assert from "node:assert/strict";
import { CANONICAL_CONTRACT_VERSION, type NormalizedRecord } from "../../lib/canonical/normalize";
import { money } from "../../lib/canonical/money";
import { present } from "../../lib/canonical/presence";
import type { IdentityKey } from "../../lib/canonical/identity";
import { emptyDestination, type DestinationState, type Subject } from "../../lib/provider-normalizers/projection-worker";
import type { ReconciliationResult } from "../../lib/provider-normalizers/reconciliation";
import { inventoryHealth, orderPaymentReconciliation, salesByVariant, shippingReports } from "../../lib/provider-normalizers/reports";

const business = "11111111-1111-4111-8111-111111111111";
const shop = "gid://shopify/Shop/9001";
const window = { from: "2026-11-01T00:00:00Z", to: "2026-12-01T00:00:00Z", days: 30 };
const at = "2026-11-26T00:00:00Z";
const emptyRecon = (): ReconciliationResult => ({ links: [], allocations: [], refusals: [], unresolvedReferences: [], duplicateSkus: [], sharedNativeIds: [], stockConflicts: [], ambiguousCurrent: [] });

function identity(provider: string, account: string, objectType: string, externalId: string): IdentityKey {
  return { businessId: business, provider, providerAccountId: account, scope: "account", datasetKey: null, objectType, parentKey: null, externalId };
}

function record(partial: Pick<NormalizedRecord, "kind" | "provider" | "providerAccountId" | "objectType"> & Partial<NormalizedRecord> & { externalId: string }): NormalizedRecord {
  const id = identity(partial.provider, partial.providerAccountId, partial.objectType, partial.externalId);
  return {
    contractVersion: CANONICAL_CONTRACT_VERSION, businessId: business, datasetKey: null, identity: id, referencedKeys: [],
    occurredAt: "2026-11-10T00:00:00Z", sourceUpdatedAt: "2026-11-10T00:00:00Z", collectedAt: at, normalizedAt: at,
    sourceVersionId: `ver-${partial.externalId}`, sourceRecordVersion: null, normalizerId: "test", normalizerVersion: "1.0.0",
    currency: "INR", timezone: null, financialBasis: "unknown", completeness: "summary", evidenceQuality: "file_import",
    originalRef: { sourceVersionId: `ver-${partial.externalId}` }, money: {}, quantity: {}, quantityKind: null, attributes: {},
    ...partial,
  };
}

function place(state: DestinationState, row: NormalizedRecord) {
  const material = row.identity!.externalId + row.kind;
  const subject: Subject = {
    identityId: material, material, key: row.identity!, kind: row.kind, sourceKey: "[]", consentId: "consent-a", lifecycleAt: row.sourceUpdatedAt,
    projection: {
      businessId: business, versions: [], receipts: [],
      currentBySubject: { [JSON.stringify([material, row.normalizerId, row.normalizerVersion])]: { sourceVersionId: row.sourceVersionId, selection: "source_time", freshnessAt: at } },
    },
    records: { [`${row.sourceVersionId}|${row.normalizerId}@${row.normalizerVersion}`]: row },
    sourceState: "present",
  };
  state.subjects[material] = subject;
}

const passed: string[] = [];
function check(label: string, work: () => void) {
  work();
  passed.push(label);
  console.log(`PASS ${label}`);
}

check("an empty order projection is insufficient evidence and does not report zero sales", () => {
  const sales = salesByVariant(emptyDestination(business, "synthetic_isolated"), window, at);
  assert.equal(sales.status, "insufficient_evidence");
  assert.equal(sales.empty, true);
  assert.deepEqual(sales.rows, []);
  assert.ok(sales.missing.includes("orders_unavailable"));
  assert.equal(sales.currency, null);
});

check("mixed currencies are not added into one amount", () => {
  const state = emptyDestination(business, "synthetic_isolated");
  place(state, record({
    kind: "commerce_order", provider: "shopify", providerAccountId: shop, objectType: "order", externalId: "o1",
    attributes: { lines_complete: present("true") },
  }));
  place(state, record({
    kind: "commerce_line", provider: "shopify", providerAccountId: shop, objectType: "line", externalId: "l1",
    referencedKeys: [{ role: "order", externalId: "o1", semanticsEstablished: true }, { role: "variant", externalId: "v1", semanticsEstablished: true }],
    money: { original_total: present(money(100n, "INR", 2, "gross")) },
    quantity: { current: present({ amount: 1n, scale: 0, unit: "unit" }), ordered: present({ amount: 1n, scale: 0, unit: "unit" }) },
  }));
  place(state, record({
    kind: "commerce_line", provider: "shopify", providerAccountId: shop, objectType: "line", externalId: "l2",
    referencedKeys: [{ role: "order", externalId: "o1", semanticsEstablished: true }, { role: "variant", externalId: "v1", semanticsEstablished: true }],
    money: { original_total: present(money(100n, "USD", 2, "gross")) },
    quantity: { current: present({ amount: 1n, scale: 0, unit: "unit" }), ordered: present({ amount: 1n, scale: 0, unit: "unit" }) },
  }));
  const sales = salesByVariant(state, window, at);
  const row = sales.rows.find((item) => item.variantRef === "v1")!;
  assert.equal(row.grossLineAmount, null);
  assert.equal(sales.currency, null);
  assert.equal(row.unitsCurrent, "2");
});

check("a COD order without a captured gateway payment is not labelled unpaid", () => {
  const state = emptyDestination(business, "synthetic_isolated");
  place(state, record({
    kind: "commerce_order", provider: "shopify", providerAccountId: shop, objectType: "order", externalId: "cod-1",
    attributes: { payment_gateways: present(JSON.stringify(["Cash on Delivery (COD)"])), financial_status: present("PENDING") },
    money: { current_total: present(money(240000n, "INR", 2, "gross")), total: present(money(240000n, "INR", 2, "gross")) },
  }));
  const payments = orderPaymentReconciliation(state, emptyRecon(), at);
  assert.equal(payments.orders.rows[0].status, "cod");
  assert.equal(payments.orders.rows[0].netCaptured, null);
});

check("a paid Shopify order with no Razorpay coverage is missing coverage, not unpaid", () => {
  const state = emptyDestination(business, "synthetic_isolated");
  place(state, record({
    kind: "commerce_order", provider: "shopify", providerAccountId: shop, objectType: "order", externalId: "paid-1",
    attributes: { payment_gateways: present(JSON.stringify(["razorpay"])), financial_status: present("PAID") },
    money: { current_total: present(money(100n, "INR", 2, "gross")), total: present(money(100n, "INR", 2, "gross")) },
  }));
  const payments = orderPaymentReconciliation(state, emptyRecon(), at);
  assert.equal(payments.orders.rows[0].status, "missing_payment_coverage");
  assert.ok(payments.orders.rows[0].notes.includes("shopify_reports_paid_without_verified_gateway_payment"));
});

check("missing catalogue is not reported as zero inventory", () => {
  const inventory = inventoryHealth(emptyDestination(business, "synthetic_isolated"), emptyRecon(), window, at);
  assert.equal(inventory.status, "insufficient_evidence");
  assert.deepEqual(inventory.rows, []);
  assert.ok(inventory.missing.includes("catalogue_unavailable"));
});

check("missing shipments do not become a zero delivery rate or a confirmed COD loss", () => {
  const shipping = shippingReports(emptyDestination(business, "synthetic_isolated"), emptyRecon(), at);
  assert.equal(shipping.delivery.status, "insufficient_evidence");
  assert.deepEqual(shipping.delivery.rows, []);
  assert.ok(shipping.codExposure.missing.includes("cod_remittance"));
  assert.ok(shipping.codExposure.assumptions.some((line) => line.includes("zero rate is not reported")));
});

console.log(`report semantics ${passed.length} checks`);

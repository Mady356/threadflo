/**
 * Synthetic verification of the canonical data contracts.
 * These fixtures do not describe a real merchant.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { present, requireValue } from "../../lib/canonical/presence";
import { money, parseDecimalToMinor, parseIntegerMinor } from "../../lib/canonical/money";
import { IdentityRegistry, completeIdentityKey, duplicateSkuGroups, identityKeyMaterial } from "../../lib/canonical/identity";
import { displayCandidates, resolveAuthority, type AuthorityPolicy, type SourceHealth } from "../../lib/canonical/authority";
import {
  assertSerializedUnit, blendedMer, codRemittance, combineSalesEvidence, compareQuantityObservations,
  contributionMargin, daysOfCover, linkCatalogueEntry, mapSourceQuantity, netCaptured, repeatPurchase,
  rtoRate, taxExclusiveSales, trackingModeForLegacyKind, transitionTrackingMode,
} from "../../lib/canonical/measures";
import { addAllocation, externalSameAsConflicts, identitiesEqual, proposeLink, type MatchRule } from "../../lib/canonical/links";
import { applyObservation, emptyProjection, planDeletion, planProjectionRecovery } from "../../lib/canonical/projection";
import { partyKey } from "../../lib/canonical/privacy";
import { LEGACY_IDENTITY_MECHANISMS } from "../../lib/canonical/legacy";
import { validateNormalizedRecord, type NormalizedRecord } from "../../lib/canonical/normalize";
import { registry } from "../../lib/canonical/registry";
import { quantity } from "../../lib/canonical/money";

const golden = JSON.parse(readFileSync(new URL("../../lib/canonical/fixtures/golden-commerce.json", import.meta.url), "utf8"));
let passed = 0;
const check = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`PASS ${name}`);
};

const inr = (minor: bigint, basis: "gross" | "net" | "fee" | "tax" = "gross") => money(minor, "INR", 2, basis);
const business = "biz_palitu";
const otherBusiness = "biz_palki";
const strongRule: MatchRule = { id: "pay-id", version: "1", keys: ["razorpay.payment.id"], semanticsEstablished: true };
const weakRule: MatchRule = { id: "amount-time", version: "1", keys: ["amount_minor", "occurred_at"], semanticsEstablished: true };
const skuRule: MatchRule = { id: "sku", version: "1", keys: ["sku"], semanticsEstablished: true };
const endpoint = (id: string, role: "external" | "canonical" | "observed", businessId = business) => ({ id, businessId, role });

function policy(partial: Partial<AuthorityPolicy> & Pick<AuthorityPolicy, "id" | "target">): AuthorityPolicy {
  return {
    businessId: business,
    authorityKind: "inventory",
    role: "primary",
    capability: null,
    entityKind: null,
    field: null,
    operation: null,
    locationId: null,
    productRef: null,
    channel: null,
    quantityKind: null,
    effectiveFrom: "2026-01-01T00:00:00Z",
    effectiveTo: null,
    revokedAt: null,
    permitsConsequentialWrite: false,
    maxAgeMs: null,
    ...partial,
  };
}

check("money rejects floats and keeps explicit zero distinct from missing", () => {
  assert.equal(parseDecimalToMinor(golden.order.totalInclusive, "INR", 2, "gross").minor, 118000n);
  assert.throws(() => parseDecimalToMinor("1e3", "INR", 2, "gross"), /decimal_rejected/);
  assert.throws(() => parseDecimalToMinor("10.501", "INR", 2, "gross"), /scale_exceeded/);
  assert.throws(() => parseIntegerMinor("10.0", "INR", 2, "gross"), /minor_not_integer/);
  assert.throws(() => requireValue("fee", { state: "missing" }), /present_value_required:fee:missing/);
  assert.notEqual(requireValue("shipping", present(inr(0n))).minor, undefined);
});

check("zero providers still project native identity and refuse empty shopify metrics", () => {
  const native = completeIdentityKey({
    businessId: otherBusiness, provider: "threadflo", providerAccountId: otherBusiness, connectionId: null,
    datasetKey: null, objectType: "sales_order", scope: "account", parentKey: null, externalId: "visit_1",
  });
  assert.equal(native.ok, true);
  if (native.ok) assert.equal(native.connectionId, null);
  const cover = daysOfCover({ state: "missing" }, present(quantity(1n, 0, "pcs")), 30);
  assert.equal(cover.status, "insufficient_evidence");
});

check("shopify only uses available-to-sell and ignores accounting stock", () => {
  assert.deepEqual(mapSourceQuantity("shopify", "on_hand"), { mapped: true, kind: "recorded" });
  assert.deepEqual(mapSourceQuantity("shopify", "available"), { mapped: true, kind: "available_to_sell" });
  const cover = daysOfCover(present(quantity(95n, 0, "pcs")), present(quantity(30n, 0, "pcs")), 30);
  assert.equal(cover.status, "evidence_supported");
  if (cover.status === "evidence_supported" && cover.cover !== "no_outbound_sales") {
    assert.equal(cover.cover.numerator / cover.cover.denominator, 95n);
  }
});

check("tally only cannot invent available stock from accounting stock", () => {
  assert.deepEqual(mapSourceQuantity("tally", "closing_stock"), { mapped: true, kind: "accounting" });
  assert.equal(daysOfCover({ state: "missing" }, present(quantity(10n, 0, "pcs")), 30).status, "insufficient_evidence");
});

check("excel rows are dataset scoped so reused row numbers stay apart", () => {
  const row = (datasetKey: string) => completeIdentityKey({
    businessId: business, provider: "file", providerAccountId: "import_batch", connectionId: null,
    datasetKey, objectType: "spreadsheet_row", scope: "dataset", parentKey: null, externalId: "1",
  });
  const left = row("file_sha_a");
  const right = row("file_sha_b");
  assert.equal(left.ok && right.ok, true);
  if (left.ok && right.ok) assert.notEqual(identityKeyMaterial(left.key), identityKeyMaterial(right.key));
});

check("palki serialized units keep piece guarantees and block mode change while stock exists", () => {
  assert.equal(trackingModeForLegacyKind("legacy_serial"), "serialized");
  assertSerializedUnit({ permanentBarcode: "UF-1", quantity: quantity(1n, 0, "pcs") });
  assert.throws(() => assertSerializedUnit({ permanentBarcode: "UF-1", quantity: quantity(2n, 0, "pcs") }));
  assert.equal(transitionTrackingMode("serialized", "quantity", 4n).ok, false);
  const cleared = transitionTrackingMode("serialized", "quantity", 0n);
  assert.equal(cleared.ok && cleared.inventsPieceIdentities, false);
});

check("palitu quantity stock can link a shopify variant without creating units", () => {
  assert.equal(trackingModeForLegacyKind("legacy_lot"), "quantity");
  const link = linkCatalogueEntry({ adoptionApproved: false });
  assert.equal(link.inventoryUnitsCreated, 0);
  assert.equal(link.operationalLedgerMutated, false);
});

check("identity collisions fail closed across provider, account, dataset, parent, reconnect and sku", () => {
  const base = {
    businessId: business, provider: "shopify", providerAccountId: "shop_a", connectionId: "conn_old",
    datasetKey: null, objectType: "order", scope: "account" as const, parentKey: null, externalId: "gid://shopify/Order/1",
  };
  const registryStore = new IdentityRegistry();
  const first = registryStore.observe(base);
  const reconnect = registryStore.observe({ ...base, connectionId: "conn_new" });
  const otherStore = registryStore.observe({ ...base, providerAccountId: "shop_b", connectionId: "conn_b" });
  const otherProvider = registryStore.observe({ ...base, provider: "razorpay", providerAccountId: "rzp_a", objectType: "payment", externalId: "gid://shopify/Order/1" });
  const parentA = completeIdentityKey({ ...base, provider: "tally", providerAccountId: "company_a", scope: "parent", parentKey: "ledger_1", objectType: "bill", externalId: "1", datasetKey: null });
  const parentB = completeIdentityKey({ ...base, provider: "tally", providerAccountId: "company_a", scope: "parent", parentKey: "ledger_2", objectType: "bill", externalId: "1", datasetKey: null });
  const datasetA = completeIdentityKey({ ...base, provider: "meta", providerAccountId: "act_1", scope: "dataset", datasetKey: "insights_campaign", objectType: "insight", externalId: "row-1" });
  const datasetB = completeIdentityKey({ ...base, provider: "meta", providerAccountId: "act_1", scope: "dataset", datasetKey: "insights_ad", objectType: "insight", externalId: "row-1" });
  assert.equal(first.ok && reconnect.ok && first.ok && reconnect.ok && first.identityId === reconnect.identityId, true);
  assert.equal(otherStore.ok && first.ok && otherStore.identityId !== first.identityId, true);
  assert.equal(otherProvider.ok && first.ok && otherProvider.identityId !== first.identityId, true);
  if (parentA.ok && parentB.ok) assert.notEqual(identityKeyMaterial(parentA.key), identityKeyMaterial(parentB.key));
  if (datasetA.ok && datasetB.ok) assert.notEqual(identityKeyMaterial(datasetA.key), identityKeyMaterial(datasetB.key));
  assert.equal(completeIdentityKey({ ...base, externalId: null }).ok, false);
  assert.equal(completeIdentityKey({ ...base, scope: "parent", parentKey: null }).ok, false);
  const groups = duplicateSkuGroups([
    { businessId: business, kind: "sku", value: "CAP-1", subjectId: "var_a" },
    { businessId: business, kind: "sku", value: "cap-1", subjectId: "var_b" },
  ]);
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].subjectIds.sort(), ["var_a", "var_b"]);
  const skuLink = proposeLink({
    businessId: business, left: endpoint("var_a", "canonical"), right: endpoint("var_b", "canonical"),
    relation: "same_as", method: "deterministic_key", requestedStatus: "verified", rule: skuRule,
    confidence: null, evidenceRef: "sku", actorId: null, at: "2026-11-30T00:00:00Z",
  });
  assert.equal(skuLink.ok, false);
  if (!skuLink.ok) assert.equal(skuLink.reason, "sku_is_not_identity");
});

check("reused identifiers require a decision and proposed account migration does not merge", () => {
  const store = new IdentityRegistry();
  const input = {
    businessId: business, provider: "shopify", providerAccountId: "shop_a", connectionId: "conn_1",
    datasetKey: null, objectType: "product", scope: "account" as const, parentKey: null, externalId: "gid://shopify/Product/9",
  };
  const created = store.observe(input);
  assert.equal(created.ok, true);
  if (!created.ok) return;
  assert.equal(store.supersede(created.identityId, { action: "recycle", actorId: "owner", at: "2026-11-30T00:00:00Z", reason: "recycle" }).ok, true);
  assert.equal(store.observe(input).ok, false);
  const recycled = store.observe(input, { decision: { action: "recycle", actorId: "owner", at: "2026-11-30T01:00:00Z", reason: "recycle" } });
  assert.equal(recycled.ok && recycled.identityId !== created.identityId, true);
  const proposed = store.observe({ ...input, externalId: "gid://shopify/Product/10", providerAccountId: "shop_old" }, {
    aliases: [{ fromAccountId: "shop_old", toAccountId: "shop_a", status: "proposed" }],
  });
  const verified = store.observe({ ...input, externalId: "gid://shopify/Product/10", providerAccountId: "shop_old", connectionId: "conn_2" }, {
    aliases: [{ fromAccountId: "shop_old", toAccountId: "shop_a", status: "verified" }],
  });
  assert.equal(proposed.ok && verified.ok && proposed.identityId !== verified.identityId, true);
  const conflict = store.observe(input, { aliases: [
    { fromAccountId: "shop_a", toAccountId: "shop_x", status: "verified" },
    { fromAccountId: "shop_a", toAccountId: "shop_y", status: "verified" },
  ] });
  assert.equal(conflict.ok, false);
});

check("partial shipments and multiple payments cannot allocate past the source", () => {
  const fulfils = proposeLink({
    businessId: business, left: endpoint("ship_1", "observed"), right: endpoint("order_1", "observed"),
    relation: "fulfils", method: "deterministic_key", requestedStatus: "verified", rule: { ...strongRule, keys: ["awb"] },
    confidence: null, evidenceRef: "awb", actorId: "system", at: "2026-11-30T00:00:00Z",
  });
  assert.equal(fulfils.ok, true);
  if (!fulfils.ok) return;
  const existing = [];
  const first = addAllocation({ link: fulfils.link, sourceBusinessId: business, sourceId: "order_1", cap: 6n, dimension: "quantity", amount: 2n, allocationKey: "a", existing });
  assert.equal(first.ok, true);
  if (!first.ok) return;
  existing.push(first.allocation);
  const second = addAllocation({ link: fulfils.link, sourceBusinessId: business, sourceId: "order_1", cap: 6n, dimension: "quantity", amount: 3n, allocationKey: "b", existing });
  assert.equal(second.ok, true);
  if (!second.ok) return;
  existing.push(second.allocation);
  const overflow = addAllocation({ link: fulfils.link, sourceBusinessId: business, sourceId: "order_1", cap: 6n, dimension: "quantity", amount: 2n, allocationKey: "c", existing });
  assert.equal(overflow.ok, false);
  const pays = proposeLink({
    businessId: business, left: endpoint("pay_1", "observed"), right: endpoint("order_1", "observed"),
    relation: "pays_for", method: "deterministic_key", requestedStatus: "verified", rule: strongRule,
    confidence: null, evidenceRef: "payment_id", actorId: "system", at: "2026-11-30T00:00:00Z",
  });
  assert.equal(pays.ok, true);
  if (!pays.ok) return;
  const moneyAllocations = [];
  for (const [key, amount] of [["p1", 70000n], ["p2", 48000n]] as const) {
    const added = addAllocation({ link: pays.link, sourceBusinessId: business, sourceId: "order_1", cap: 118000n, dimension: "money", amount, allocationKey: key, existing: moneyAllocations });
    assert.equal(added.ok, true);
    if (added.ok) moneyAllocations.push(added.allocation);
  }
  const extra = addAllocation({ link: pays.link, sourceBusinessId: business, sourceId: "order_1", cap: 118000n, dimension: "money", amount: 1n, allocationKey: "p3", existing: moneyAllocations });
  assert.equal(extra.ok, false);
  const duplicate = addAllocation({ link: pays.link, sourceBusinessId: business, sourceId: "order_1", cap: 118000n, dimension: "money", amount: 1n, allocationKey: "p1", existing: moneyAllocations });
  assert.equal(duplicate.ok, false);
});

check("refunds and chargebacks reduce captured money once and failed attempts do not", () => {
  const net = netCaptured([
    { id: "pay_1", kind: "capture", status: "captured", amount: inr(118000n) },
    { id: "pay_failed", kind: "capture", status: "failed", amount: inr(118000n) },
    { id: "refund_1", kind: "refund", status: "captured", amount: inr(10000n) },
    { id: "cb_1", kind: "chargeback", status: "captured", amount: inr(5000n) },
  ]);
  assert.equal(net.status, "evidence_supported");
  if (net.status === "evidence_supported") assert.equal(net.amount.minor, 103000n);
  const duplicated = netCaptured([
    { id: "pay_1", kind: "capture", status: "captured", amount: inr(118000n) },
    { id: "pay_1", kind: "refund", status: "captured", amount: inr(118000n) },
  ]);
  assert.equal(duplicated.status, "insufficient_evidence");
});

check("daily summary vouchers are not added on top of the orders they summarize", () => {
  const records = [
    { id: "order_a", role: "atomic" as const, amountMinor: 118000n },
    { id: "order_b", role: "atomic" as const, amountMinor: 118000n },
    { id: "voucher", role: "summary" as const, amountMinor: 236000n },
  ];
  assert.equal(combineSalesEvidence(records, null).status, "insufficient_evidence");
  const linked = combineSalesEvidence(records, ["order_a", "order_b"]);
  assert.equal(linked.status, "evidence_supported");
  if (linked.status === "evidence_supported") assert.equal(linked.totalMinor, 236000n);
  const weak = proposeLink({
    businessId: business, left: endpoint("voucher", "observed"), right: endpoint("order_a", "observed"),
    relation: "same_as", method: "deterministic_key", requestedStatus: "verified", rule: weakRule,
    confidence: null, evidenceRef: "amount", actorId: null, at: "2026-11-30T00:00:00Z",
  });
  assert.equal(weak.ok, false);
  if (!weak.ok) assert.equal(weak.reason, "insufficient_proof");
});

check("unlike inventory quantities are not a contradiction and a same-kind clash has no winner", () => {
  const rows = [
    { businessId: business, variantRef: "cap", locationRef: "wh", kind: "physical" as const, quantity: quantity(98n, 0, "pcs"), source: "count", observedAt: "2026-11-30T00:00:00Z" },
    { businessId: business, variantRef: "cap", locationRef: "wh", kind: "physical" as const, quantity: quantity(97n, 0, "pcs"), source: "count-2", observedAt: "2026-11-30T01:00:00Z" },
    { businessId: business, variantRef: "cap", locationRef: "wh", kind: "available_to_sell" as const, quantity: quantity(95n, 0, "pcs"), source: "shopify", observedAt: "2026-11-30T00:00:00Z" },
    { businessId: business, variantRef: "cap", locationRef: "wh", kind: "accounting" as const, quantity: quantity(100n, 0, "pcs"), source: "tally", observedAt: "2026-11-30T00:00:00Z" },
  ];
  const compared = compareQuantityObservations(rows);
  assert.equal(compared.find((row) => row.kind === "physical")?.status, "conflict");
  assert.equal(compared.find((row) => row.kind === "available_to_sell")?.status, "agreement");
  assert.equal(compared.find((row) => row.kind === "accounting")?.status, "agreement");
  assert.equal(compared.filter((row) => row.status === "conflict").length, 1);
});

check("authority stays unknown, rejects ties, and does not replace a disconnected source", () => {
  assert.equal(resolveAuthority({ businessId: business, authorityKind: "inventory", at: "2026-11-30T00:00:00Z", consequential: true }, []).status, "unknown");
  const shopify = policy({ id: "shopify-available", target: { type: "provider_account", provider: "shopify", providerAccountId: "shop_a" }, quantityKind: "available_to_sell", permitsConsequentialWrite: true });
  const tally = policy({ id: "tally-general", target: { type: "provider_account", provider: "tally", providerAccountId: "company_a" }, permitsConsequentialWrite: true });
  const health: SourceHealth[] = [
    { provider: "shopify", providerAccountId: "shop_a", status: "disconnected", observedAt: "2026-11-01T00:00:00Z", valuePresent: true },
    { provider: "tally", providerAccountId: "company_a", status: "active", observedAt: "2026-11-30T00:00:00Z", valuePresent: true },
  ];
  const disconnected = resolveAuthority({ businessId: business, authorityKind: "inventory", at: "2026-11-30T00:00:00Z", quantityKind: "available_to_sell", consequential: true }, [shopify, tally], health);
  assert.equal(disconnected.status, "disconnected");
  assert.equal(disconnected.writeAllowed, false);
  assert.notEqual(disconnected.target && "provider" in disconnected.target ? disconnected.target.provider : null, "tally");
  const display = policy({ id: "show-tally", role: "display_only", target: { type: "provider_account", provider: "tally", providerAccountId: "company_a" }, quantityKind: "available_to_sell" });
  assert.equal(displayCandidates({ businessId: business, authorityKind: "inventory", at: "2026-11-30T00:00:00Z", quantityKind: "available_to_sell", consequential: false }, [display]).length, 1);
  const fallback = policy({ id: "approved-fallback", role: "approved_fallback", target: { type: "manual" }, quantityKind: "available_to_sell", permitsConsequentialWrite: true });
  const fallen = resolveAuthority({ businessId: business, authorityKind: "inventory", at: "2026-11-30T00:00:00Z", quantityKind: "available_to_sell", consequential: true }, [shopify, fallback], health);
  assert.equal(fallen.status, "approved_fallback");
  assert.equal(fallen.writeAllowed, true);
  const overlap = resolveAuthority({ businessId: business, authorityKind: "inventory", at: "2026-11-30T00:00:00Z", consequential: true }, [
    policy({ id: "a", target: { type: "threadflo" } }),
    policy({ id: "b", target: { type: "manual" } }),
  ]);
  assert.equal(overlap.status, "ambiguous");
  assert.equal(overlap.writeAllowed, false);
});

check("historical authority changes use effective time and stale data blocks writes", () => {
  const early = policy({ id: "early", target: { type: "provider_account", provider: "shopify", providerAccountId: "shop_a" }, effectiveTo: "2026-03-01T00:00:00Z" });
  const later = policy({ id: "later", target: { type: "threadflo" }, effectiveFrom: "2026-03-01T00:00:00Z" });
  const health: SourceHealth[] = [{ provider: "shopify", providerAccountId: "shop_a", status: "active", observedAt: "2026-02-01T00:00:00Z", valuePresent: true }];
  assert.equal(resolveAuthority({ businessId: business, authorityKind: "inventory", at: "2026-02-01T00:00:00Z", consequential: false }, [early, later], health).policyIds[0], "early");
  assert.equal(resolveAuthority({ businessId: business, authorityKind: "inventory", at: "2026-03-01T00:00:00Z", consequential: false }, [early, later]).policyIds[0], "later");
  const stale = resolveAuthority({ businessId: business, authorityKind: "inventory", at: "2026-02-10T00:00:00Z", consequential: true }, [
    policy({ id: "fresh", target: { type: "provider_account", provider: "shopify", providerAccountId: "shop_a" }, maxAgeMs: 86_400_000, permitsConsequentialWrite: true }),
  ], [{ provider: "shopify", providerAccountId: "shop_a", status: "active", observedAt: "2026-02-01T00:00:00Z", valuePresent: true }]);
  assert.equal(stale.status, "stale");
  assert.equal(stale.writeAllowed, false);
  const missing = resolveAuthority({ businessId: business, authorityKind: "financial", at: "2026-11-30T00:00:00Z", consequential: true }, [
    policy({ id: "fin", authorityKind: "financial", target: { type: "provider_account", provider: "razorpay", providerAccountId: "rzp" }, permitsConsequentialWrite: true }),
  ], [{ provider: "razorpay", providerAccountId: "rzp", status: "active", observedAt: "2026-11-30T00:00:00Z", valuePresent: false }]);
  assert.equal(missing.status, "missing_authoritative_data");
});

check("ambiguous matches stay unverified and same_as is not transitive", () => {
  const candidate = proposeLink({
    businessId: business, left: endpoint("pay_x", "external"), right: endpoint("order_1", "observed"),
    relation: "pays_for", method: "probabilistic", requestedStatus: "verified", rule: { id: "fuzzy", version: "1", keys: ["name"], semanticsEstablished: false },
    confidence: 0.91, evidenceRef: "fuzzy", actorId: "model", at: "2026-11-30T00:00:00Z",
  });
  assert.equal(candidate.ok, false);
  if (!candidate.ok) assert.equal(candidate.reason, "probabilistic_not_verified");
  const allowed = proposeLink({
    businessId: business, left: endpoint("pay_x", "external"), right: endpoint("order_1", "observed"),
    relation: "pays_for", method: "probabilistic", requestedStatus: "candidate", rule: { id: "fuzzy", version: "1", keys: ["name"], semanticsEstablished: false },
    confidence: 0.91, evidenceRef: "fuzzy", actorId: null, at: "2026-11-30T00:00:00Z",
  });
  assert.equal(allowed.ok && allowed.link.status, "candidate");
  const shopify = proposeLink({
    businessId: business, left: endpoint("shop_product", "external"), right: endpoint("design_1", "canonical"),
    relation: "same_as", method: "human_review", requestedStatus: "verified", rule: { id: "human", version: "1", keys: ["reviewed_id"], semanticsEstablished: false },
    confidence: null, evidenceRef: "review", actorId: "owner", at: "2026-11-30T00:00:00Z",
  });
  const tally = proposeLink({
    businessId: business, left: endpoint("tally_item", "external"), right: endpoint("design_1", "canonical"),
    relation: "same_as", method: "human_review", requestedStatus: "verified", rule: { id: "human", version: "1", keys: ["reviewed_id"], semanticsEstablished: false },
    confidence: null, evidenceRef: "review", actorId: "owner", at: "2026-11-30T00:00:00Z",
  });
  assert.equal(shopify.ok && tally.ok, true);
  if (shopify.ok && tally.ok) {
    assert.equal(identitiesEqual([shopify.link, tally.link], "shop_product", "tally_item"), false);
    assert.equal(identitiesEqual([shopify.link, tally.link], "shop_product", "design_1"), true);
  }
  const clashA = proposeLink({
    businessId: business, left: endpoint("ext_1", "external"), right: endpoint("design_a", "canonical"),
    relation: "same_as", method: "human_review", requestedStatus: "verified", rule: { id: "human", version: "1", keys: ["reviewed_id"], semanticsEstablished: false },
    confidence: null, evidenceRef: "review", actorId: "owner", at: "2026-11-30T00:00:00Z",
  });
  const clashB = proposeLink({
    businessId: business, left: endpoint("ext_1", "external"), right: endpoint("design_b", "canonical"),
    relation: "same_as", method: "human_review", requestedStatus: "verified", rule: { id: "human", version: "1", keys: ["reviewed_id"], semanticsEstablished: false },
    confidence: null, evidenceRef: "review", actorId: "owner", at: "2026-11-30T00:00:00Z",
  });
  if (clashA.ok && clashB.ok) assert.equal(externalSameAsConflicts([clashA.link, clashB.link]).length, 1);
  const crossed = proposeLink({
    businessId: business, left: endpoint("x", "observed", otherBusiness), right: endpoint("y", "observed"),
    relation: "pays_for", method: "human_review", requestedStatus: "verified", rule: { id: "human", version: "1", keys: ["reviewed_id"], semanticsEstablished: false },
    confidence: null, evidenceRef: "review", actorId: "owner", at: "2026-11-30T00:00:00Z",
  });
  assert.equal(crossed.ok, false);
});

check("projection replay, late data, absence, consent and deletion do not touch operations", () => {
  let state = emptyProjection(business);
  const base = {
    businessId: business, sourceVersionId: "ver_1", payloadHash: "hash_a", sourceUpdatedAt: "2026-11-02T00:00:00Z",
    collectedAt: "2026-11-03T00:00:00Z", sourceState: "present" as const, normalizerId: "shopify.order", normalizerVersion: "1",
    consent: "granted" as const, inCollection: true,
  };
  state = applyObservation(state, base).state;
  const replay = applyObservation(state, { ...base, collectedAt: "2026-11-04T00:00:00Z" });
  assert.equal(replay.effect, "freshness_only");
  assert.equal(replay.state.versions.length, 1);
  const older = applyObservation(replay.state, { ...base, sourceVersionId: "ver_0", payloadHash: "hash_old", sourceUpdatedAt: "2026-11-01T00:00:00Z", collectedAt: "2026-11-05T00:00:00Z" });
  assert.equal(older.state.currentByNormalizer["shopify.order@1"].sourceVersionId, "ver_1");
  assert.equal(older.state.versions.find((version) => version.sourceVersionId === "ver_0")?.outOfOrder, true);
  const newer = applyObservation(older.state, { ...base, sourceVersionId: "ver_2", payloadHash: "hash_b", sourceUpdatedAt: "2026-11-06T00:00:00Z", collectedAt: "2026-11-06T00:00:00Z" });
  assert.equal(newer.state.currentByNormalizer["shopify.order@1"].sourceVersionId, "ver_2");
  const tie = applyObservation(newer.state, { ...base, sourceVersionId: "ver_3", payloadHash: "hash_c", sourceUpdatedAt: "2026-11-06T00:00:00Z" });
  assert.equal(tie.state.currentByNormalizer["shopify.order@1"].selection, "ambiguous");
  assert.equal(tie.state.currentByNormalizer["shopify.order@1"].sourceVersionId, null);
  const absent = applyObservation(tie.state, { ...base, sourceVersionId: "missing", inCollection: false });
  assert.equal(absent.effect, "absence_is_not_deletion");
  assert.equal(absent.state.versions.length, tie.state.versions.length);
  const revoked = applyObservation(tie.state, { ...base, sourceVersionId: "ver_9", payloadHash: "hash_z", consent: "revoked" });
  assert.equal(revoked.effect, "consent_blocked");
  assert.equal(planDeletion({ businessId: business, subjectKind: "observed_entity", subjectId: "order_1" }).operationalMutations.length, 0);
  assert.equal(planProjectionRecovery("ack_lost").mutateOperations, false);
  assert.equal(planProjectionRecovery("consent_revoked_while_queued").action, "quarantine");
  const upgraded = applyObservation(tie.state, { ...base, normalizerVersion: "2", payloadHash: "hash_v2" });
  assert.equal(upgraded.state.currentByNormalizer["shopify.order@1"].sourceVersionId, tie.state.currentByNormalizer["shopify.order@1"].sourceVersionId);
  assert.equal(upgraded.state.currentByNormalizer["shopify.order@2"].sourceVersionId, "ver_1");
});

check("golden commerce calculations keep tax, fees, freight and ads in their own places", () => {
  const total = present(parseDecimalToMinor(golden.order.totalInclusive, "INR", 2, "gross"));
  const tax = present(parseIntegerMinor(golden.order.taxMinor, "INR", 2, "tax"));
  const discount = present(parseIntegerMinor(golden.order.discountAlreadyInTotalMinor, "INR", 2, "gross"));
  const sales = taxExclusiveSales({ basis: "tax_inclusive", total, tax, discountAlreadyInTotal: discount });
  assert.equal(sales.status, "evidence_supported");
  if (sales.status === "evidence_supported") {
    assert.equal(sales.amount.minor, 100000n);
    assert.equal(sales.discountSubtracted, false);
    assert.notEqual(sales.amount.minor, 80000n);
  }
  const missingTax = taxExclusiveSales({ basis: "tax_inclusive", total, tax: { state: "missing" }, discountAlreadyInTotal: discount });
  assert.equal(missingTax.status, "insufficient_evidence");
  const refund = taxExclusiveSales({
    basis: "tax_inclusive",
    total: present(inr(11800n)),
    tax: present(inr(1800n, "tax")),
    discountAlreadyInTotal: { state: "not_applicable" },
  });
  assert.equal(refund.status, "evidence_supported");
  const netRevenue = sales.status === "evidence_supported" && refund.status === "evidence_supported"
    ? present(money(sales.amount.minor - refund.amount.minor, "INR", 2, "net"))
    : { state: "missing" as const };
  const margin = contributionMargin({
    netRevenueExclusive: netRevenue,
    cogs: present(inr(40000n, "net")),
    gatewayFee: present(inr(2360n, "fee")),
    feeTax: present(inr(425n, "tax")),
    freight: { state: "missing" },
    adSpend: present(inr(50000n, "fee")),
  });
  assert.equal(margin.status, "partial");
  assert.equal(margin.amount?.minor, 47215n);
  assert.equal(margin.adsAllocated, false);
  assert.ok(margin.missing.includes("freight"));
  const mer = blendedMer(present(inr(200000n, "net")), { state: "missing" });
  assert.equal(mer.status, "insufficient_evidence");
  const reported = blendedMer(present(inr(200000n, "net")), present(inr(50000n, "fee")));
  assert.equal(reported.status, "evidence_supported");
  if (reported.status === "evidence_supported") assert.equal(reported.numerator / reported.denominator, 4n);
  const cod = codRemittance(present(inr(50000n)), { state: "missing" });
  assert.equal(cod.status, "insufficient_evidence");
  const rto = rtoRate(["delivered", "delivered", "rto", "in_transit"]);
  assert.deepEqual(rto, { status: "evidence_supported", numerator: 1, denominator: 3, excluded: 1 });
  const repeat = repeatPurchase([{ customerKey: "a" }, { customerKey: "a" }, { customerKey: "b" }, { customerKey: null }]);
  assert.equal(repeat.numerator, 1);
  assert.equal(repeat.denominator, 2);
  assert.equal(repeat.unidentifiedOrders, 1);
});

check("normalization refuses collapsed provider meanings", () => {
  const record = (kind: NormalizedRecord["kind"], provider: string, extra: Partial<NormalizedRecord> = {}): NormalizedRecord => ({
    contractVersion: "1.0.0",
    kind,
    businessId: business,
    provider,
    providerAccountId: "acct",
    datasetKey: null,
    objectType: kind,
    identity: {
      businessId: business, provider, providerAccountId: "acct", scope: "account", datasetKey: null,
      objectType: kind, parentKey: null, externalId: "1",
    },
    referencedKeys: [],
    occurredAt: null,
    sourceUpdatedAt: null,
    collectedAt: "2026-11-30T00:00:00Z",
    normalizedAt: "2026-11-30T00:00:00Z",
    sourceVersionId: "sv",
    sourceRecordVersion: null,
    normalizerId: "n",
    normalizerVersion: "1",
    currency: "INR",
    timezone: "Asia/Kolkata",
    financialBasis: "unknown",
    completeness: "summary",
    evidenceQuality: "source_native",
    originalRef: { sourceVersionId: "sv" },
    money: {},
    quantity: {},
    quantityKind: null,
    attributes: {},
    ...extra,
  });
  assert.equal(validateNormalizedRecord(record("commerce_order", "tally")).ok, false);
  assert.equal(validateNormalizedRecord(record("settlement", "razorpay", { attributes: { bank_receipt_verified: present("assumed") } })).ok, false);
  assert.equal(validateNormalizedRecord(record("shipment", "shiprocket", { attributes: { delivered: present("booked") } })).ok, false);
  assert.equal(validateNormalizedRecord(record("inventory_snapshot", "shopify")).ok, false);
  assert.equal(validateNormalizedRecord(record("ad_daily", "meta")).ok, false);
  assert.equal(validateNormalizedRecord(record("payment", "razorpay", { money: { amount: { state: "missing" } } })).ok, false);
});

check("legacy identity stores keep their own jobs and party keys stay inside the tenant", () => {
  assert.equal(LEGACY_IDENTITY_MECHANISMS.length, 7);
  assert.equal(LEGACY_IDENTITY_MECHANISMS.find((item) => item.store === "erp_mappings")?.participation, "configuration");
  assert.equal(LEGACY_IDENTITY_MECHANISMS.find((item) => item.store === "purchase_item_code_map")?.participation, "merchant_code");
  assert.equal(LEGACY_IDENTITY_MECHANISMS.find((item) => item.store === "item_colour_code_aliases")?.participation, "vocabulary");
  const key = new Uint8Array(32).fill(7);
  const other = new Uint8Array(32).fill(8);
  const left = partyKey(key, "email", "buyer@example.com");
  const right = partyKey(other, "email", "buyer@example.com");
  assert.notEqual(left, right);
  assert.equal(left.includes("buyer@example.com"), false);
  assert.throws(() => partyKey(key, "phone", "9876543210"), /phone_not_normalized/);
});

check("draft schema encodes the corrected identity key and is not an applied migration", () => {
  const sql = readFileSync(new URL("../../lib/canonical/draft-schema/001_canon_draft.sql", import.meta.url), "utf8");
  assert.match(sql, /where status = 'current'/);
  assert.match(sql, /provider_account_id/);
  assert.doesNotMatch(sql, /unique \(business_id, provider, connection_id, object_type, external_id\)/);
  assert.match(sql, /status <> 'verified' or method in \('deterministic_key', 'human_review', 'imported_legacy'\)/);
  assert.match(sql, /operational_mutations = '\{\}'/);
  assert.equal(sql.includes("supabase/migrations"), false);
  const registryJson = JSON.parse(readFileSync(new URL("../../docs/architecture/canonical-data/registry.json", import.meta.url), "utf8"));
  assert.equal(registryJson.contractVersion, registry.contractVersion);
  assert.equal(registryJson.authorityDefault, "unknown");
  assert.deepEqual(registryJson.identityExcludes, ["connectionId", "sku"]);
});

console.log(`\n${passed} checks passed. Synthetic fixtures only; no merchant accuracy is claimed.`);

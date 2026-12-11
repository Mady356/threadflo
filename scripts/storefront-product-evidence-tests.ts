/** Isolated compatibility checks. Shared authorized reader functions are injected; no provider or database call. */
import assert from "node:assert/strict";
import {
  normalizeColourwayCommercialSnapshot, normalizeMerchantMeasurements, readStorefrontProductEvidence,
  type ColourwayCommercialSnapshot, type MerchantMeasurementRecord, type StorefrontProductReaders, type StorefrontProductSelection,
} from "../lib/server/storefront-product-evidence";
import type { ProductEvidence } from "../lib/intelligence/product-evidence";
import type { OperationalActor } from "../lib/server/operational/authz";

const at = "2026-12-11T12:00:00.000Z", before = "2026-12-10T12:00:00.000Z", fresh = "2026-12-12T12:00:00.000Z";
const identity = (n: number) => `76000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor: OperationalActor = { userId: identity(1), businessId: identity(2), businessGroupId: identity(3), role: "owner", isDemo: true };
const selection: StorefrontProductSelection = { entity: identity(4), productId: identity(5), variantId: identity(6), colourwayId: identity(7), profileId: identity(8),
  stock: { entity: identity(4), location: identity(9), subject: `${identity(5)}|CAP-SLATE`, unit: "piece", variantReference: "CAP-SLATE" } };
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const reviewed = (value: string, basis = "staff_observed") => ({ id: "closure-observation", basis, recordedAt: before, reviewId: "review-confirmed", reviewedAt: before,
  value, availability: "value", refs: [{ id: "staff-note", kind: "staff_note" }], omittedReferences: 0 });
const productEvidence = (): ProductEvidence => ({ version: 1, authority: "evidence_only", retrievedAt: at,
  product: { id: selection.productId, title: "Synthetic cap", code: "SYN-CAP", category: "cap", branch: selection.entity },
  profile: { id: selection.profileId!, sourceId: "source-profile", revision: 4,
    scope: { organisation_id: actor.businessId, item_id: selection.productId, scope: "variant", variant_id: selection.variantId, lot_id: null, piece_id: null } },
  coverage: { stock: "unavailable", price: "unavailable", transactions: "unavailable" },
  missing: ["Current stock, price and transactions were not read."],
  fields: [{ attribute: "closure.type", target: { component_id: "cap", region_id: null }, reviewed: reviewed("adjustable"), pendingCount: 1, conflictCount: 0 },
    { attribute: "size.label", target: { component_id: "cap", region_id: null }, reviewed: reviewed("Fits any head"), pendingCount: 0, conflictCount: 0 }] } as ProductEvidence);
const measurement = (): MerchantMeasurementRecord => ({ id: "merchant-measurement-1", revision: "1", businessId: actor.businessId, entityId: selection.entity,
  productId: selection.productId, variantId: selection.variantId, kind: "head_circumference", unit: "cm", minCm: 56, maxCm: 62,
  review: { status: "confirmed", actorId: actor.userId, at: before }, recordedAt: before, retrievedAt: at, validUntil: fresh, reference: "synthetic://merchant-measurement-sheet/1" });
const calls: { kind: string; actor: OperationalActor; entity?: string; product?: string; profile?: string }[] = [];
function readers(bundle = productEvidence(), records: MerchantMeasurementRecord[] = []): StorefrontProductReaders {
  return { product: async (who, entity, product, profile) => { calls.push({ kind: "passport", actor: who, entity, product, profile }); return { passport: {} as never, bundle }; },
    stock: async (who, scope) => { calls.push({ kind: "stock", actor: who, entity: scope.entity }); return { product: { id: selection.productId, title: "Synthetic cap", variant: "CAP-SLATE" }, available: 3, unit: "piece", asOf: "2026-12-11", reviewedProductEvidence: null }; },
    measurements: async () => records };
}
const forbidden = (work: () => Promise<unknown>) => assert.rejects(work, error => typeof error === "object" && error !== null && "status" in error && error.status === 403);
let passed = 0;
async function test(name: string, work: () => unknown | Promise<unknown>) { await work(); passed++; console.log(`PASS ${name}`); }

async function main() {
  await test("authorized domain readers receive actor-derived exact product/branch/profile and SKU scope", async () => {
    const result = await readStorefrontProductEvidence(actor, selection, { readers: readers(), now: at });
    assert.equal(calls[0].actor, actor); assert.equal(calls[0].entity, selection.entity); assert.equal(calls[0].product, selection.productId); assert.equal(calls[0].profile, selection.profileId);
    assert.equal(result.native.product.bundle.profile!.revision, 4); assert.equal(result.availability.value, 3); assert.equal(result.availability.alreadyExcludesReserved, true);
    assert.equal(result.reserved.value, null); assert.equal(result.price.minor, null); assert.equal(result.measurements.status, "missing"); assert.equal(result.closure.value, "adjustable");
    assert.ok(result.missing.some(text => /head-circumference/.test(text))); assert.ok(result.native.product.bundle.fields.some(f => f.attribute === "size.label"));
  });
  await test("missing optional stock mapping preserves unavailable rather than zero", async () => {
    const result = await readStorefrontProductEvidence(actor, { ...selection, stock: undefined }, { readers: readers(), now: at });
    assert.equal(result.native.stock, null); assert.equal(result.availability.value, null); assert.equal(result.availability.source, "unavailable");
  });
  await test("another branch profile business group product or stock SKU is refused", async () => {
    for (const mutate of [(bundle: ProductEvidence) => { bundle.product.branch = identity(88); }, (bundle: ProductEvidence) => { bundle.product.id = identity(89); },
      (bundle: ProductEvidence) => { bundle.profile!.id = identity(90); }, (bundle: ProductEvidence) => { bundle.profile!.scope.organisation_id = identity(91); }]) {
      const bundle = productEvidence(); mutate(bundle); await forbidden(() => readStorefrontProductEvidence(actor, selection, { readers: readers(bundle), now: at }));
    }
    await forbidden(() => readStorefrontProductEvidence(actor, { ...selection, stock: { ...selection.stock!, subject: `${identity(88)}|CAP-SLATE` } }, { readers: readers(), now: at }));
    const injected = readers(); injected.stock = async () => ({ product: { id: selection.productId, title: "Synthetic cap", variant: null }, available: 99, unit: "piece", asOf: "2026-12-11", reviewedProductEvidence: null });
    await forbidden(() => readStorefrontProductEvidence(actor, selection, { readers: injected, now: at }));
  });
  await test("reader permission failures propagate rather than returning a guessed answer", async () => {
    const injected = readers(); injected.stock = async () => { throw Object.assign(new Error("Denied by domain reader"), { status: 403 }); };
    await forbidden(() => readStorefrontProductEvidence(actor, selection, { readers: injected, now: at }));
  });
  await test("reviewed source basis exact variant age and conflicts govern closure truth", async () => {
    for (const mutate of [(b: ProductEvidence) => { b.fields[0].reviewed!.reviewId = null; },
      (b: ProductEvidence) => { b.profile!.scope.scope = "design"; b.profile!.scope.variant_id = null; },
      (b: ProductEvidence) => { b.fields[0].reviewed!.basis = "visual_inference"; },
      (b: ProductEvidence) => { b.fields[0].reviewed!.reviewedAt = "2025-01-01T00:00:00Z"; },
      (b: ProductEvidence) => { b.fields[0].reviewed!.value = "buckle"; },
      (b: ProductEvidence) => { b.fields[0].target.region_id = "decorative-region"; },
      (b: ProductEvidence) => { b.fields[0].targetLabel = "Separate accessory"; },
      (b: ProductEvidence) => { b.fields[0].reviewed!.refs = [{ id: "missing-ref", kind: "unresolved" }]; }]) {
      const bundle = productEvidence(); mutate(bundle); const result = await readStorefrontProductEvidence(actor, selection, { readers: readers(bundle), now: at });
      assert.equal(result.closure.status, "missing"); assert.equal(result.closure.value, null);
    }
    const bundle = productEvidence(); bundle.fields[0].conflictCount = 1;
    const result = await readStorefrontProductEvidence(actor, selection, { readers: readers(bundle), now: at }); assert.equal(result.closure.status, "conflict");
  });
  await test("merchant-confirmed measurements preserve exact source identity revision and timestamps", () => {
    const record = measurement(), result = normalizeMerchantMeasurements(actor, selection, [record, clone(record)], at);
    assert.equal(result.status, "verified"); assert.equal(result.measurements.length, 1); assert.equal(result.sources.length, 1);
    assert.equal(result.sources[0].recordedAt, before); assert.equal(result.sources[0].retrievedAt, at); assert.equal(result.sources[0].reference, record.reference);
    assert.equal(result.measurements[0].variantId, selection.variantId); assert.ok(result.measurements[0].sourceId.endsWith(":1"));
  });
  await test("measurements from another product variant unconfirmed stale or malformed source are excluded", () => {
    for (const mutate of [(r: MerchantMeasurementRecord) => { r.variantId = identity(92); }, (r: MerchantMeasurementRecord) => { r.productId = identity(93); },
      (r: MerchantMeasurementRecord) => { r.review.status = "unverified"; }, (r: MerchantMeasurementRecord) => { r.review.actorId = null; },
      (r: MerchantMeasurementRecord) => { r.validUntil = before; }, (r: MerchantMeasurementRecord) => { r.retrievedAt = fresh; },
      (r: MerchantMeasurementRecord) => { r.minCm = Number.NaN; }, (r: MerchantMeasurementRecord) => { r.minCm = 62; r.maxCm = 56; }]) {
      const record = measurement(); mutate(record); const result = normalizeMerchantMeasurements(actor, selection, [record], at); assert.equal(result.status, "missing"); assert.equal(result.measurements.length, 0);
    }
    for (const change of [{ businessId: identity(94) }, { entityId: identity(95) }]) assert.throws(() => normalizeMerchantMeasurements(actor, selection, [{ ...measurement(), ...change }], at), /authorized/);
  });
  await test("contradictory measurement sources and conflicting versions require review", () => {
    const first = measurement(), second = { ...measurement(), id: "measurement-2", minCm: 58, maxCm: 59 };
    const result = normalizeMerchantMeasurements(actor, selection, [first, second], at); assert.equal(result.status, "conflict"); assert.equal(result.measurements.length, 0); assert.equal(result.acceptedRecords.length, 2);
    const collision = normalizeMerchantMeasurements(actor, selection, [first, { ...first, revision: "2", maxCm: 61 }], at); assert.equal(collision.status, "conflict"); assert.equal(collision.sourceRecords.length, 2);
  });
  await test("PR102 colourway commercial seam preserves price precedence and never subtracts reserved twice", () => {
    const snapshot: ColourwayCommercialSnapshot = { businessId: actor.businessId, entityId: selection.entity, productId: selection.productId, variantId: selection.variantId, colourwayId: selection.colourwayId,
      available: 3, reserved: 2, availableBasis: "available_to_sell", priceMinor: 180000, currency: "INR", priceBasis: "colourway", sourceReferences: ["synthetic://colourway-ledger/1"], recordedAt: before, retrievedAt: at, validUntil: fresh };
    const result = normalizeColourwayCommercialSnapshot(actor, selection, snapshot, at); assert.equal(result.available, 3); assert.equal(result.reserved, 2); assert.equal(result.priceMinor, 180000); assert.equal(result.reservedAlreadyExcluded, true);
    assert.throws(() => normalizeColourwayCommercialSnapshot(actor, selection, { ...snapshot, colourwayId: identity(96) }, at), /scope/);
    assert.throws(() => normalizeColourwayCommercialSnapshot(actor, selection, { ...snapshot, validUntil: before }, at), /stale/);
    assert.throws(() => normalizeColourwayCommercialSnapshot(actor, selection, { ...snapshot, available: 1.5 }, at), /exact/);
  });
  console.log(`${passed} Product Passport/Product & Stock compatibility groups passed. All shared domain reads were controlled injected callbacks; live provider/database calls 0.`);
}
void main().catch(error => { console.error(error); process.exitCode = 1; });

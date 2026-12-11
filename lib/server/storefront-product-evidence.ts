/** Authorized Product Passport/Product & Stock compatibility boundary. No provider connection or write path. */
import type { ProductEvidence } from "@/lib/intelligence/product-evidence";
import type { Closure, EvidenceSource, MeasurementEvidence } from "@/lib/intelligence/storefront/types";
import { AuthError } from "./auth";
import type { OperationalActor } from "./operational/authz";
import { readProductEvidence } from "./intelligence-product";
import { readStockAvailability, stockSelection, type Selection } from "./product-stock";

export type StorefrontProductSelection = {
  entity: string; productId: string; variantId: string; colourwayId: string; profileId?: string;
  /** Explicit native SKU/colourway mapping. Design aggregates are not a substitute for this exact scope. */
  stock?: Selection & { variantReference: string };
};
export type MerchantMeasurementRecord = {
  id: string; revision: string; businessId: string; entityId: string; productId: string; variantId: string;
  kind: "head_circumference"; unit: "cm"; minCm: number; maxCm: number;
  review: { status: "confirmed" | "unverified" | "rejected"; actorId: string | null; at: string | null };
  recordedAt: string; retrievedAt: string; validUntil: string; reference: string;
};
export type MeasurementProjection = {
  status: "verified" | "missing" | "conflict"; measurements: MeasurementEvidence[]; sources: EvidenceSource[];
  sourceRecords: MerchantMeasurementRecord[]; acceptedRecords: MerchantMeasurementRecord[]; excludedRecords: number; missing: string[];
};
type ProductReadResult = Awaited<ReturnType<typeof readProductEvidence>>;
type StockReadResult = Awaited<ReturnType<typeof readStockAvailability>>;
export type StorefrontProductReaders = {
  product: typeof readProductEvidence;
  stock: typeof readStockAvailability;
  measurements?: (actor: OperationalActor, selection: StorefrontProductSelection) => Promise<MerchantMeasurementRecord[]>;
};
const actualReaders: StorefrontProductReaders = { product: readProductEvidence, stock: readStockAvailability };
const nowMs = (now: string) => {
  const at = Date.parse(now); if (!Number.isFinite(at)) throw new AuthError("A valid evidence observation time is required.", 400); return at;
};
const validTime = (value: string | null): value is string => Boolean(value && Number.isFinite(Date.parse(value)));
const trustedBases = new Set(["supplier_declared", "manufacturer_declared", "label_declared", "measured", "staff_observed"]);

/** Server-owned reviewed records only. Photographs, size labels and "adjustable" are not measurements. */
export function normalizeMerchantMeasurements(actor: OperationalActor, selection: StorefrontProductSelection, records: MerchantMeasurementRecord[], now: string): MeasurementProjection {
  const at = nowMs(now), sources: EvidenceSource[] = [], measurements: MeasurementEvidence[] = [], acceptedRecords: MerchantMeasurementRecord[] = [], sourceRecords: MerchantMeasurementRecord[] = [];
  if (records.length > 100) throw new AuthError("Measurement evidence exceeds the local review limit.", 400);
  const seen = new Map<string, string>(); let excludedRecords = 0; let conflict = false;
  for (const record of records) {
    if (record.businessId !== actor.businessId || record.entityId !== selection.entity)
      throw new AuthError("Measurement evidence is outside the authorized business or store.", 403);
    if (record.productId !== selection.productId || record.variantId !== selection.variantId) { excludedRecords++; continue; }
    sourceRecords.push(record);
    const contents = JSON.stringify(record), prior = seen.get(record.id);
    if (prior && prior !== contents) { conflict = true; continue; }
    if (prior) continue;
    seen.set(record.id, contents);
    if (!record.id || !record.revision || !record.reference || record.kind !== "head_circumference" || record.unit !== "cm" ||
        !Number.isFinite(record.minCm) || !Number.isFinite(record.maxCm) || record.minCm <= 0 || record.minCm > record.maxCm || record.maxCm > 99 ||
        record.review.status !== "confirmed" || !record.review.actorId || !validTime(record.review.at) ||
        !validTime(record.recordedAt) || !validTime(record.retrievedAt) || !validTime(record.validUntil) ||
        Date.parse(record.recordedAt) > Date.parse(record.retrievedAt) || Date.parse(record.retrievedAt) > at || Date.parse(record.review.at) > at ||
        Date.parse(record.review.at) < Date.parse(record.recordedAt) || Date.parse(record.review.at) > Date.parse(record.retrievedAt) || Date.parse(record.validUntil) < at) { excludedRecords++; continue; }
    const sourceId = `merchant-fit:${record.id}:${record.revision}`;
    acceptedRecords.push(record);
    measurements.push({ kind: "head_circumference", minCm: record.minCm, maxCm: record.maxCm, productId: record.productId, variantId: record.variantId, verification: "merchant_confirmed", sourceId });
    sources.push({ id: sourceId, kind: "merchant_measurement", label: "Merchant-confirmed measurement", businessId: actor.businessId, entityId: selection.entity,
      productId: record.productId, variantId: record.variantId, recordedAt: record.recordedAt, retrievedAt: record.retrievedAt, validUntil: record.validUntil, verified: true, reference: record.reference });
  }
  if (new Set(measurements.map(m => `${m.minCm}:${m.maxCm}`)).size > 1) conflict = true;
  return { status: conflict ? "conflict" : measurements.length ? "verified" : "missing", measurements: conflict ? [] : measurements,
    sources, sourceRecords, acceptedRecords, excludedRecords, missing: conflict ? ["Merchant measurement records disagree; resolve their exact source revisions before using a fit claim."] : measurements.length ? [] : ["Provide a current merchant-confirmed head-circumference range for this exact colourway in centimetres."] };
}

function closureProjection(bundle: ProductEvidence, selection: StorefrontProductSelection, now: string, maxAgeMs: number) {
  const fields = bundle.fields.filter(field => field.attribute === "closure.type");
  const exact = bundle.profile?.scope.scope === "variant" && bundle.profile.scope.variant_id === selection.variantId && bundle.profile.scope.item_id === selection.productId;
  const usable = exact ? fields.filter(field => field.target.region_id === null && !field.targetLabel && field.reviewed?.reviewId && field.reviewed.reviewedAt && field.reviewed.value && !field.conflictCount &&
    trustedBases.has(field.reviewed.basis) && validTime(field.reviewed.reviewedAt) && Date.parse(field.reviewed.reviewedAt) <= Date.parse(now) &&
    Date.parse(now) - Date.parse(field.reviewed.reviewedAt) <= maxAgeMs && field.reviewed.refs.length > 0 && !field.reviewed.refs.some(ref => ref.kind === "unresolved")) : [];
  const values = usable.map(field => ({ field, value: field.reviewed!.value!.trim().toLowerCase().replace(/[ -]+/g, "_") }))
    .filter(({ value }) => ["adjustable", "fixed", "fixed_size", "non_adjustable"].includes(value));
  const normal = values.map(({ value }) => value === "adjustable" ? "adjustable" : "fixed") as Exclude<Closure, "unknown">[];
  const conflict = fields.some(field => field.conflictCount > 0) || new Set(normal).size > 1;
  return { status: conflict ? "conflict" as const : normal.length ? "verified" as const : "missing" as const, value: conflict ? null : normal[0] ?? null,
    observations: values.map(({ field }) => field.reviewed!), nativeFields: fields,
    missing: conflict ? ["Reviewed closure observations disagree."] : normal.length ? [] : ["Exact-colourway reviewed adjustable/fixed closure evidence is unavailable; design-only and visual suggestions were not promoted."] };
}

export type StorefrontProductEvidenceEnvelope = {
  version: 1; scope: { businessId: string; entityId: string; productId: string; variantId: string; colourwayId: string };
  retrievedAt: string; native: { product: ProductReadResult; stock: StockReadResult | null };
  measurements: MeasurementProjection; closure: ReturnType<typeof closureProjection>;
  availability: { value: number | null; unit: string | null; asOf: string | null; alreadyExcludesReserved: true; source: "Product & Stock" | "unavailable" };
  reserved: { value: null; coverage: "unavailable" }; price: { minor: null; currency: null; coverage: "unavailable" };
  missing: string[]; limitations: string[];
};

/** Reuses authorized domain readers, rather than reading operational tables or provider credentials independently. */
export async function readStorefrontProductEvidence(
  actor: OperationalActor, selection: StorefrontProductSelection,
  options: { readers?: StorefrontProductReaders; now?: string; maxAttributeAgeMs?: number } = {},
): Promise<StorefrontProductEvidenceEnvelope> {
  const now = options.now ?? new Date().toISOString(); nowMs(now);
  const maxAge = options.maxAttributeAgeMs ?? 30 * 86_400_000;
  if (!Number.isFinite(maxAge) || maxAge < 1 || maxAge > 366 * 86_400_000) throw new AuthError("Invalid product-evidence freshness policy.", 400);
  const readers = options.readers ?? actualReaders;
  // readProductEvidence performs passport function permission, business group, branch grant and exact profile checks.
  const product = await readers.product(actor, selection.entity, selection.productId, selection.profileId);
  if (product.bundle.product.id !== selection.productId || product.bundle.product.branch !== selection.entity ||
      (selection.profileId && product.bundle.profile?.id !== selection.profileId)) throw new AuthError("Product evidence does not match the selected store, product or profile.", 403);
  // ClothingProfile.organisation_id is the authenticated business ID (smart-capture's native contract),
  // while passportAccess separately enforces the product's business-group membership.
  if (product.bundle.profile && product.bundle.profile.scope.organisation_id !== actor.businessId)
    throw new AuthError("Product evidence belongs to another business.", 403);
  let stock: StockReadResult | null = null;
  if (selection.stock) {
    const supplied = selection.stock;
    const scoped = stockSelection(supplied);
    if (scoped.entity !== selection.entity || scoped.subject !== `${selection.productId}|${supplied.variantReference}` || !supplied.variantReference)
      throw new AuthError("Choose an explicit colourway stock mapping in this store.", 403);
    // readStockAvailability enforces inventory AND sales functions plus branch/location grants.
    stock = await readers.stock(actor, scoped);
    if (stock.product.id !== selection.productId || stock.product.variant !== supplied.variantReference || stock.unit !== scoped.unit)
      throw new AuthError("Stock evidence is not the selected colourway and unit.", 403);
    if (stock.available !== null && (!Number.isSafeInteger(stock.available) || stock.available < 0)) throw new AuthError("Stock evidence is not an exact non-negative quantity.", 409);
  }
  const records = readers.measurements ? await readers.measurements(actor, selection) : [];
  const measurements = normalizeMerchantMeasurements(actor, selection, records, now);
  const closure = closureProjection(product.bundle, selection, now, maxAge);
  return { version: 1, scope: { businessId: actor.businessId, entityId: selection.entity, productId: selection.productId, variantId: selection.variantId, colourwayId: selection.colourwayId },
    retrievedAt: now, native: { product, stock }, measurements, closure,
    availability: { value: stock?.available ?? null, unit: stock?.unit ?? null, asOf: stock?.asOf ?? null, alreadyExcludesReserved: true, source: stock ? "Product & Stock" : "unavailable" },
    reserved: { value: null, coverage: "unavailable" }, price: { minor: null, currency: null, coverage: "unavailable" },
    missing: [...product.bundle.missing, ...measurements.missing, ...closure.missing,
      ...(!stock ? ["Exact-colourway Product & Stock availability was not requested."] : stock.available === null ? ["Product & Stock could not establish an unconflicted available quantity."] : []),
      "The shared availability envelope does not expose reserved quantity or selling price; neither was inferred."],
    limitations: ["Available quantity is already saleable/available-to-sell; reserved stock must not be subtracted again.", "A design-level balance is not a colourway balance.", "Passport size labels, photographs and adjustable closure cannot establish head circumference.", "No Shopify or other live provider connection was opened by this compatibility adapter."] };
}

/** PR #102 interface: exact colourway stock/price, preserving source and native price precedence. */
export type ColourwayCommercialSnapshot = {
  businessId: string; entityId: string; productId: string; variantId: string; colourwayId: string;
  available: number; reserved: number; availableBasis: "available_to_sell"; priceMinor: number; currency: string;
  priceBasis: "receipt" | "colourway" | "design_fallback"; sourceReferences: string[];
  recordedAt: string; retrievedAt: string; validUntil: string;
};
export function normalizeColourwayCommercialSnapshot(actor: OperationalActor, selection: StorefrontProductSelection, snapshot: ColourwayCommercialSnapshot, now: string) {
  const at = nowMs(now);
  if (snapshot.businessId !== actor.businessId || snapshot.entityId !== selection.entity || snapshot.productId !== selection.productId ||
      snapshot.variantId !== selection.variantId || snapshot.colourwayId !== selection.colourwayId) throw new AuthError("Commercial evidence belongs to another exact product scope.", 403);
  if (snapshot.availableBasis !== "available_to_sell" || ![snapshot.available, snapshot.reserved, snapshot.priceMinor].every(v => Number.isSafeInteger(v) && v >= 0) ||
      !/^[A-Z]{3}$/.test(snapshot.currency) || !snapshot.sourceReferences.length || snapshot.sourceReferences.some(ref => !ref) ||
      !["receipt", "colourway", "design_fallback"].includes(snapshot.priceBasis) || !validTime(snapshot.recordedAt) || !validTime(snapshot.retrievedAt) || !validTime(snapshot.validUntil) ||
      Date.parse(snapshot.recordedAt) > Date.parse(snapshot.retrievedAt) || Date.parse(snapshot.retrievedAt) > at || Date.parse(snapshot.validUntil) < at)
    throw new AuthError("Commercial evidence is stale, incomplete or not an exact available-to-sell snapshot.", 409);
  return { ...snapshot, available: snapshot.available, normalization: "exact_colourway_available_to_sell" as const, reservedAlreadyExcluded: true as const };
}

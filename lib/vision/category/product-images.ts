import { createHash } from "node:crypto";
import sharp from "sharp";
import { prepareInvoiceImage } from "@/lib/intelligence/image-quality";
import { MAX_FILE_BYTES } from "@/lib/vision/contracts";
import { attributeApplicability, missingRequiredViews, type MetadataEvidence, type ViewEvidence, type VisualProtocol } from "./protocol";

/**
 * Admission contract for product photographs that Connect (Agent 1) has already retrieved.
 * This module never fetches: bytes arrive as Connect's DocumentResult, after Connect's consent,
 * egress allowlist and retention checks. It re-verifies what it can see and records provenance.
 */
export const PRODUCT_IMAGE_SCHEMA = "threadflo.product-image.v1" as const;
export const IMAGE_PURPOSE = "catalogue_image_intelligence" as const;
const MEDIA = { "image/jpeg": "jpeg", "image/png": "png", "image/webp": "webp" } as const;
const MIN_USABLE_SIDE = 600;

/** Same shape as lib/research/contract.ts DocumentResult on feature/connect-infrastructure. */
export type DocumentResult = { filename: string; mediaType: string; bytes: Uint8Array; checksum?: { algorithm: "sha256" | "md5"; value: string } };

export type ProductImageSource = {
  businessId: string;
  connectionId: string;
  provider: string;
  /** Agent 5's external identity keys, passed through unchanged. */
  productExternalId: string;
  variantExternalId: string | null;
  mediaExternalId: string;
  /** Host the bytes came from. Signed query strings are never stored or hashed. */
  sourceHost: string;
  position: number | null;
  retrievedAt: string;
  consent: { consentId: string; purposes: string[]; revokedAt: string | null; retentionDays: number; modelTraining: false; crossTenant: false };
};

export type ProductImageRecord = {
  schema: typeof PRODUCT_IMAGE_SCHEMA;
  businessId: string;
  sha256: string;
  byteLength: number;
  mediaType: keyof typeof MEDIA;
  width: number;
  height: number;
  /** Every catalogue occurrence of these bytes. One stored original, many associations. */
  associations: Omit<ProductImageSource, "businessId" | "consent">[];
  consentIds: string[];
  retainUntil: string;
  quality: { usable: boolean; issues: string[]; blurVariance: number | null };
  /** Set only by a classifier (unverified) or a person (verified). Admission never guesses. */
  view: { id: string | null; protocolId: string | null; verified: boolean };
  originalPreserved: true;
};

export type Admission =
  | { ok: true; record: ProductImageRecord; duplicateOf: string | null }
  | { ok: false; reason: string };

/** Tenant-scoped content index. Never consulted across businesses. */
export type ImageIndex = Map<string, ProductImageRecord>;
const indexKey = (businessId: string, sha256: string) => `${businessId}:${sha256}`;

export async function admitProductImage(source: ProductImageSource, doc: DocumentResult, index: ImageIndex, allowedHosts: readonly string[]): Promise<Admission> {
  const c = source.consent;
  if (!c.purposes.includes(IMAGE_PURPOSE)) return { ok: false, reason: "consent_purpose_missing" };
  if (c.revokedAt) return { ok: false, reason: "consent_revoked" };
  if (c.modelTraining !== false || c.crossTenant !== false) return { ok: false, reason: "consent_scope" };
  if (!Number.isInteger(c.retentionDays) || c.retentionDays < 1) return { ok: false, reason: "retention_required" };
  if (!allowedHosts.includes(source.sourceHost.toLowerCase())) return { ok: false, reason: "host_not_allowlisted" };
  if (!(doc.mediaType in MEDIA)) return { ok: false, reason: "media_type" };
  if (doc.bytes.byteLength === 0 || doc.bytes.byteLength > MAX_FILE_BYTES) return { ok: false, reason: "size" };
  const sha256 = createHash("sha256").update(doc.bytes).digest("hex");
  if (doc.checksum) {
    const actual = doc.checksum.algorithm === "sha256" ? sha256 : createHash("md5").update(doc.bytes).digest("hex");
    if (actual !== doc.checksum.value.toLowerCase()) return { ok: false, reason: "checksum_mismatch" };
  }
  let meta: sharp.Metadata;
  try { meta = await sharp(Buffer.from(doc.bytes)).metadata(); } catch { return { ok: false, reason: "undecodable" }; }
  if (meta.format !== MEDIA[doc.mediaType as keyof typeof MEDIA] || !meta.width || !meta.height) return { ok: false, reason: "content_type_mismatch" };

  const { businessId, consent, ...association } = source;
  const retainUntil = new Date(Date.parse(source.retrievedAt) + c.retentionDays * 86_400_000).toISOString();
  const existing = index.get(indexKey(businessId, sha256));
  if (existing) {
    const known = existing.associations.some(a => a.provider === association.provider && a.mediaExternalId === association.mediaExternalId && a.variantExternalId === association.variantExternalId);
    const record: ProductImageRecord = {
      ...existing,
      associations: known ? existing.associations : [...existing.associations, association],
      consentIds: [...new Set([...existing.consentIds, consent.consentId])],
      retainUntil: retainUntil > existing.retainUntil ? retainUntil : existing.retainUntil,
    };
    index.set(indexKey(businessId, sha256), record);
    return { ok: true, record, duplicateOf: sha256 };
  }
  const prepared = await prepareInvoiceImage(Buffer.from(doc.bytes), doc.mediaType);
  const issues = [...prepared.issues, ...(Math.min(meta.width, meta.height) < MIN_USABLE_SIDE ? ["low_resolution"] : [])];
  const record: ProductImageRecord = {
    schema: PRODUCT_IMAGE_SCHEMA, businessId, sha256, byteLength: doc.bytes.byteLength, mediaType: doc.mediaType as keyof typeof MEDIA,
    width: meta.width, height: meta.height, associations: [association], consentIds: [consent.consentId], retainUntil,
    quality: { usable: issues.length === 0, issues, blurVariance: prepared.blurVariance ?? null },
    view: { id: null, protocolId: null, verified: false },
    originalPreserved: true,
  };
  index.set(indexKey(businessId, sha256), record);
  return { ok: true, record, duplicateOf: null };
}

/** A classifier proposes, a person verifies. Re-labelling a verified view needs a person. */
export function assignView(record: ProductImageRecord, protocol: VisualProtocol, view: string, by: "classifier" | "person"): ProductImageRecord | null {
  if (!protocol.views.some(v => v.id === view)) return null;
  if (record.view.verified && by === "classifier") return null;
  return { ...record, view: { id: view, protocolId: protocol.protocolId, verified: by === "person" } };
}

export type CoverageReport = {
  productExternalId: string;
  protocolId: string;
  protocolVersion: string;
  images: number;
  usableImages: number;
  unclassifiedImages: number;
  viewsPresent: string[];
  missingRequiredViews: string[];
  missingOptionalViews: string[];
  attributes: ReturnType<typeof attributeApplicability>;
  /** Views that would turn the most "insufficient_image_evidence" attributes into supported ones. Advice, not a requirement. */
  suggestedViews: { view: string; unlocks: string[] }[];
};

/** What a product's existing photographs can and cannot support under one protocol. */
export function coverageReport(protocol: VisualProtocol, productExternalId: string, images: ProductImageRecord[], metadata: MetadataEvidence[] = []): CoverageReport {
  const own = images.filter(i => i.associations.some(a => a.productExternalId === productExternalId));
  const evidence: ViewEvidence[] = own.filter(i => i.view.id && i.view.protocolId === protocol.protocolId).map(i => ({ view: i.view.id!, sha256: i.sha256, viewVerified: i.view.verified, usable: i.quality.usable }));
  const attributes = attributeApplicability(protocol, evidence, metadata);
  const present = [...new Set(evidence.filter(e => e.usable).map(e => e.view))];
  const unlock = new Map<string, string[]>();
  for (const a of attributes) if (a.standing === "insufficient_image_evidence") for (const v of a.missingViews) unlock.set(v, [...(unlock.get(v) ?? []), a.key]);
  return {
    productExternalId, protocolId: protocol.protocolId, protocolVersion: protocol.version,
    images: own.length, usableImages: own.filter(i => i.quality.usable).length, unclassifiedImages: own.filter(i => !i.view.id).length,
    viewsPresent: present,
    missingRequiredViews: missingRequiredViews(protocol, evidence),
    missingOptionalViews: protocol.views.filter(v => !v.required && !present.includes(v.id)).map(v => v.id),
    attributes,
    suggestedViews: [...unlock].map(([view, unlocks]) => ({ view, unlocks })).sort((a, b) => b.unlocks.length - a.unlocks.length || a.view.localeCompare(b.view)),
  };
}

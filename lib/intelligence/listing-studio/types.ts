/**
 * Listing Studio snapshot and output types. Build-for-review only (INT-AGT-008): read/propose, never publish.
 *
 * Input shapes are deliberately the projections Threadflo already produces, not new records:
 * - `evidence` is the `fields` part of `productEvidence()` (lib/intelligence/product-evidence.ts);
 * - `colourways` are `ThreadfloVariant` rows (lib/provider-normalizers/variant-mapping.ts) plus the Item Master link;
 * - `itemMasters` are a pick of `ItemMaster` (lib/os-types.ts);
 * - `photos` carry the Passport media id and capture role (lib/passport/media.ts, smart-capture `Asset.roles`);
 * - `shopify.confirmedMappings` are owner-confirmed rows of the channel variant review
 *   (lib/integrations/shopify/variant-review.ts, migration 20261213100000_channel_variant_confirmation).
 */
import type { ItemMaster } from "@/lib/os-types";
import type { ProductEvidence } from "@/lib/intelligence/product-evidence";
import type { ThreadfloVariant } from "@/lib/provider-normalizers/variant-mapping";

/** One field of `ProductEvidence["fields"]`, kept structurally compatible. */
export type EvidenceField = Pick<
  ProductEvidence["fields"][number],
  "attribute" | "pendingCount" | "conflictCount"
> & {
  target?: { component_id: string; region_id?: string | null };
  targetLabel?: string;
  reviewed: {
    id: string;
    basis: string;
    reviewId: string | null;
    reviewedAt?: string | null;
    value: string | null;
    availability?: string;
  } | null;
};

export type EvidenceBundle = {
  retrievedAt: string;
  profileId?: string | null;
  fields: EvidenceField[];
};

/** Deterministic pixel measurements produced offline by measurePhoto() (image-metrics.ts). */
export type ImageMetrics = {
  width: number;
  height: number;
  /** Laplacian variance on a 256 px greyscale copy (same proxy as lib/intelligence/image-quality.ts). */
  blurVariance: number;
  /** Mean luma 0–255. */
  meanLuma: number;
  /** Share of pixels with luma < 16 and > 240. */
  darkClipped: number;
  brightClipped: number;
  /** Standard deviation of luma along a border band; low means a plain background. */
  borderLumaStdDev: number;
  borderMeanRgb: [number, number, number];
  /** Mean colour of centre pixels that differ from the border; the likely product colour. */
  dominantRgb: [number, number, number];
};

export type PhotoInput = {
  id: string;
  /** Capture roles (smart-capture Asset.roles), e.g. front, back, side, pallu, border_detail, label. */
  roles: string[];
  main?: boolean;
  /** Which colourway the photo shows, when known. */
  colourwayId?: string | null;
  /** null = not measured; QA abstains for this photo. */
  metrics: ImageMetrics | null;
  /** Local file for the offline CLI's --measure; never fetched. */
  file?: string;
};

export type ColourwayInput = ThreadfloVariant & {
  /** Verified Threadflo variant (INT-CORE-002). Unverified colourways never become Shopify variants. */
  verified: boolean;
  itemMasterId: string | null;
  /** Verified available units; null = unknown (not zero). */
  available: number | null;
  /** Variant-scope reviewed facts (e.g. per-size measurements). */
  evidence?: EvidenceBundle | null;
};

export type ItemMasterRef = Pick<
  ItemMaster,
  "id" | "business_item_code" | "barcode" | "hsn_sac" | "status"
>;

export type ProductInput = {
  designId: string;
  code: string;
  /** Internal name; never copied into listing text. */
  title: string;
  category: string | null;
  evidence: EvidenceBundle | null;
  evidenceGap?: "permission_denied" | "not_captured" | null;
  photos: PhotoInput[];
  colourways: ColourwayInput[];
  /** Untrusted source text. Recorded as present, never used for claims. */
  supplierDescription?: string | null;
  ocrText?: string | null;
};

export type ListingSnapshot = {
  schema: "threadflo.listing-studio.snapshot.v1";
  generatedAt: string;
  businessId: string;
  products: ProductInput[];
  itemMasters: ItemMasterRef[];
  /** null = Shopify catalogue not read: listing state is unknown. */
  shopify: {
    asOf: string;
    confirmedMappings: { threadfloVariant: string; shopifyVariant: string }[];
  } | null;
};

export type StaffConfirm = {
  slot: string;
  label: string;
  reason: string;
  attributes: string[];
  scope?: string;
};

/** Typed seam for a later background model. Not implemented in this version, and never called by the engine.
 * The provider sees the photo only to return a mask; it never returns product pixels. Threadflo composites the
 * original pixels over the backdrop locally with Sharp, as the Creative pipeline does (lib/intelligence/creative/render.ts). */
export interface BackgroundProvider {
  readonly id: string;
  segment(
    photo: Buffer,
  ): Promise<{ width: number; height: number; mask: Uint8Array }>;
  backdrop(brief: {
    style: "studio_white" | "lifestyle_scene";
    width: number;
    height: number;
    category: string;
  }): Promise<Buffer>;
}

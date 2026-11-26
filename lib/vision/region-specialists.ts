import { createHash } from "node:crypto";
import { labDistribution, pixelsFrom, type PixelData } from "@/lib/visual-decomposition/engine";
import { featureIdentity, type FeatureIdentity } from "@/lib/visual-decomposition/feature-cache";
import { DINO_MODEL, DINO_PREPROCESS, DINO_VERSION } from "@/lib/visual-decomposition/pretrained";
import { geometryError, type Point, type RegionGeometry, type RegionKind } from "@/lib/vision/region-geometry";

export { DINO_MODEL, DINO_PREPROCESS, DINO_VERSION };

export const EVIDENCE_SCHEMA = "threadflo.region-specialist.v1";
export const GALLERY_ID = "threadflo.saree-motif-gallery";
export const GALLERY_VERSION = "keyless-fixture-v1";
export const COLOUR_METHOD = "masked_CIELAB_D65";
const COLOUR_PREPROCESS = "rotate-upright-flatten-white-srgb-CIELAB-D65";
const RELIABLE_COSINE = 0.9;

export function regionSpecialistsEnabled() {
  return process.env.THREADFLO_REGION_SPECIALISTS === "1";
}

export type RegionSource = {
  businessId: string;
  observationId: string;
  revision: number;
  regionType: RegionKind;
  reviewStatus: "saved" | "superseded" | "removed";
  geometry: RegionGeometry;
  assetId: string;
  generation: number;
  version: number;
  originalSha256: string;
  orientation: number;
  width: number;
  height: number;
  active: boolean;
  stored: boolean;
  mode: "product" | "invoice";
  removalPending: boolean;
};

export type RegionEmbedding = {
  vector: number[];
  modelId: string;
  modelVersion: string;
  preprocessing: string;
  source: "dinov2-worker" | "keyless-fixture";
};

export type GalleryEntry = {
  id: string;
  businessId: string;
  label: string;
  vector: number[];
  modelId: string;
  modelVersion: string;
};

export type ReferenceGallery = {
  id: string;
  version: string;
  validated: boolean;
  entries: GalleryEntry[];
};

export type SpecialistReport = {
  schema: typeof EVIDENCE_SCHEMA;
  attributesAccepted: false;
  motifIdentityAccepted: false;
  modifiesOperations: false;
  refused: null | "stale" | "tenant" | "removed" | "scope";
  region: RegionSource | null;
  colour: { task: "photographic_colour"; status: "observed" | "not_run" | "unknown"; physicalFabricColour: "unknown"; method: string; preprocessing: string; lab: { L: number; a: number; b: number } | null; displayHex: string | null; calibration: null; reason: string | null };
  feature: { status: "cached" | "extracted" | "not_run"; modelId: string; modelVersion: string; preprocessing: string; dimension: number | null; source: RegionEmbedding["source"] | null; vectorSha256: string | null; checkpointVerified: false; cacheKey: string | null; reason: string | null };
  motif: { task: "motif_similarity"; status: "no_reliable_match" | "provisional_ranking" | "not_run"; identityAccepted: false; galleryId: string; galleryVersion: string; validatedGallery: boolean; candidates: { id: string; label: string; cosine: number; provisional: true }[]; reason: string | null };
  pattern: { task: "pattern"; status: "unsupported"; reason: string };
  border: { task: "border_geometry"; status: "unsupported"; reason: string };
};

const features = new Map<string, RegionEmbedding>();

export function resetFeatureCache() {
  features.clear();
}

export function compatibleEmbedding(embedding: RegionEmbedding | null | undefined): embedding is RegionEmbedding {
  return Boolean(embedding && embedding.modelId === DINO_MODEL && embedding.modelVersion === DINO_VERSION && embedding.preprocessing === DINO_PREPROCESS && embedding.vector.length === 384 && embedding.vector.every(Number.isFinite) && Math.hypot(...embedding.vector) > 0);
}

export function resolveCurrentRegion(region: RegionSource, businessId: string): SpecialistReport["refused"] {
  if (region.businessId !== businessId) return "tenant";
  if (region.reviewStatus === "removed" || region.removalPending) return "removed";
  if (geometryError(region.geometry) || !["body", "border", "pallu", "motif"].includes(region.regionType)) return "scope";
  if (region.reviewStatus !== "saved" || !region.active || !region.stored || region.mode !== "product") return "stale";
  if (![1, 3, 6, 8].includes(region.orientation) || !(region.width > 0) || !(region.height > 0) || !region.originalSha256) return "stale";
  return null;
}

function uprightBox(geometry: RegionGeometry, width: number, height: number) {
  if (geometry.kind === "rectangle") {
    return {
      x: Math.max(0, Math.floor(geometry.x * width)),
      y: Math.max(0, Math.floor(geometry.y * height)),
      width: Math.max(1, Math.min(width, Math.ceil((geometry.x + geometry.width) * width)) - Math.max(0, Math.floor(geometry.x * width))),
      height: Math.max(1, Math.min(height, Math.ceil((geometry.y + geometry.height) * height)) - Math.max(0, Math.floor(geometry.y * height))),
    };
  }
  const xs = geometry.points.map(point => point.x);
  const ys = geometry.points.map(point => point.y);
  const x = Math.max(0, Math.floor(Math.min(...xs) * width));
  const y = Math.max(0, Math.floor(Math.min(...ys) * height));
  return { x, y, width: Math.max(1, Math.ceil(Math.max(...xs) * width) - x), height: Math.max(1, Math.ceil(Math.max(...ys) * height) - y) };
}

function contains(geometry: RegionGeometry, point: Point) {
  if (geometry.kind === "rectangle") return point.x >= geometry.x && point.x < geometry.x + geometry.width && point.y >= geometry.y && point.y < geometry.y + geometry.height;
  let inside = false;
  const points = geometry.points;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i];
    const b = points[j];
    if ((a.y > point.y) !== (b.y > point.y) && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

function regionIndexes(pixels: PixelData, geometry: RegionGeometry) {
  const indexes: number[] = [];
  for (let y = 0; y < pixels.height; y++) for (let x = 0; x < pixels.width; x++) {
    if (contains(geometry, { x: (x + 0.5) / pixels.width, y: (y + 0.5) / pixels.height })) indexes.push(y * pixels.width + x);
  }
  return indexes;
}

function cosine(left: number[], right: number[]) {
  if (left.length !== right.length || !left.length) return null;
  let dot = 0;
  let leftNorm = 0;
  let rightNorm = 0;
  for (let index = 0; index < left.length; index++) {
    dot += left[index] * right[index];
    leftNorm += left[index] ** 2;
    rightNorm += right[index] ** 2;
  }
  if (leftNorm <= 0 || rightNorm <= 0) return null;
  return dot / Math.sqrt(leftNorm * rightNorm);
}

function empty(region: RegionSource | null, refused: SpecialistReport["refused"], featureReason: string | null, motifStatus: SpecialistReport["motif"]["status"], motifReason: string | null): SpecialistReport {
  return {
    schema: EVIDENCE_SCHEMA, attributesAccepted: false, motifIdentityAccepted: false, modifiesOperations: false, refused, region,
    colour: { task: "photographic_colour", status: "not_run", physicalFabricColour: "unknown", method: COLOUR_METHOD, preprocessing: COLOUR_PREPROCESS, lab: null, displayHex: null, calibration: null, reason: refused ? "The region is not current evidence." : null },
    feature: { status: "not_run", modelId: DINO_MODEL, modelVersion: DINO_VERSION, preprocessing: DINO_PREPROCESS, dimension: null, source: null, vectorSha256: null, checkpointVerified: false, cacheKey: null, reason: featureReason },
    motif: { task: "motif_similarity", status: motifStatus, identityAccepted: false, galleryId: GALLERY_ID, galleryVersion: GALLERY_VERSION, validatedGallery: false, candidates: [], reason: motifReason },
    pattern: { task: "pattern", status: "unsupported", reason: "No validated pattern specialist is pinned." },
    border: { task: "border_geometry", status: "unsupported", reason: "No validated border-geometry specialist is pinned." },
  };
}

/** Synthetic references for one business. These are not measured saree motifs. */
export function keylessGallery(businessId: string, query: number[]): ReferenceGallery {
  const shift = query.map((value, index) => value + (index === 0 ? 0.02 : 0));
  const norm = Math.hypot(...shift) || 1;
  return {
    id: GALLERY_ID, version: GALLERY_VERSION, validated: false,
    entries: [
      { id: "fixture-near", businessId, label: "keyless near field", vector: shift.map(value => value / norm), modelId: DINO_MODEL, modelVersion: DINO_VERSION },
      { id: "fixture-far", businessId, label: "keyless far field", vector: query.map((value, index) => (index % 2 ? -value : value)), modelId: DINO_MODEL, modelVersion: DINO_VERSION },
    ],
  };
}

export function unitVector(seed: number) {
  const vector = Array.from({ length: 384 }, (_, index) => Math.sin(seed * (index + 1)));
  const norm = Math.hypot(...vector) || 1;
  return vector.map(value => value / norm);
}

export async function analyseRegion(input: {
  businessId: string;
  region: RegionSource;
  image?: Buffer;
  gallery: ReferenceGallery;
  embed?: (identity: FeatureIdentity) => Promise<RegionEmbedding | null> | RegionEmbedding | null;
}): Promise<SpecialistReport> {
  const refused = resolveCurrentRegion(input.region, input.businessId);
  if (refused) return empty(input.region, refused, "The region was not embedded.", "not_run", "Similarity was not run.");
  const report = empty(input.region, null, null, "not_run", null);
  const colourEligible = input.region.regionType === "body" || input.region.regionType === "border" || input.region.regionType === "pallu";
  if (!colourEligible) report.colour.reason = "Colour is limited to body, border, and pallu regions.";
  else if (!input.image) report.colour = { ...report.colour, status: "unknown", reason: "The source photograph is not available." };
  else {
    const { pixels } = await pixelsFrom(input.image);
    const indexes = regionIndexes(pixels, input.region.geometry);
    if (indexes.length < 8) report.colour = { ...report.colour, status: "unknown", reason: "The region does not cover enough of the photograph." };
    else {
      const distribution = labDistribution(pixels, indexes);
      report.colour = { ...report.colour, status: "observed", lab: { L: distribution.mean[0], a: distribution.mean[1], b: distribution.mean[2] }, displayHex: distribution.displayHexRange[1], reason: "Observed photograph colour. Physical fabric colour is unknown without calibration." };
    }
  }
  if (input.gallery.id !== GALLERY_ID || input.gallery.version !== GALLERY_VERSION) {
    report.motif = { ...report.motif, status: "not_run", galleryId: input.gallery.id, galleryVersion: input.gallery.version, validatedGallery: input.gallery.validated, reason: "The reference gallery version is not the pinned catalogue." };
    report.feature.reason = "The embedding was not compared because the gallery version does not match.";
    return report;
  }
  if (!input.image || !input.embed) {
    report.feature.reason = "DINOv2 ViT-S/14 is not available. No similarity was computed.";
    report.motif.reason = report.feature.reason;
    return report;
  }
  const identity = featureIdentity(
    { businessId: input.businessId, runId: `${input.region.observationId}:${input.region.revision}`, assetId: input.region.assetId },
    input.image,
    { originalSha256: input.region.originalSha256, preprocessing: `${DINO_PREPROCESS}:orient-${input.region.orientation}:${input.region.regionType}` },
  );
  const scoped = `${input.businessId}:${identity.key}:${DINO_MODEL}@${DINO_VERSION}`;
  let embedding = features.get(scoped) || null;
  let cacheHit = Boolean(embedding);
  if (!embedding) {
    embedding = await input.embed(identity);
    if (compatibleEmbedding(embedding)) features.set(scoped, embedding);
    else embedding = null;
  }
  if (!embedding) {
    report.feature = { ...report.feature, cacheKey: identity.key, reason: "The embedding is missing or its model version does not match the pinned DINOv2 ViT-S/14." };
    report.motif.reason = report.feature.reason;
    return report;
  }
  report.feature = { status: cacheHit ? "cached" : "extracted", modelId: embedding.modelId, modelVersion: embedding.modelVersion, preprocessing: embedding.preprocessing, dimension: 384, source: embedding.source, vectorSha256: createHash("sha256").update(JSON.stringify(embedding.vector)).digest("hex"), checkpointVerified: false, cacheKey: identity.key, reason: null };
  if (input.region.regionType !== "motif") {
    report.motif.reason = "Motif similarity uses a motif region. This region remains photographic evidence only.";
    return report;
  }
  const candidates = input.gallery.entries
    .filter(entry => entry.businessId === input.businessId && entry.modelId === DINO_MODEL && entry.modelVersion === DINO_VERSION)
    .map(entry => ({ id: entry.id, label: entry.label, cosine: cosine(embedding.vector, entry.vector), provisional: true as const }))
    .filter((entry): entry is { id: string; label: string; cosine: number; provisional: true } => entry.cosine !== null)
    .sort((left, right) => right.cosine - left.cosine);
  const top = candidates[0]?.cosine || 0;
  const reliable = input.gallery.validated && top >= RELIABLE_COSINE;
  report.motif = {
    task: "motif_similarity", status: reliable ? "provisional_ranking" : "no_reliable_match", identityAccepted: false,
    galleryId: input.gallery.id, galleryVersion: input.gallery.version, validatedGallery: input.gallery.validated, candidates,
    reason: reliable ? "Provisional only. The score does not accept a motif identity." : "No reliable motif match. A similarity score is not an accepted motif identity.",
  };
  return report;
}

/** Cache status and request text are not part of the saved scientific identity. */
export function evidenceIdentity(report: SpecialistReport) {
  const region = report.region;
  return {
    schema: report.schema, attributesAccepted: false, motifIdentityAccepted: false, modifiesOperations: false, refused: report.refused,
    region: region ? { observationId: region.observationId, revision: region.revision, regionType: region.regionType, geometry: region.geometry, assetId: region.assetId, generation: region.generation, version: region.version, originalSha256: region.originalSha256, orientation: region.orientation } : null,
    colour: { status: report.colour.status, physicalFabricColour: report.colour.physicalFabricColour, method: report.colour.method, preprocessing: report.colour.preprocessing, lab: report.colour.lab, displayHex: report.colour.displayHex, calibration: null },
    feature: { modelId: report.feature.modelId, modelVersion: report.feature.modelVersion, preprocessing: report.feature.preprocessing, dimension: report.feature.dimension, source: report.feature.source, vectorSha256: report.feature.vectorSha256, checkpointVerified: false },
    motif: { status: report.motif.status, galleryId: report.motif.galleryId, galleryVersion: report.motif.galleryVersion, validatedGallery: report.motif.validatedGallery, candidates: report.motif.candidates },
    pattern: report.pattern.status, border: report.border.status,
  };
}

export function evidenceHash(report: SpecialistReport) {
  return createHash("sha256").update(JSON.stringify(evidenceIdentity(report))).digest("hex");
}

export function regionCropBox(region: RegionSource) {
  return uprightBox(region.geometry, region.width, region.height);
}

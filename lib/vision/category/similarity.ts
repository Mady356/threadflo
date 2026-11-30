import { identitiesEqual, type EntityLink } from "@/lib/canonical/links";
import { cosineSimilarity } from "@/lib/visual-decomposition/engine";
import { usableVector } from "@/lib/visual-decomposition/similarity";
import type { VisualProtocol } from "./protocol";

/**
 * Similarity between catalogue products. Every relation here is visual. None of them is commercial identity,
 * and nothing in this module merges, links as same_as, or verifies a product or variant.
 */
export type SimilarityKind =
  | "identical_product" // only from a verified canonical same_as link (a person or a deterministic key), never from pixels
  | "same_image_bytes" // identical sha256: the same photograph, which merchants reuse across different products
  | "visually_similar" // whole-image embedding
  | "similar_shape" // shape task embedding over shape views
  | "shared_decoration" // decoration-region embedding
  | "similar_colour" // photographic palette distance
  | "similar_region_attribute"; // same proposed or accepted value of one protocol attribute

/** One comparable vector space. Two vectors are compared only when every field matches. */
export type EmbeddingSpace = { attributeSchemaId: string; protocolId: string; modelId: string; modelVersion: string; preprocessing: string; dimension: number; level: "image" | "region"; region: string | null };
export type Threshold = { id: string; version: string; kind: SimilarityKind; value: number; calibrated: boolean; evaluationManifestId: string | null };

export type ProductVisual = {
  businessId: string;
  productRef: string; // canonical or external endpoint id
  /** Agent 3 schema id (products.attribute_schema_id); the comparison boundary. */
  attributeSchemaId: string;
  protocolId: string;
  imageSha256: string[];
  embeddings: { space: EmbeddingSpace; vector: number[]; imageSha256: string }[];
  palette: { L: number; a: number; b: number } | null;
  attributes: { key: string; value: unknown; accepted: boolean }[];
};

export type SimilarityFinding = {
  kind: SimilarityKind;
  score: number | null;
  /** "provisional_ranking" until the threshold is calibrated by an evaluation manifest. */
  status: "established" | "above_calibrated_threshold" | "provisional_ranking";
  thresholdId: string | null;
  space: EmbeddingSpace | null;
  basis: string;
};

export type Comparison =
  | { ok: false; reason: "tenant_boundary" | "category_boundary" | "self" }
  | { ok: true; findings: SimilarityFinding[]; commercialIdentity: boolean; mergesProducts: false; proposesLink: false };

export function spaceKey(s: EmbeddingSpace) {
  return [s.attributeSchemaId, s.protocolId, s.modelId, s.modelVersion, s.preprocessing, s.dimension, s.level, s.region ?? "-"].join("|");
}

/** Shape and decoration similarity use the protocol's task views; regions decide decoration. */
function kindFor(space: EmbeddingSpace, protocol: VisualProtocol): SimilarityKind {
  if (space.level === "image") return "visually_similar";
  const region = protocol.regions.find(r => r.id === space.region);
  if (region?.kind === "decoration") return "shared_decoration";
  return "similar_shape";
}

/** CIE76 delta E. Photographic colour only; lighting is uncontrolled. */
export const deltaE = (x: { L: number; a: number; b: number }, y: { L: number; a: number; b: number }) => Math.hypot(x.L - y.L, x.a - y.a, x.b - y.b);

export function compareProducts(left: ProductVisual, right: ProductVisual, protocol: VisualProtocol, thresholds: Threshold[], links: EntityLink[] = []): Comparison {
  if (left.businessId !== right.businessId) return { ok: false, reason: "tenant_boundary" };
  if (left.productRef === right.productRef) return { ok: false, reason: "self" };
  if (left.attributeSchemaId !== right.attributeSchemaId || left.attributeSchemaId !== protocol.productAttributeSchemaId || left.protocolId !== right.protocolId) return { ok: false, reason: "category_boundary" };

  const findings: SimilarityFinding[] = [];
  const threshold = (kind: SimilarityKind) => thresholds.find(t => t.kind === kind) ?? null;
  const judged = (kind: SimilarityKind, score: number, space: EmbeddingSpace | null, basis: string) => {
    const t = threshold(kind);
    // Lower is closer for colour distance; higher is closer for cosine.
    const passes = t ? (kind === "similar_colour" ? score <= t.value : score >= t.value) : false;
    if (t && !passes) return;
    findings.push({ kind, score, status: t?.calibrated && passes ? "above_calibrated_threshold" : "provisional_ranking", thresholdId: t?.id ?? null, space, basis });
  };

  const identical = identitiesEqual(links, left.productRef, right.productRef);
  if (identical) findings.push({ kind: "identical_product", score: null, status: "established", thresholdId: null, space: null, basis: "verified canonical same_as link" });
  const shared = left.imageSha256.filter(h => right.imageSha256.includes(h));
  if (shared.length) findings.push({ kind: "same_image_bytes", score: null, status: "established", thresholdId: null, space: null, basis: `${shared.length} identical photograph(s); not evidence of the same product` });

  for (const a of left.embeddings) {
    if (a.space.attributeSchemaId !== left.attributeSchemaId || !protocol.embedding.levels.includes(a.space.level)) continue;
    const key = spaceKey(a.space);
    const candidates = right.embeddings.filter(b => spaceKey(b.space) === key && usableVector(b.vector, b.space.dimension));
    if (!usableVector(a.vector, a.space.dimension) || candidates.length === 0) continue;
    const best = Math.max(...candidates.map(b => cosineSimilarity(a.vector, b.vector)));
    const kind = kindFor(a.space, protocol);
    const prior = findings.find(f => f.kind === kind && f.space && spaceKey(f.space) === key);
    if (prior && (prior.score ?? -1) >= best) continue;
    if (prior) findings.splice(findings.indexOf(prior), 1);
    judged(kind, best, a.space, `max cosine over ${candidates.length} vector(s) in ${key}`);
  }
  if (left.palette && right.palette) judged("similar_colour", deltaE(left.palette, right.palette), null, "CIE76 delta E between photographic primary colours");
  for (const a of left.attributes) {
    const b = right.attributes.find(x => x.key === a.key);
    if (b && a.accepted && b.accepted && JSON.stringify(a.value) === JSON.stringify(b.value)) {
      findings.push({ kind: "similar_region_attribute", score: null, status: "established", thresholdId: null, space: null, basis: `${a.key} accepted by a person on both products` });
    }
  }
  return { ok: true, findings, commercialIdentity: identical, mergesProducts: false, proposesLink: false };
}

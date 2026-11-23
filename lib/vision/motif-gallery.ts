import { createHash } from "node:crypto";
import { DINO_MODEL, DINO_PREPROCESS, DINO_VERSION } from "@/lib/visual-decomposition/pretrained";
import type { RegionGeometry } from "@/lib/vision/region-geometry";

export const MOTIF_RECIPE = "bbox-crop-v1";
export const GALLERY_POLICY = "reviewed-usable-eligible-v1";
export const RETRIEVAL_LIMIT = 5;

export function motifGalleryEnabled() {
  return process.env.THREADFLO_MOTIF_GALLERY === "1";
}

export type MotifReference = {
  id: string;
  businessId: string;
  entityId: string;
  ownerId: string;
  targetType: "draft" | "product";
  assetId: string;
  originalSha256: string;
  generation: number;
  version: number;
  observationId: string;
  revision: number;
  geometry: RegionGeometry;
  coordinateSpace: "image-normalized-v1";
  cropSha256: string;
  vector: number[];
  modelId: string;
  modelVersion: string;
  preprocessing: string;
  recipe: typeof MOTIF_RECIPE;
  dimension: 384;
  source: "dinov2-worker";
  checkpointSha256: string | null;
  checkpointVerified: boolean;
  description: string | null;
  removed: boolean;
};

export type ReviewEvent = {
  id: string;
  businessId: string;
  actorId: string;
  referenceId: string;
  kind: "usability" | "inclusion" | "pair" | "group";
  decision: "usable" | "unusable" | "cannot_assess" | "include" | "reject_inclusion" | "same_shape" | "different_motif" | "insufficient_evidence" | "group_add" | "group_remove";
  otherReferenceId: string | null;
  groupId: string | null;
  at: string;
};

export type GallerySnapshot = {
  id: string;
  businessId: string;
  entityId: string;
  checksum: string;
  createdAt: string;
  policy: typeof GALLERY_POLICY;
  modelId: string;
  modelVersion: string;
  preprocessing: string;
  recipe: typeof MOTIF_RECIPE;
  dimension: 384;
  references: { id: string; revision: number; vectorSha256: string; cropSha256: string }[];
};

const KIND: Record<ReviewEvent["decision"], ReviewEvent["kind"]> = {
  usable: "usability", unusable: "usability", cannot_assess: "usability",
  include: "inclusion", reject_inclusion: "inclusion",
  same_shape: "pair", different_motif: "pair", insufficient_evidence: "pair",
  group_add: "group", group_remove: "group",
};

export function acceptWorkerEmbedding(vector: number[] | null | undefined) {
  if (!vector || vector.length !== 384 || vector.some(value => !Number.isFinite(value)) || Math.hypot(...vector) === 0) return null;
  return { modelId: DINO_MODEL, modelVersion: DINO_VERSION, preprocessing: DINO_PREPROCESS, recipe: MOTIF_RECIPE, dimension: 384 as const, checkpointVerified: false as const, vectorSha256: createHash("sha256").update(JSON.stringify(vector)).digest("hex") };
}

export function featureJobKey(observationId: string, revision: number) {
  return `motif-feature:${observationId}:${revision}:${DINO_MODEL}@${DINO_VERSION}:${DINO_PREPROCESS}:${MOTIF_RECIPE}`;
}

function latest(events: ReviewEvent[], referenceId: string, kind: ReviewEvent["kind"], actorId?: string) {
  return events.filter(event => event.referenceId === referenceId && event.kind === kind && event.businessId && (!actorId || event.actorId === actorId)).sort((a, b) => a.at < b.at ? 1 : -1)[0] || null;
}

export function referenceState(reference: MotifReference, events: ReviewEvent[]) {
  const usability = latest(events, reference.id, "usability");
  const inclusion = latest(events, reference.id, "inclusion");
  const group = events.filter(event => event.referenceId === reference.id && event.kind === "group").sort((a, b) => a.at < b.at ? 1 : -1)[0];
  const disagreed = (kind: ReviewEvent["kind"], current: ReviewEvent | null) => {
    const actors = [...new Set(events.filter(event => event.referenceId === reference.id && event.kind === kind).map(event => event.actorId))];
    return actors.length > 1 && actors.some(actor => latest(events, reference.id, kind, actor)?.decision !== current?.decision);
  };
  const disagreement = disagreed("inclusion", inclusion) || disagreed("usability", usability);
  const eligible = !reference.removed && !disagreement && usability?.decision === "usable" && inclusion?.decision === "include" && reference.source === "dinov2-worker" && reference.recipe === MOTIF_RECIPE && reference.modelId === DINO_MODEL && reference.modelVersion === DINO_VERSION && reference.preprocessing === DINO_PREPROCESS;
  return { usability: usability?.decision || "unreviewed", inclusion: inclusion?.decision || "unreviewed", groupId: group?.decision === "group_add" ? group.groupId : null, disagreement, eligible };
}

export function visibleReviews(events: ReviewEvent[], actorId: string) {
  const answered = new Set(events.filter(event => event.actorId === actorId).map(event => `${event.referenceId}:${event.kind}`));
  return events.filter(event => event.actorId === actorId || answered.has(`${event.referenceId}:${event.kind}`));
}

export function snapshotFrom(businessId: string, entityId: string, references: MotifReference[], events: ReviewEvent[], createdAt: string): GallerySnapshot {
  const included = references
    .filter(reference => reference.businessId === businessId && reference.entityId === entityId && reference.targetType !== "draft" && referenceState(reference, events).eligible)
    .map(reference => ({ id: reference.id, revision: reference.revision, vectorSha256: createHash("sha256").update(JSON.stringify(reference.vector)).digest("hex"), cropSha256: reference.cropSha256 }))
    .sort((a, b) => a.id < b.id ? -1 : 1);
  // cropSha256 identifies the source hash and geometry. It is not a digest of rendered crop pixels. Group labels are omitted: they are live review events, and a group edit does not change which crops are searched.
  const checksum = createHash("sha256").update([entityId, businessId, GALLERY_POLICY, DINO_MODEL, DINO_VERSION, DINO_PREPROCESS, MOTIF_RECIPE, "384", included.map(item => `${item.id}:${item.revision}:${item.vectorSha256}:${item.cropSha256}`).join(",")].join("|")).digest("hex");
  const snapshot: GallerySnapshot = { id: `gallery-${checksum.slice(0, 16)}`, businessId, entityId, checksum, createdAt, policy: GALLERY_POLICY, modelId: DINO_MODEL, modelVersion: DINO_VERSION, preprocessing: DINO_PREPROCESS, recipe: MOTIF_RECIPE, dimension: 384, references: included };
  return snapshot;
}

function cosine(left: number[], right: number[]) {
  if (left.length !== right.length) return null;
  let dot = 0;
  let leftNorm = 0;
  let rightNorm = 0;
  for (let index = 0; index < left.length; index++) {
    dot += left[index] * right[index];
    leftNorm += left[index] ** 2;
    rightNorm += right[index] ** 2;
  }
  if (!(leftNorm > 0) || !(rightNorm > 0)) return null;
  return dot / Math.sqrt(leftNorm * rightNorm);
}

export type RetrievalQuery = {
  businessId: string;
  entityId: string;
  ownerId: string;
  assetId: string;
  originalSha256: string;
  observationId: string;
  vector: number[] | null;
  modelId: string;
  modelVersion: string;
  preprocessing: string;
  recipe: string;
};

export function retrieveReferences(query: RetrievalQuery, snapshot: GallerySnapshot, references: MotifReference[], events: ReviewEvent[]) {
  const verified = acceptWorkerEmbedding(query.vector);
  if (!verified || query.modelId !== snapshot.modelId || query.modelVersion !== snapshot.modelVersion || query.preprocessing !== snapshot.preprocessing || query.recipe !== snapshot.recipe || snapshot.businessId !== query.businessId) {
    return { snapshotId: snapshot.id, checksum: snapshot.checksum, scoreInterpretation: "uncalibrated_ranking" as const, status: "not_run" as const, identityAccepted: false as const, candidates: [], reason: "The query feature is missing or incompatible with this gallery snapshot." };
  }
  const allowed = new Set(snapshot.references.map(item => item.id));
  const candidates = references
    .filter(reference => allowed.has(reference.id) && reference.businessId === query.businessId && reference.entityId === query.entityId)
    .filter(reference => reference.targetType !== "draft" || reference.ownerId === query.ownerId)
    .filter(reference => reference.assetId !== query.assetId && reference.originalSha256 !== query.originalSha256 && reference.observationId !== query.observationId)
    .filter(reference => reference.modelId === snapshot.modelId && reference.modelVersion === snapshot.modelVersion && reference.preprocessing === snapshot.preprocessing && reference.recipe === snapshot.recipe && reference.vector.length === 384)
    .map(reference => {
      const score = cosine(query.vector || [], reference.vector);
      const state = referenceState(reference, events);
      return score === null ? null : { referenceId: reference.id, groupId: state.groupId, cosine: score, usability: state.usability, inclusion: state.inclusion, description: reference.description, provisional: true as const, scoreInterpretation: "uncalibrated_ranking" as const };
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item))
    .sort((a, b) => b.cosine - a.cosine)
    .slice(0, RETRIEVAL_LIMIT);
  return {
    snapshotId: snapshot.id, checksum: snapshot.checksum, scoreInterpretation: "uncalibrated_ranking" as const, identityAccepted: false as const, candidates,
    status: candidates.length ? "candidates" as const : "no_reliable_match" as const,
    reason: candidates.length ? "Uncalibrated ranking. A similar crop is not an accepted motif identity." : "No compatible reviewed reference is available for this query.",
  };
}

export type EvalPair = {
  id: string;
  family: "development" | "holdout";
  condition: "colour" | "scale" | "spacing" | "arrangement" | "similar_colour" | "similar_style" | "similar_shape" | "novel" | "blur" | "lighting";
  queryAsset: string;
  queryGroup: string | null;
  expectedId: string | null;
  novel: boolean;
  cannotAssess: boolean;
  rankedIds: string[];
};

export function evaluatePairs(pairs: EvalPair[], realEligible: number) {
  const empirical = realEligible > 0 ? null : "NOT_EVALUATED — insufficient independently reviewed real-garment evidence";
  const answered = pairs.filter(pair => !pair.cannotAssess);
  const positives = answered.filter(pair => pair.expectedId && !pair.novel);
  const hit = (pair: EvalPair, k: number) => pair.expectedId ? pair.rankedIds.slice(0, k).includes(pair.expectedId) : false;
  const recall = (k: number) => ({ hit: positives.filter(pair => hit(pair, k)).length, total: positives.length });
  const reciprocal = positives.reduce((sum, pair) => { const index = pair.expectedId ? pair.rankedIds.indexOf(pair.expectedId) : -1; return sum + (index < 0 ? 0 : 1 / (index + 1)); }, 0);
  const novel = answered.filter(pair => pair.novel);
  const falsePositives = answered.filter(pair => !pair.expectedId && !pair.novel && pair.rankedIds.length > 0);
  return {
    empirical, engineeringOnly: true,
    recallAt1: recall(1), recallAt5: recall(5),
    meanReciprocalRank: { sum: reciprocal, total: positives.length },
    falsePositiveMatches: { count: falsePositives.length, total: answered.length },
    novelRejection: { rejected: novel.filter(pair => pair.rankedIds.length === 0).length, total: novel.length },
    coverage: { answered: answered.length, total: pairs.length },
    unassessable: pairs.filter(pair => pair.cannotAssess).length,
  };
}

export function reviewKind(decision: ReviewEvent["decision"]) {
  return KIND[decision];
}

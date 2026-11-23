import { createHash } from "node:crypto";

export const EVAL_SCHEMA = "threadflo.eval-dataset.v1";
export const EMPIRICAL_GAP = "NOT_EVALUATED — insufficient independently reviewed real-garment evidence";
/** shortcut: 30 answered holdout queries and 5 families open a research review only, raise both before any production proposal. */
export const RESEARCH_FLOOR = { holdoutAnswered: 30, holdoutFamilies: 5 };
export const BASELINE_PIN = {
  modelId: "threadflo.dinov2-vits14-384",
  modelVersion: "1.0.0",
  preprocessing: "imagenet-resize-224-bicubic@1.0.0",
  checkpointSha256: "b938bf1bc15cd2ec0feacfe3a1bb553fe8ea9ca46a7e1d8d00217f29aef60cd9",
  recipe: "bbox-crop-v1",
  dimension: 384,
};

export type EvidenceClass = "keyless" | "authorized";
export type SplitName = "development" | "validation" | "holdout" | "excluded";
export type RobustnessCondition = "colour" | "scale" | "spacing" | "arrangement" | "similar_colour" | "similar_style" | "similar_shape" | "novel" | "blur" | "lighting";

export type DatasetItem = {
  id: string;
  sourceAssetId: string;
  designFamilyId: string;
  referenceId: string | null;
  observationId: string;
  evidenceClass: EvidenceClass;
  authorized: boolean;
  humanReviewed: boolean;
  condition: RobustnessCondition;
  expectedId: string | null;
  novel: boolean;
  cannotAssess: boolean;
};

export type AssignedItem = DatasetItem & { split: SplitName };

/** Phase 4 owns the association table. This phase only reads a confirmed row a caller already loaded. */
export type ConfirmedMotifAssociation = {
  identityId: string;
  referenceId: string;
  referenceRevision: number;
  vectorSha256: string;
  state: "accepted" | "proposed" | "uncertain" | "rejected" | "removed";
  confirmedBy: string | null;
};

export type ModelCard = {
  id: string;
  role: "baseline" | "candidate";
  modelId: string;
  modelVersion: string;
  checkpointSha256: string | null;
  checkpointVerified: boolean;
  preprocessing: string;
  recipe: string;
  dimension: number;
  datasetChecksum: string;
  gallerySnapshotId: string;
  galleryChecksum: string;
  threshold: string | null;
};

export type EvalQuery = {
  id: string;
  split: SplitName;
  familyId: string;
  condition: RobustnessCondition;
  expectedId: string | null;
  novel: boolean;
  cannotAssess: boolean;
  rankedIds: string[];
  latencyMs: number;
};

export function evaluationEnabled() {
  return process.env.THREADFLO_VISION_EVALUATION === "1";
}

function eligible(item: DatasetItem) {
  return item.authorized && item.humanReviewed && item.evidenceClass !== "keyless" && Boolean(item.designFamilyId) && Boolean(item.sourceAssetId);
}

/** Same design family, and the same source photograph, stay in one split. */
export function assignSplits(items: DatasetItem[]): AssignedItem[] {
  const parent = items.map((_, index) => index);
  const find = (index: number): number => parent[index] === index ? index : (parent[index] = find(parent[index]));
  const union = (left: number, right: number) => { const a = find(left); const b = find(right); if (a !== b) parent[a] = b; };
  const byFamily = new Map<string, number>();
  const byAsset = new Map<string, number>();
  items.forEach((item, index) => {
    if (!eligible(item)) return;
    const family = byFamily.get(item.designFamilyId);
    if (family === undefined) byFamily.set(item.designFamilyId, index); else union(family, index);
    const asset = byAsset.get(item.sourceAssetId);
    if (asset === undefined) byAsset.set(item.sourceAssetId, index); else union(asset, index);
  });
  const members = new Map<number, number[]>();
  items.forEach((item, index) => {
    if (!eligible(item)) return;
    const root = find(index);
    members.set(root, [...(members.get(root) || []), index]);
  });
  const splitOf = new Map<number, SplitName>();
  for (const [root, indexes] of members) {
    const key = indexes.map(index => items[index].id).sort().join(",");
    const bucket = createHash("sha256").update(key).digest()[0] % 5;
    splitOf.set(root, bucket === 3 ? "validation" : bucket === 4 ? "holdout" : "development");
  }
  return items.map((item, index) => ({ ...item, split: eligible(item) ? splitOf.get(find(index)) || "excluded" : "excluded" }));
}

export function manifestCanonical(input: { evidenceClass: EvidenceClass; gallerySnapshotId: string; galleryChecksum: string; threshold: string | null; items: AssignedItem[] }) {
  const head = [EVAL_SCHEMA, input.evidenceClass, BASELINE_PIN.modelId, BASELINE_PIN.modelVersion, BASELINE_PIN.checkpointSha256, BASELINE_PIN.preprocessing, BASELINE_PIN.recipe, String(BASELINE_PIN.dimension), input.gallerySnapshotId, input.galleryChecksum, input.threshold || ""].join("|");
  const body = input.items.slice().sort((a, b) => a.id < b.id ? -1 : 1).map(item => [item.id, item.designFamilyId, item.sourceAssetId, item.split, item.expectedId || "", item.novel ? "1" : "0"].join(":")).join(",");
  return `${head}|${body}`;
}

export function datasetManifest(items: DatasetItem[], gallery: { snapshotId: string; checksum: string }, threshold: string | null = null) {
  if (items.some(item => item.evidenceClass === "keyless") && items.some(item => item.evidenceClass === "authorized")) throw new Error("mixed_evidence");
  const assigned = assignSplits(items);
  const evidenceClass: EvidenceClass = items.some(item => item.evidenceClass === "keyless") || items.length === 0 ? "keyless" : "authorized";
  const canonical = manifestCanonical({ evidenceClass, gallerySnapshotId: gallery.snapshotId, galleryChecksum: gallery.checksum, threshold, items: assigned });
  const checksum = createHash("sha256").update(canonical).digest("hex");
  return { schema: EVAL_SCHEMA, id: `eval-${checksum.slice(0, 16)}`, evidenceClass, checksum, canonical, gallerySnapshotId: gallery.snapshotId, galleryChecksum: gallery.checksum, threshold, model: BASELINE_PIN, items: assigned, sareeAccuracy: EMPIRICAL_GAP };
}

export function labelsFromAssociations(items: DatasetItem[], associations: ConfirmedMotifAssociation[]) {
  const accepted = associations.filter(link => link.state === "accepted" && link.confirmedBy);
  const conflicts = new Set<string>();
  const byReference = new Map<string, ConfirmedMotifAssociation>();
  for (const link of accepted) {
    const prior = byReference.get(link.referenceId);
    if (prior && prior.identityId !== link.identityId) conflicts.add(link.referenceId);
    else byReference.set(link.referenceId, link);
  }
  return items.map(item => {
    const link = item.referenceId && !conflicts.has(item.referenceId) ? byReference.get(item.referenceId) : undefined;
    return link ? { ...item, expectedId: link.identityId, labelSource: "confirmed-association" as const } : { ...item, labelSource: null };
  });
}

function percentile(values: number[], fraction: number) {
  if (!values.length) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1)];
}

function splitMetrics(queries: EvalQuery[]) {
  const answered = queries.filter(query => !query.cannotAssess);
  const positives = answered.filter(query => query.expectedId && !query.novel);
  const hit = (query: EvalQuery, k: number) => Boolean(query.expectedId && query.rankedIds.slice(0, k).includes(query.expectedId));
  const recall = (k: number) => ({ hit: positives.filter(query => hit(query, k)).length, total: positives.length });
  const novel = answered.filter(query => query.novel);
  const falseTop1 = answered.filter(query => query.rankedIds[0] && query.rankedIds[0] !== query.expectedId);
  const conditions = [...new Set(answered.map(query => query.condition))];
  return {
    recallAt1: recall(1), recallAt5: recall(5),
    falseMatches: { count: falseTop1.length, total: answered.length },
    novelAbstention: { abstained: novel.filter(query => query.rankedIds.length === 0).length, total: novel.length },
    coverage: { answered: answered.length, total: queries.length },
    families: new Set(answered.map(query => query.familyId)).size,
    robustness: Object.fromEntries(conditions.map(condition => {
      const group = positives.filter(query => query.condition === condition);
      return [condition, { hit: group.filter(query => hit(query, 1)).length, total: group.length }];
    })),
    latencyMs: { p50: percentile(answered.map(query => query.latencyMs), 0.5), p95: percentile(answered.map(query => query.latencyMs), 0.95) },
  };
}

export function evaluateRetrieval(queries: EvalQuery[], evidenceClass: EvidenceClass) {
  const holdout = splitMetrics(queries.filter(query => query.split === "holdout"));
  return {
    schema: EVAL_SCHEMA, evidenceClass, engineeringOnly: evidenceClass !== "authorized",
    sareeAccuracy: EMPIRICAL_GAP,
    headline: "holdout",
    holdout, development: splitMetrics(queries.filter(query => query.split === "development")), validation: splitMetrics(queries.filter(query => query.split === "validation")),
  };
}

export function compareModels(baseline: ModelCard, candidate: ModelCard) {
  const reasons: string[] = [];
  if (baseline.role !== "baseline" || candidate.role !== "candidate") reasons.push("role");
  if (baseline.datasetChecksum !== candidate.datasetChecksum) reasons.push("dataset");
  if (baseline.gallerySnapshotId !== candidate.gallerySnapshotId || baseline.galleryChecksum !== candidate.galleryChecksum) reasons.push("snapshot");
  if (baseline.preprocessing !== candidate.preprocessing || baseline.recipe !== candidate.recipe || baseline.dimension !== candidate.dimension) reasons.push("preprocessing");
  if (!candidate.checkpointVerified || !/^[a-f0-9]{64}$/.test(candidate.checkpointSha256 || "")) reasons.push("checkpoint");
  return { comparable: reasons.length === 0, reasons, thresholdChanged: baseline.threshold !== candidate.threshold, baseline, candidate };
}

export function promotionGate(input: { evidenceClass: EvidenceClass; holdoutAnswered: number; holdoutFamilies: number; comparison: ReturnType<typeof compareModels>; approval: { actorId: string; decision: "approve" } | null; rollbackModelCardId: string | null }) {
  const reasons: string[] = [];
  if (input.evidenceClass !== "authorized") reasons.push("insufficient_evidence");
  if (input.holdoutAnswered < RESEARCH_FLOOR.holdoutAnswered || input.holdoutFamilies < RESEARCH_FLOOR.holdoutFamilies) reasons.push("insufficient_evidence");
  if (input.approval?.decision !== "approve" || !input.approval.actorId) reasons.push("approval_missing");
  if (!input.comparison.comparable) reasons.push("incompatible");
  if (!input.rollbackModelCardId) reasons.push("rollback_missing");
  return { decision: reasons.length ? "refused" as const : "research_approved" as const, reasons, researchOnly: true, activatesProduction: false, attributesAccepted: false, motifIdentityAccepted: false, sareeAccuracy: EMPIRICAL_GAP };
}

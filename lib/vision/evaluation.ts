import { createHash } from "node:crypto";

export const EVAL_SCHEMA = "threadflo.eval-dataset.v1";
export const VERIFICATION_SCHEMA = "threadflo.evidence-verification.v1";
export const EMPIRICAL_GAP = "NOT_EVALUATED — insufficient independently reviewed real-garment evidence";
/** shortcut: research approval stays closed until Phase 5B verifies associations and a worker checkpoint, then raise the 30-item and 5-family floor before any production proposal. */
export const RESEARCH_FLOOR = { holdoutAnswered: 30, holdoutFamilies: 5 };
export const BASELINE_PIN = {
  modelId: "threadflo.dinov2-vits14-384",
  modelVersion: "1.0.0",
  preprocessing: "imagenet-resize-224-bicubic@1.0.0",
  checkpointSha256: "b938bf1bc15cd2ec0feacfe3a1bb553fe8ea9ca46a7e1d8d00217f29aef60cd9",
  recipe: "bbox-crop-v1",
  dimension: 384,
};

export type EvidenceClass = "fixture" | "declared";
export type SplitName = "development" | "validation" | "holdout" | "excluded";
export type RankedIdSpace = "gallery-reference" | "motif-identity";
export type RobustnessCondition = "colour" | "scale" | "spacing" | "arrangement" | "similar_colour" | "similar_style" | "similar_shape" | "novel" | "blur" | "lighting";

export type DatasetItem = {
  id: string;
  sourceAssetId: string;
  observationId: string;
  designFamilyId: string;
  referenceId: string | null;
  referenceRevision: number | null;
  vectorSha256: string | null;
  labelSource: "self-declared" | "confirmed-association" | null;
  labelRevision: number | null;
  evidenceClass: "keyless" | "declared";
  humanReviewed: boolean;
  condition: RobustnessCondition;
  expectedId: string | null;
  novel: boolean;
  cannotAssess: boolean;
};

export type AssignedItem = DatasetItem & { split: SplitName; sourceGroupId: string; provenance: EvidenceClass; authorizationProvenance: "self-declared" };
export type SplitRegistry = { version: 1; families: Record<string, Exclude<SplitName, "excluded">> };

/** Caller-supplied association. confirmedBy alone does not make it verified. */
export type ConfirmedMotifAssociation = {
  identityId: string;
  referenceId: string;
  referenceRevision: number;
  vectorSha256: string;
  state: "accepted" | "proposed" | "uncertain" | "rejected" | "removed";
  confirmedBy: string | null;
  identityConfirmed: boolean;
  associationActive: boolean;
  evidenceEligible: boolean;
};

export type Phase4AssociationSource = {
  identityId: string;
  identityStatus: string;
  referenceId: string;
  associationState: string;
  supersededAt: string | null;
  referenceRevision: number;
  vectorSha256: string;
  evidenceEligible: boolean;
  confirmedBy: string | null;
};

export type ModelCard = {
  id: string;
  role: "baseline" | "candidate";
  modelId: string;
  modelVersion: string;
  checkpointSha256: string | null;
  checkpointVerified: boolean;
  checkpointAttestation: "unverified" | "worker-execution";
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
  expectedIdSpace: RankedIdSpace;
  novel: boolean;
  cannotAssess: boolean;
  /** Gallery reference ids. Do not put motif identity UUIDs here. */
  rankedIds: string[];
  rankedIdSpace: RankedIdSpace;
  latencyMs: number;
  latencySource: "worker" | "fixture";
};

export function evaluationEnabled() {
  return process.env.THREADFLO_VISION_EVALUATION === "1";
}

function scored(item: DatasetItem) {
  return item.evidenceClass !== "keyless" && item.humanReviewed && Boolean(item.designFamilyId) && Boolean(item.sourceAssetId);
}

function bucket(anchor: string): Exclude<SplitName, "excluded"> {
  const value = createHash("sha256").update(anchor).digest()[0] % 5;
  return value === 3 ? "validation" : value === 4 ? "holdout" : "development";
}

/**
 * First publication hashes the smallest family id in a connected group, not the crop list.
 * A later call passes that registry. A published family keeps its split. A newly connected
 * family is excluded, so it cannot enter a published holdout.
 */
export function assignSplits(items: DatasetItem[], published?: SplitRegistry): AssignedItem[] {
  const parent = items.map((_, index) => index);
  const find = (index: number): number => parent[index] === index ? index : (parent[index] = find(parent[index]));
  const union = (left: number, right: number) => { const a = find(left); const b = find(right); if (a !== b) parent[a] = b; };
  const byFamily = new Map<string, number>();
  const byAsset = new Map<string, number>();
  items.forEach((item, index) => {
    if (!scored(item)) return;
    const family = byFamily.get(item.designFamilyId);
    if (family === undefined) byFamily.set(item.designFamilyId, index); else union(family, index);
    const asset = byAsset.get(item.sourceAssetId);
    if (asset === undefined) byAsset.set(item.sourceAssetId, index); else union(asset, index);
  });
  const members = new Map<number, number[]>();
  items.forEach((item, index) => {
    if (!scored(item)) return;
    const root = find(index);
    members.set(root, [...(members.get(root) || []), index]);
  });
  const splitOf = new Map<number, SplitName>();
  const groupOf = new Map<number, string>();
  for (const [root, indexes] of members) {
    const families = [...new Set(indexes.map(index => items[index].designFamilyId))].sort();
    const anchor = families[0];
    groupOf.set(root, anchor);
    const known = families.map(family => published?.families[family]).filter((split): split is Exclude<SplitName, "excluded"> => Boolean(split));
    const fresh = families.filter(family => !published?.families[family]);
    if (!published) splitOf.set(root, bucket(anchor));
    else if (new Set(known).size > 1) families.forEach(family => { const prior = published.families[family]; indexes.filter(index => items[index].designFamilyId === family).forEach(index => splitOf.set(index, prior === "holdout" ? "holdout" : "excluded")); });
    else if (known[0] === "holdout" && fresh.length) indexes.forEach(index => splitOf.set(index, published.families[items[index].designFamilyId] === "holdout" ? "holdout" : "excluded"));
    else if (known.length && fresh.length) indexes.forEach(index => splitOf.set(index, published.families[items[index].designFamilyId] || "excluded"));
    else if (known.length) splitOf.set(root, known[0]);
    else splitOf.set(root, bucket(anchor));
  }
  return items.map((item, index) => {
    const provenance: EvidenceClass = item.evidenceClass !== "keyless" && item.observationId && item.referenceId && item.referenceRevision && item.vectorSha256 ? "declared" : "fixture";
    return { ...item, split: scored(item) ? splitOf.get(index) || splitOf.get(find(index)) || "excluded" : "excluded", sourceGroupId: groupOf.get(find(index)) || "", provenance, authorizationProvenance: "self-declared" as const };
  });
}

export function splitRegistry(items: AssignedItem[]): SplitRegistry {
  const families: SplitRegistry["families"] = {};
  for (const item of items) if (item.split !== "excluded") families[item.designFamilyId] = item.split;
  return { version: 1, families };
}

export function manifestCanonical(input: { evidenceClass: EvidenceClass; gallerySnapshotId: string; galleryChecksum: string; threshold: string | null; items: AssignedItem[] }) {
  const head = [EVAL_SCHEMA, input.evidenceClass, BASELINE_PIN.modelId, BASELINE_PIN.modelVersion, BASELINE_PIN.checkpointSha256, BASELINE_PIN.preprocessing, BASELINE_PIN.recipe, String(BASELINE_PIN.dimension), input.gallerySnapshotId, input.galleryChecksum, input.threshold || ""].join("|");
  const body = input.items.slice().sort((a, b) => a.id < b.id ? -1 : 1).map(item => [item.id, item.provenance, item.authorizationProvenance, item.sourceAssetId, item.observationId, item.referenceId || "", item.referenceRevision ?? "", item.vectorSha256 || "", item.labelSource || "", item.labelRevision ?? "", item.designFamilyId, item.sourceGroupId, item.split, item.condition, item.cannotAssess ? "1" : "0", item.expectedId || "", item.novel ? "1" : "0"].join(":")).join(",");
  return `${head}|${body}`;
}

export function datasetManifest(businessId: string, items: DatasetItem[], gallery: { snapshotId: string; checksum: string }, published?: SplitRegistry, threshold: string | null = null) {
  if (items.some(item => item.evidenceClass === "keyless") && items.some(item => item.evidenceClass !== "keyless")) throw new Error("mixed_evidence");
  const assigned = assignSplits(items, published);
  const evidenceClass: EvidenceClass = assigned.every(item => item.provenance === "declared") && assigned.length ? "declared" : "fixture";
  const canonical = manifestCanonical({ evidenceClass, gallerySnapshotId: gallery.snapshotId, galleryChecksum: gallery.checksum, threshold, items: assigned });
  const checksum = createHash("sha256").update(canonical).digest("hex");
  return { schema: EVAL_SCHEMA, id: `eval-${businessId.replace(/-/g, "")}-${checksum.slice(0, 16)}`, businessId, evidenceClass, checksum, canonical, gallerySnapshotId: gallery.snapshotId, galleryChecksum: gallery.checksum, threshold, model: BASELINE_PIN, items: assigned, registry: splitRegistry(assigned), sareeAccuracy: EMPIRICAL_GAP };
}

export function adaptPhase4Association(source: Phase4AssociationSource): ConfirmedMotifAssociation | null {
  if (source.identityStatus !== "confirmed" || source.associationState !== "accepted" || source.supersededAt || !source.evidenceEligible || !source.confirmedBy || !source.referenceRevision || !source.vectorSha256) return null;
  return { identityId: source.identityId, referenceId: source.referenceId, referenceRevision: source.referenceRevision, vectorSha256: source.vectorSha256, state: "accepted", confirmedBy: source.confirmedBy, identityConfirmed: true, associationActive: true, evidenceEligible: true };
}

function usable(link: ConfirmedMotifAssociation, item: DatasetItem) {
  if (link.state !== "accepted" || !link.identityConfirmed || !link.associationActive || !link.evidenceEligible || !link.confirmedBy || !link.referenceRevision || !link.vectorSha256) return false;
  if (item.referenceRevision && item.referenceRevision !== link.referenceRevision) return false;
  if (item.vectorSha256 && item.vectorSha256 !== link.vectorSha256) return false;
  return true;
}

export function labelsFromAssociations(items: DatasetItem[], associations: ConfirmedMotifAssociation[]) {
  const conflicts = new Set<string>();
  const byReference = new Map<string, ConfirmedMotifAssociation>();
  for (const link of associations) {
    if (!usable(link, { referenceRevision: link.referenceRevision, vectorSha256: link.vectorSha256 } as DatasetItem)) continue;
    const prior = byReference.get(link.referenceId);
    if (prior && prior.identityId !== link.identityId) conflicts.add(link.referenceId);
    else byReference.set(link.referenceId, link);
  }
  return items.map(item => {
    const link = item.referenceId && !conflicts.has(item.referenceId) ? byReference.get(item.referenceId) : undefined;
    if (!link || !usable(link, item)) return { ...item, expectedId: null, labelSource: null };
    return { ...item, expectedId: link.identityId, labelSource: "confirmed-association" as const, labelRevision: link.referenceRevision };
  });
}

function percentile(values: number[], fraction: number) {
  if (!values.length) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1)];
}

function splitMetrics(queries: EvalQuery[]) {
  const assessable = queries.filter(query => !query.cannotAssess);
  const mapped = assessable.filter(query => query.rankedIdSpace === query.expectedIdSpace);
  const unmapped = assessable.length - mapped.length;
  const answeredByModel = mapped.filter(query => query.rankedIds.length > 0);
  const abstained = mapped.filter(query => query.rankedIds.length === 0);
  const positives = mapped.filter(query => query.expectedId && !query.novel);
  const hit = (query: EvalQuery, k: number) => Boolean(query.expectedId && query.rankedIds.slice(0, k).includes(query.expectedId));
  const recall = (k: number) => ({ hit: positives.filter(query => hit(query, k)).length, total: positives.length });
  const correct = answeredByModel.filter(query => !query.novel && query.rankedIds[0] === query.expectedId);
  const falseTop1 = answeredByModel.filter(query => query.novel || query.rankedIds[0] !== query.expectedId);
  const conditions = [...new Set(positives.map(query => query.condition))];
  const timing = (source: EvalQuery["latencySource"]) => percentile(mapped.filter(query => query.latencySource === source).map(query => query.latencyMs), 0.95);
  return {
    recallAt1: recall(1), recallAt5: recall(5),
    falseMatches: { count: falseTop1.length, total: mapped.length },
    novelAbstention: { abstained: mapped.filter(query => query.novel && query.rankedIds.length === 0).length, total: mapped.filter(query => query.novel).length },
    assessableCoverage: { assessable: assessable.length, total: queries.length },
    answerCoverage: { answered: answeredByModel.length, assessable: mapped.length },
    abstentionRate: { abstained: abstained.length, assessable: mapped.length },
    accuracyOnAnswered: { correct: correct.length, answered: answeredByModel.length },
    unmapped,
    families: new Set(mapped.map(query => query.familyId)).size,
    robustness: Object.fromEntries(conditions.map(condition => {
      const group = positives.filter(query => query.condition === condition);
      return [condition, { hit: group.filter(query => hit(query, 1)).length, total: group.length }];
    })),
    latencyMs: { workerP95: timing("worker"), fixtureP95: timing("fixture") },
  };
}

export function evaluateRetrieval(queries: EvalQuery[], evidenceClass: EvidenceClass | "keyless") {
  const resolved: EvidenceClass = evidenceClass === "declared" ? "declared" : "fixture";
  return {
    schema: EVAL_SCHEMA, evidenceClass: resolved, engineeringOnly: true as const,
    rankedIdSpace: "gallery-reference" as const,
    sareeAccuracy: EMPIRICAL_GAP,
    headline: "holdout" as const,
    holdout: splitMetrics(queries.filter(query => query.split === "holdout")),
    development: splitMetrics(queries.filter(query => query.split === "development")),
    validation: splitMetrics(queries.filter(query => query.split === "validation")),
  };
}

export function compareModels(baseline: ModelCard, candidate: ModelCard) {
  const reasons: string[] = [];
  if (baseline.role !== "baseline" || candidate.role !== "candidate") reasons.push("role");
  if (baseline.datasetChecksum !== candidate.datasetChecksum) reasons.push("dataset");
  if (baseline.gallerySnapshotId !== candidate.gallerySnapshotId || baseline.galleryChecksum !== candidate.galleryChecksum) reasons.push("snapshot");
  if (baseline.preprocessing !== candidate.preprocessing || baseline.recipe !== candidate.recipe || baseline.dimension !== candidate.dimension) reasons.push("preprocessing");
  if (candidate.checkpointAttestation !== "worker-execution" || !candidate.checkpointVerified || !/^[a-f0-9]{64}$/.test(candidate.checkpointSha256 || "")) reasons.push("checkpoint_unverified");
  return { comparable: reasons.length === 0, reasons, thresholdChanged: baseline.threshold !== candidate.threshold, baseline, candidate };
}

export function promotionGate(input: { evidenceClass: EvidenceClass; holdoutAnswered: number; holdoutFamilies: number; comparison: ReturnType<typeof compareModels>; approval: { actorId: string; decision: "approve"; independent: boolean } | null; rollbackCompatible: boolean }) {
  const reasons = ["verification_unavailable"];
  if (input.evidenceClass !== "declared") reasons.push("insufficient_evidence");
  if (input.holdoutAnswered < RESEARCH_FLOOR.holdoutAnswered || input.holdoutFamilies < RESEARCH_FLOOR.holdoutFamilies) reasons.push("insufficient_evidence");
  if (!input.approval || input.approval.decision !== "approve" || !input.approval.actorId || !input.approval.independent) reasons.push("approval_unverified");
  if (!input.comparison.comparable) reasons.push("incompatible");
  if (!input.rollbackCompatible) reasons.push("rollback_incompatible");
  return { decision: "refused" as const, reasons, researchOnly: true, activatesProduction: false, attributesAccepted: false, motifIdentityAccepted: false, sareeAccuracy: EMPIRICAL_GAP };
}

import type { DesignRelationship } from "./taxonomy";
import type { JevJudgment } from "./client";
import type { FingerprintEvidence } from "./baseline";
import type { FeatureNote } from "./collection";

export type HumanLabel = DesignRelationship | "cannot_assess";

export type ReviewCard = {
  pairId: string;
  leftPhotoId: string;
  rightPhotoId: string;
  human: StoredLabel | null;
};

export type StoredLabel = {
  relationship: HumanLabel;
  reviewer: string;
  reviewedAt: string;
  features: FeatureNote[];
  requestedChange: string | null;
};

export type HiddenPrediction = { relationship: DesignRelationship; jev: JevJudgment | null; fingerprint: FingerprintEvidence | null };

const labels = new Map<string, StoredLabel[]>();
const predictions = new Map<string, HiddenPrediction>();

export function resetReview() {
  labels.clear();
  predictions.clear();
}

export function storePrediction(pairId: string, prediction: HiddenPrediction) {
  predictions.set(pairId, prediction);
}

/** The card a reviewer sees before labeling. Predictions are absent. */
export function reviewerCard(card: ReviewCard) {
  const stored = labels.get(card.pairId) ?? [];
  return { pairId: card.pairId, leftPhotoId: card.leftPhotoId, rightPhotoId: card.rightPhotoId, human: stored.at(-1) ?? null };
}

export function submitLabel(pairId: string, relationship: HumanLabel, reviewer: string, extra?: { features?: FeatureNote[]; requestedChange?: string | null; reviewedAt?: string }) {
  if (!reviewer.trim()) throw new Error("A reviewer name is required.");
  const stored = labels.get(pairId) ?? [];
  stored.push({ relationship, reviewer, reviewedAt: extra?.reviewedAt ?? new Date(0).toISOString(), features: extra?.features ?? [], requestedChange: extra?.requestedChange ?? null });
  labels.set(pairId, stored);
  return reviewerCard({ pairId, leftPhotoId: "", rightPhotoId: "", human: null });
}

export function disagreements(pairId: string) {
  const stored = labels.get(pairId) ?? [];
  const distinct = new Set(stored.map((label) => label.relationship));
  return { reviewers: stored.length, unresolved: distinct.size > 1, labels: stored.map((label) => label.relationship) };
}

export function reveal(pairId: string) {
  const stored = labels.get(pairId) ?? [];
  if (!stored.length) throw new Error("Submit an independent label before viewing model predictions.");
  if (disagreements(pairId).unresolved) throw new Error("Resolve the reviewer disagreement before viewing model predictions.");
  return { human: stored.at(-1)!, prediction: predictions.get(pairId) ?? null };
}

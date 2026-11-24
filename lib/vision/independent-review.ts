import type { RegionGeometry } from "./region-geometry";

export const INDEPENDENT_REVIEW_SCHEMA = "threadflo.independent-review.v1";
export type BlindedReviewSession = {
  sessionId: string; referenceId: string; revision: number; assetId: string; geometry: RegionGeometry;
  startedAt: string; priorExposure: boolean;
};
export type IndependentReviewDecision = {
  id: string; reviewer_id: string; decision: "identity" | "novel" | "cannot_assess" | "uncertain";
  human_description: string; identity_id: string | null; identity_revision: number | null;
  source_pin: { referenceId: string; referenceRevision: number; vectorSha256: string };
  model_suggestions_visible: boolean; prior_label_visible: boolean;
  label_independence: "independent" | "model-influenced" | "unrecorded"; created_at: string;
};
export type IndependentReviewProvenance = {
  provenanceSchema: typeof INDEPENDENT_REVIEW_SCHEMA; labelIndependence: "independent" | "model-influenced" | "unrecorded";
  acceptedSuggestion: boolean; priorLabelVisible?: boolean; eligible: boolean;
  decision?: "identity" | "novel" | "cannot_assess" | "uncertain" | null; identityId?: string | null; identityRevision?: number | null;
  referenceId?: string; referenceRevision?: number; vectorSha256?: string;
  sourceAuthorizationEligible?: boolean; sourceAuthorizationEventId?: string | null; sourceAuthorizationReason?: string | null; sourceEvidenceKind?: "fixture" | "real-garment";
  decisionIds: string[]; decisions: IndependentReviewDecision[]; disagreement: boolean; adjudicationId?: string | null; reason?: string | null;
};

// This adapter receives only SQL-loaded evidence. Historical flags alone cannot establish independence.
export function independentlyReviewed(review: Partial<IndependentReviewProvenance> | null, reference: { id: string; revision: number; vectorSha256: string } | null, expectedId: string | null, novel = false) {
  return Boolean(reference && review?.provenanceSchema === INDEPENDENT_REVIEW_SCHEMA && review.eligible === true &&
    review.labelIndependence === "independent" && review.acceptedSuggestion === false && !review.priorLabelVisible &&
    review.referenceId === reference.id && review.referenceRevision === reference.revision && review.vectorSha256 === reference.vectorSha256 &&
    review.decisionIds?.length && (!review.disagreement || review.adjudicationId) &&
    (novel ? review.decision === "novel" && !review.identityId : review.decision === "identity" && review.identityId === expectedId));
}

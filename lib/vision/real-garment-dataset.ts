import type { DatasetItem, RobustnessCondition } from "./evaluation";
import type { IndependentReviewProvenance } from "./independent-review";

export const REAL_GARMENT_DATASET_PROTOCOL = "threadflo.real-garment-dataset.v1";
export type RealGarmentSource = {
  referenceId: string;
  sourcePin: { referenceId: string; referenceRevision: number; vectorSha256: string; assetId: string; photographSha256: string; observationId: string };
  authorization: { id: string; kind: "authorize" | "revoke"; evidence_kind: "fixture" | "real-garment"; garment_source_id: string; garment_source: string; authorization_reference: string; design_family_id: string; condition: RobustnessCondition } | null;
  review: IndependentReviewProvenance; eligible: boolean; reason: string | null;
};

// References, revisions and labels come from SQL-loaded evidence, never from the submitted manifest's labels.
// Frozen holdout entries survive unavailable evidence with their original pins; evaluation accounts for exclusions at run time.
export function realGarmentDatasetItems(sources: RealGarmentSource[], prior: DatasetItem[] = []) {
  const seen = new Set<string>();
  const items: DatasetItem[] = [];
  const exclusions: { id: string; reason: string }[] = [];
  for (const row of sources) {
    if (seen.has(row.referenceId)) throw new Error("dataset_duplicate_reference");
    seen.add(row.referenceId);
    const previous = prior.find(item => item.referenceId === row.referenceId);
    if (!row.eligible) exclusions.push({ id: previous?.id || row.referenceId, reason: row.reason || "evidence_ineligible" });
    if (previous) {
      // Republish keeps immutable evidence pins and labels. A later source change is an exclusion, never reassignment.
      items.push({ ...previous, cannotAssess: !row.eligible || row.review.decision === "cannot_assess" });
      continue;
    }
    const declaration = row.authorization;
    items.push({
      id: row.referenceId, sourceAssetId: row.sourcePin.assetId, observationId: row.sourcePin.observationId,
      designFamilyId: declaration?.design_family_id || "unassigned", referenceId: row.referenceId,
      referenceRevision: row.sourcePin.referenceRevision, vectorSha256: row.sourcePin.vectorSha256,
      labelSource: row.review.decision === "identity" ? "confirmed-association" : null,
      labelRevision: row.sourcePin.referenceRevision, evidenceClass: "declared", humanReviewed: row.eligible,
      condition: declaration?.condition || "blur", expectedId: row.review.decision === "identity" ? row.review.identityId || null : null,
      novel: row.review.decision === "novel", cannotAssess: !row.eligible || row.review.decision === "cannot_assess",
      photographSha256: row.sourcePin.photographSha256, garmentSourceId: declaration?.garment_source_id || "",
      sourceAuthorizationId: declaration?.id || "", sourceEvidenceKind: declaration?.evidence_kind || "fixture",
    });
  }
  for (const item of prior) if (!seen.has(item.referenceId || "")) throw new Error("dataset_roster_required");
  return { items, exclusions, evidence: sources.every(row => row.authorization?.evidence_kind === "real-garment") && sources.length ? "real-garment" as const : "fixture" as const };
}

import { createHash } from "node:crypto";
import type { DesignRelationship } from "./taxonomy";

export type PhotoPermission = "authorized_external" | "local_review_only" | "unknown";
export type FeatureAssessment = "match" | "different" | "not_visible" | "cannot_evaluate";

export type IntakePhoto = {
  id: string;
  sha256: string;
  source: string;
  owner: string;
  permission: PhotoPermission;
  designFamilyId: string | null;
  articleRef: string | null;
  angle: string | null;
  visibility: string | null;
  quality: "clear" | "blurred" | "folded" | "partial" | "poor_light" | "multi_garment";
  category: string;
  real: true;
};

export type FeatureNote = { feature: string; requested: string | null; observed: string | null; assessment: FeatureAssessment };

export type ComparisonReview = {
  pairId: string;
  leftId: string;
  rightId: string;
  label: DesignRelationship | "cannot_assess";
  reviewer: string;
  reviewedAt: string;
  detailsVisible: boolean;
  uncertainty: "low" | "high";
  requestedChange: string | null;
  features: FeatureNote[];
  partition: "development" | "holdout" | "unassigned";
  datasetVersion: string;
};

export type Eligibility = {
  realPhotographs: number;
  designFamilies: number;
  independentlyReviewedPairs: number;
  externalProcessingAuthorized: number;
  targetPhotographs: string;
  targetFamilies: string;
  shortage: boolean;
  providerEvaluation: "blocked";
};

/** Empty on purpose. Photographs are added only from an authorized local intake, never scraped. */
export const REAL_PHOTOS: IntakePhoto[] = [];
export const REAL_REVIEWS: ComparisonReview[] = [];

export function photoHash(bytes: Buffer) {
  return createHash("sha256").update(bytes).digest("hex");
}

export function acceptPhoto(photo: IntakePhoto) {
  if (photo.real !== true) throw new Error("Synthetic photographs cannot enter the real dataset.");
  if (!photo.sha256 || !photo.source || !photo.owner) throw new Error("A real photograph needs a hash, source, and owner.");
  if (photo.permission === "unknown") throw new Error("Permission status must be recorded before a photograph is eligible.");
  return photo;
}

export function eligibility(photos: IntakePhoto[] = REAL_PHOTOS, reviews: ComparisonReview[] = REAL_REVIEWS): Eligibility {
  const families = new Set(photos.map((photo) => photo.designFamilyId).filter((id): id is string => Boolean(id)));
  const reviewed = reviews.filter((review) => review.label !== "cannot_assess" && review.reviewer.trim());
  return {
    realPhotographs: photos.length,
    designFamilies: families.size,
    independentlyReviewedPairs: reviewed.length,
    externalProcessingAuthorized: photos.filter((photo) => photo.permission === "authorized_external").length,
    targetPhotographs: "30-50",
    targetFamilies: "10-20",
    shortage: photos.length < 30 || families.size < 10 || reviewed.length < 10,
    providerEvaluation: "blocked",
  };
}

/**
 * Vision specialist routing and launch-readiness policy.
 *
 * READ-ONLY PLANNING CONTRACT. This file never runs a model, modifies an accepted
 * garment attribute, changes the existing worker, or grants training consent.
 *
 * The existing reviewed dataset/trainingGate, model registry, holdout baseline,
 * promotionGate and chooseSuggestion remain the execution/approval authorities.
 */
export const VISION_SPECIALISTS = {
  "colour.primary": {
    strategy: "surface_measurement",
    scope: "component_or_visible_surface",
    labels: "single",
    requiresRegion: false,
    trainingPath: "not_required",
    note: "Observed photo colour only; lighting/camera prevent a physical colour guarantee.",
  },
  "category": {
    strategy: "frozen_dino_linear_head",
    scope: "component",
    labels: "single",
    requiresRegion: false,
    trainingPath: "existing_single_label_gate",
    note: "Use canonical reviewed product category labels and design-separated evaluation.",
  },
  "pattern.family": {
    strategy: "frozen_dino_linear_head",
    scope: "visible_surface",
    labels: "single",
    requiresRegion: false,
    trainingPath: "existing_single_label_gate",
    note: "Require visually grounded reviewed pattern labels; no fibre/material inference.",
  },
  "neckline.shape": {
    strategy: "localized_dino_linear_head",
    scope: "neckline_region",
    labels: "single",
    requiresRegion: true,
    trainingPath: "existing_single_label_gate",
    note: "A whole-garment embedding cannot stand in for a verified neckline crop.",
  },
  "motif.family": {
    strategy: "localized_multilabel_head",
    scope: "visible_motif_region",
    labels: "multi",
    requiresRegion: true,
    trainingPath: "needs_multilabel_dataset_and_evaluator",
    note: "Several motifs may coexist; do not flatten a motif list into one label.",
  },
  "motif.layout": {
    strategy: "localized_multilabel_head",
    scope: "visible_surface_region",
    labels: "multi",
    requiresRegion: true,
    trainingPath: "needs_multilabel_dataset_and_evaluator",
    note: "Layout is distinct from motif family; no fabricated region labels.",
  },
  "work.appearance": {
    strategy: "localized_multilabel_head",
    scope: "visible_work_region",
    labels: "multi",
    requiresRegion: true,
    trainingPath: "needs_multilabel_dataset_and_evaluator",
    note: "Visible embellishment appearance is not verified material or technique.",
  },
} as const;

export type VisionSpecialistId = keyof typeof VISION_SPECIALISTS;
export type SpecialistReadiness =
  | "measurement_baseline_only"
  | "blocked_unverified_dataset"
  | "blocked_localization"
  | "blocked_multilabel_training"
  | "offline_candidate_only";

export interface SpecialistReadinessEvidence {
  /** Taken from the audited and consent-filtered buildDataset/trainingGate pipeline. */
  canonicalGatePassed: boolean;
  /** True only for verified, versioned, appropriate region embeddings. */
  localizedEmbeddingAvailable: boolean;
  /** Reviewed dataset and rights/access checked for this particular version. */
  trainingRightsVerified: boolean;
}

export interface SpecialistReadinessResult {
  id: VisionSpecialistId;
  strategy: (typeof VISION_SPECIALISTS)[VisionSpecialistId]["strategy"];
  status: SpecialistReadiness;
  reason: string;
  productionEnabled: false;
}

/** Describes a safe next experiment, NEVER authorization to train or deploy. */
export function planVisionSpecialist(
  id: VisionSpecialistId,
  evidence: SpecialistReadinessEvidence = {
    canonicalGatePassed: false,
    localizedEmbeddingAvailable: false,
    trainingRightsVerified: false,
  },
): SpecialistReadinessResult {
  const spec = VISION_SPECIALISTS[id];
  if (!spec) throw new Error("Unknown Vision specialist");
  const base = { id, strategy: spec.strategy, productionEnabled: false as const };
  if (spec.trainingPath === "not_required") {
    return {
      ...base, status: "measurement_baseline_only",
      reason: "Use existing reviewed classical/surface photo-colour estimates; compare under varied lighting before any learned colour model.",
    };
  }
  if (!evidence.trainingRightsVerified || !evidence.canonicalGatePassed) {
    return {
      ...base, status: "blocked_unverified_dataset",
      reason: "Requires consented, visually grounded and design-disjoint reviewed examples passing the canonical training gate.",
    };
  }
  if (spec.requiresRegion && !evidence.localizedEmbeddingAvailable) {
    return {
      ...base, status: "blocked_localization",
      reason: "Requires verified region-linked labels and matching region embeddings; whole-photo embeddings are insufficient.",
    };
  }
  if (spec.trainingPath === "needs_multilabel_dataset_and_evaluator") {
    return {
      ...base, status: "blocked_multilabel_training",
      reason: "Current single-label trainer cannot safely train multi-label region targets; implement and evaluate a dedicated pipeline first.",
    };
  }
  return {
    ...base, status: "offline_candidate_only",
    reason: "An offline candidate can now be benchmarked against the frozen baseline and held-out shop data; promotion still requires existing registry approval.",
  };
}

export function visionSpecialistPlan(
  evidence: Partial<Record<VisionSpecialistId, SpecialistReadinessEvidence>> = {},
): SpecialistReadinessResult[] {
  return (Object.keys(VISION_SPECIALISTS) as VisionSpecialistId[]).map((id) =>
    planVisionSpecialist(id, evidence[id]),
  );
}

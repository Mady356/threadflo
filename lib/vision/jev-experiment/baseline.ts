import type { DesignRelationship } from "./taxonomy";

/** Compatible with fingerprint-search-v1 scores. Missing signals stay unknown. */
export type FingerprintEvidence = {
  whole: number | null;
  structure: number | null;
  palette: number | null;
  comparable: boolean;
};

export const BASELINE_VERSION = "fingerprint-map-v1";

export type BaselineRule = { wholeMin: number; paletteMin: number; structureMin: number };

export const DEFAULT_RULE: BaselineRule = { wholeMin: 0.8, paletteMin: 0.7, structureMin: 0.75 };

export function baselineRelationship(evidence: FingerprintEvidence, rule: BaselineRule = DEFAULT_RULE): DesignRelationship {
  if (!evidence.comparable || evidence.whole === null || evidence.structure === null || evidence.palette === null) return "insufficient_evidence";
  if (evidence.structure >= rule.structureMin && evidence.palette >= rule.paletteMin && evidence.whole >= rule.wholeMin) return "exact_visual_design";
  if (evidence.structure >= rule.structureMin && evidence.palette < rule.paletteMin) return "same_design_different_colourway";
  if (evidence.structure < 0.45 && evidence.whole < 0.55) return "different_design";
  return "insufficient_evidence";
}

/** Development-only grid. The chosen rule is then frozen for holdout. */
export function selectRule(dev: { evidence: FingerprintEvidence; truth: DesignRelationship }[]): BaselineRule {
  let best = DEFAULT_RULE;
  let bestF1 = -1;
  for (const wholeMin of [0.7, 0.8, 0.9]) {
    for (const paletteMin of [0.6, 0.7, 0.8]) {
      for (const structureMin of [0.7, 0.8, 0.9]) {
        const rule = { wholeMin, paletteMin, structureMin };
        const f1 = exactF1(dev.map((row) => ({ predicted: baselineRelationship(row.evidence, rule), truth: row.truth })));
        if (f1 > bestF1) { bestF1 = f1; best = rule; }
      }
    }
  }
  return best;
}

function exactF1(rows: { predicted: DesignRelationship; truth: DesignRelationship }[]) {
  const tp = rows.filter((row) => row.predicted === "exact_visual_design" && row.truth === "exact_visual_design").length;
  const fp = rows.filter((row) => row.predicted === "exact_visual_design" && row.truth !== "exact_visual_design").length;
  const fn = rows.filter((row) => row.predicted !== "exact_visual_design" && row.truth === "exact_visual_design").length;
  const precision = tp + fp ? tp / (tp + fp) : 0;
  const recall = tp + fn ? tp / (tp + fn) : 0;
  return precision + recall ? (2 * precision * recall) / (precision + recall) : 0;
}

export function retrievalScore(evidence: FingerprintEvidence) {
  if (!evidence.comparable || evidence.whole === null) return null;
  return evidence.whole;
}

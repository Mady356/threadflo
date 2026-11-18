import type { DesignRelationship } from "./taxonomy";

export type Ratio = { correct: number; denominator: number; rate: number | null };

export type ScoredPair = {
  predicted: DesignRelationship;
  truth: DesignRelationship;
  abstained?: boolean;
  nearMatch?: boolean;
  /** Set only when retrieval ran. Null means the pool has no relevant candidate. */
  relevantCandidateId?: string | null;
  retrievedIds?: string[];
  verifiedId?: string | null;
  category?: string;
  quality?: string;
  latencyMs?: number;
  costUsd?: number;
};

export type MetricReport = {
  eligiblePairs: number;
  abstentions: number;
  abstentionRate: Ratio;
  answeredPairs: number;
  coverage: Ratio;
  pairAccuracy: { overall: Ratio; answered: Ratio };
  exact: { precision: Ratio; recall: Ratio; answeredRecall: Ratio };
  falseExactMatches: Ratio;
  differentRejection: { overall: Ratio; answered: Ratio };
  colourway: { overall: Ratio; answered: Ratio };
  bespoke: { overall: Ratio; answered: Ratio };
  nearMatchRejection: { overall: Ratio; answered: Ratio };
  retrieval: { top1: Ratio; top5: Ratio };
  rerankGivenRetrieval: Ratio;
  endToEnd: Ratio;
  latency: { medianMs: number | null; p95Ms: number | null; calls: number };
  costUsd: number;
  byCategory: Record<string, { pairs: number; answered: number }>;
  byQuality: Record<string, { pairs: number; answered: number }>;
};

const ratio = (correct: number, denominator: number): Ratio => ({ correct, denominator, rate: denominator ? correct / denominator : null });
const answered = (row: ScoredPair) => !row.abstained && row.predicted !== "insufficient_evidence";

/** Abstention is never a correct class. Rejection means an explicit different-design answer. */
export function measure(rows: ScoredPair[]): MetricReport {
  const answeredRows = rows.filter(answered);
  const exactTruth = rows.filter((row) => row.truth === "exact_visual_design");
  const exactAnsweredTruth = exactTruth.filter(answered);
  const predictedExact = rows.filter((row) => row.predicted === "exact_visual_design");
  const tp = rows.filter((row) => row.predicted === "exact_visual_design" && row.truth === "exact_visual_design").length;
  const different = rows.filter((row) => row.truth === "different_design");
  const differentAnswered = different.filter(answered);
  const colour = rows.filter((row) => row.truth === "same_design_different_colourway");
  const bespoke = rows.filter((row) => row.truth === "bespoke_derivative");
  const near = rows.filter((row) => row.nearMatch);
  const withRelevant = rows.filter((row) => typeof row.relevantCandidateId === "string" && row.retrievedIds);
  const retrievedRelevant = withRelevant.filter((row) => row.retrievedIds!.includes(row.relevantCandidateId!));
  const endToEndRows = rows.filter((row) => row.retrievedIds);
  const latencies = rows.map((row) => row.latencyMs).filter((value): value is number => typeof value === "number").sort((a, b) => a - b);
  return {
    eligiblePairs: rows.length,
    abstentions: rows.filter((row) => row.abstained || row.predicted === "insufficient_evidence").length,
    abstentionRate: ratio(rows.filter((row) => row.abstained || row.predicted === "insufficient_evidence").length, rows.length),
    answeredPairs: answeredRows.length,
    coverage: ratio(answeredRows.length, rows.length),
    pairAccuracy: {
      overall: ratio(rows.filter((row) => answered(row) && row.predicted === row.truth).length, rows.length),
      answered: ratio(answeredRows.filter((row) => row.predicted === row.truth).length, answeredRows.length),
    },
    exact: {
      precision: ratio(tp, predictedExact.length),
      recall: ratio(tp, exactTruth.length),
      answeredRecall: ratio(exactAnsweredTruth.filter((row) => row.predicted === "exact_visual_design").length, exactAnsweredTruth.length),
    },
    falseExactMatches: ratio(rows.filter((row) => row.predicted === "exact_visual_design" && row.truth === "different_design").length, different.length),
    differentRejection: {
      overall: ratio(different.filter((row) => row.predicted === "different_design").length, different.length),
      answered: ratio(differentAnswered.filter((row) => row.predicted === "different_design").length, differentAnswered.length),
    },
    colourway: classRatio(colour),
    bespoke: classRatio(bespoke),
    nearMatchRejection: {
      overall: ratio(near.filter((row) => row.predicted === "different_design").length, near.length),
      answered: ratio(near.filter((row) => answered(row) && row.predicted === "different_design").length, near.filter(answered).length),
    },
    retrieval: {
      top1: ratio(withRelevant.filter((row) => row.retrievedIds![0] === row.relevantCandidateId).length, withRelevant.length),
      top5: ratio(retrievedRelevant.length, withRelevant.length),
    },
    rerankGivenRetrieval: ratio(retrievedRelevant.filter((row) => row.verifiedId === row.relevantCandidateId).length, retrievedRelevant.length),
    endToEnd: ratio(endToEndRows.filter(endToEndSuccess).length, endToEndRows.length),
    latency: { medianMs: quantile(latencies, 0.5), p95Ms: quantile(latencies, 0.95), calls: latencies.length },
    costUsd: rows.reduce((sum, row) => sum + (row.costUsd ?? 0), 0),
    byCategory: grouped(rows, "category"),
    byQuality: grouped(rows, "quality"),
  };
}

function classRatio(rows: ScoredPair[]) {
  return {
    overall: ratio(rows.filter((row) => answered(row) && row.predicted === row.truth).length, rows.length),
    answered: ratio(rows.filter((row) => answered(row) && row.predicted === row.truth).length, rows.filter(answered).length),
  };
}

function endToEndSuccess(row: ScoredPair) {
  if (typeof row.relevantCandidateId === "string") return row.verifiedId === row.relevantCandidateId && answered(row);
  return row.verifiedId == null && row.predicted === "different_design";
}

function quantile(values: number[], q: number) {
  if (!values.length) return null;
  return values[Math.min(values.length - 1, Math.max(0, Math.ceil(q * values.length) - 1))];
}

function grouped(rows: ScoredPair[], key: "category" | "quality") {
  const out: Record<string, { pairs: number; answered: number }> = {};
  for (const row of rows) {
    const name = row[key] ?? "unspecified";
    const bucket = out[name] ?? { pairs: 0, answered: 0 };
    bucket.pairs += 1;
    if (answered(row)) bucket.answered += 1;
    out[name] = bucket;
  }
  return out;
}

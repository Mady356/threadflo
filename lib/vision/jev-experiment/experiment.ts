import { baselineRelationship, selectRule, type FingerprintEvidence } from "./baseline";
import { eligibility } from "./collection";
import { splitPairs, type DatasetManifest, type PairRecord } from "./dataset";
import { hybridMatch, type Candidate } from "./hybrid";
import { measure, type ScoredPair } from "./metrics";
import type { DesignRelationship } from "./taxonomy";
import { OPERATIONAL_EFFECT } from "./taxonomy";

export type PairEvidence = {
  pair: PairRecord;
  evidence: FingerprintEvidence;
  jev: DesignRelationship | null;
  candidates?: Candidate[];
  candidateJudgments?: Record<string, { relationship: DesignRelationship }>;
  /** Null means retrieval ran and no candidate in the pool is relevant. */
  relevantCandidateId?: string | null;
  nearMatch?: boolean;
};

export function runExperiment(manifest: DatasetManifest, rows: PairEvidence[]) {
  const { development, holdout } = splitPairs(manifest);
  const devIds = new Set(development.map((pair) => pair.id));
  const holdIds = new Set(holdout.map((pair) => pair.id));
  const rule = selectRule(rows.filter((row) => devIds.has(row.pair.id) && row.pair.truth).map((row) => ({ evidence: row.evidence, truth: row.pair.truth! })));
  const score = (subset: Set<string>, method: "baseline" | "jev" | "hybrid") => measure(rows.filter((row) => subset.has(row.pair.id) && row.pair.truth).map((row) => toScored(row, method, rule)));
  return {
    operationalEffect: OPERATIONAL_EFFECT,
    datasetVersion: manifest.datasetVersion,
    preprocessingVersion: manifest.preprocessingVersion,
    developmentPairs: development.length,
    holdoutPairs: holdout.length,
    rule,
    holdout: { baseline: score(holdIds, "baseline"), jev: score(holdIds, "jev"), hybrid: score(holdIds, "hybrid") },
    providerEvaluation: "blocked" as const,
    realDataset: eligibility(),
  };
}

function toScored(row: PairEvidence, method: "baseline" | "jev" | "hybrid", rule: Parameters<typeof baselineRelationship>[1]): ScoredPair {
  const truth = row.pair.truth!;
  if (method === "baseline") {
    const predicted = baselineRelationship(row.evidence, rule);
    return { predicted, truth, abstained: predicted === "insufficient_evidence", nearMatch: row.nearMatch };
  }
  if (method === "jev") {
    const predicted = row.jev ?? "insufficient_evidence";
    return { predicted, truth, abstained: row.jev === null || predicted === "insufficient_evidence", nearMatch: row.nearMatch };
  }
  const hybrid = hybridMatch(row.candidates ?? [], row.candidateJudgments ?? {});
  return {
    predicted: hybrid.relationship,
    truth,
    abstained: hybrid.relationship === "insufficient_evidence",
    nearMatch: row.nearMatch,
    relevantCandidateId: row.relevantCandidateId,
    retrievedIds: hybrid.retrieved.map((item) => item.id),
    verifiedId: hybrid.verifiedId,
  };
}

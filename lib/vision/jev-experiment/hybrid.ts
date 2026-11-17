import { retrievalScore, type FingerprintEvidence } from "./baseline";
import type { JevJudgment } from "./client";
import type { DesignRelationship } from "./taxonomy";

export type Candidate = { id: string; designFamilyId: string; evidence: FingerprintEvidence };

export type HybridResult = {
  retrieved: { id: string; score: number }[];
  verifiedId: string | null;
  relationship: DesignRelationship;
  noReliableMatch: boolean;
};

/** Retrieval and verification stay separate. Rank 1 is not a match. */
export function hybridMatch(candidates: Candidate[], judgments: Record<string, Pick<JevJudgment, "relationship">>): HybridResult {
  const ranked = candidates
    .map((candidate) => ({ id: candidate.id, score: retrievalScore(candidate.evidence) }))
    .filter((row): row is { id: string; score: number } => row.score !== null)
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    .slice(0, 5);
  const verified = ranked.find((row) => {
    const judgment = judgments[row.id];
    return judgment && judgment.relationship !== "different_design" && judgment.relationship !== "insufficient_evidence";
  });
  if (!verified) {
    const judged = ranked.map((row) => judgments[row.id]?.relationship).filter((relationship): relationship is DesignRelationship => Boolean(relationship));
    const explicitRejection = judged.length > 0 && judged.every((relationship) => relationship === "different_design");
    return { retrieved: ranked, verifiedId: null, relationship: explicitRejection ? "different_design" : "insufficient_evidence", noReliableMatch: true };
  }
  return { retrieved: ranked, verifiedId: verified.id, relationship: judgments[verified.id].relationship, noReliableMatch: false };
}

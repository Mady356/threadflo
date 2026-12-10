import { createHash } from "node:crypto";
import type { ApprovedAssessment, Decision } from "./scoped-session";

export function assessmentRevision(decision: Decision) {
  const { id, sessionId, text, assessment, rationale, evidence, previous, author, approval } = decision;
  // The approval identifies the reviewed version. Superseding it changes status only.
  return createHash("sha256").update(JSON.stringify([
    id, sessionId, text, assessment, rationale, evidence, previous, author, approval,
  ])).digest("hex");
}

export function verifiedAssessment(decision: Decision, fixture: boolean): ApprovedAssessment | undefined {
  const { id, sessionId, assessment, authority, approval, rationale, evidence } = decision;
  if (assessment?.fixture !== fixture || approval?.authority !== "ledger" || authority?.mode !== "ledger" ||
      authority.revision !== assessmentRevision(decision)) return;
  return { id, sessionId, assessment, revision: authority.revision, rationale, evidence };
}

export function goalRevision(decision: Decision) {
  const { id, sessionId, text, goalChange, rationale, evidence, previous, author, approval } = decision;
  return createHash("sha256").update(JSON.stringify([
    id, sessionId, text, goalChange, rationale, evidence, previous, author, approval,
  ])).digest("hex");
}

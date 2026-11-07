import { createHash } from "node:crypto";
import { getNode } from "@/lib/living-map/graph";
import { isUuid, type OpsEventInput } from "@/lib/observability/model";

/**
 * Measurement contract, version 1.
 *
 * Each stage names the record that proves it. A stage with no record is
 * unknown, never inferred: an insight returned by the API was served, not
 * displayed; an approved proposal is accepted, and executed only when the
 * authoritative audit row exists.
 */
export const MEASUREMENT_CONTRACT_VERSION = 1;
export const ASSESSMENT_METHOD_VERSION = "living-map-assess-v1";

export const ENGAGEMENT_EVENTS = {
  displayed: "intelligence.insight_displayed",
  opened: "intelligence.insight_opened",
  decided: "intelligence.insight_decided",
} as const;

export type Decision = "accepted" | "modified" | "rejected" | "deferred";
/** Ordered from weakest to strongest. */
export const EVIDENCE_LEVELS = ["unavailable", "insufficient", "user_reported", "system_observed", "transaction_verified"] as const;
export type EvidenceLevel = (typeof EVIDENCE_LEVELS)[number];
export const OUTCOMES = ["not_evaluated", "pending", "condition_resolved", "condition_persisting", "executed", "not_executed", "execution_failed", "lapsed"] as const;
export type Outcome = (typeof OUTCOMES)[number];
/** v1 has no holdout or experiment, so it cannot establish that Threadflo caused an outcome. */
export type CausalStatus = "not_assessed" | "observed_change_only";
export type SubjectKind = "insight" | "proposal";
export type EngagementKind = "displayed" | "opened";
export const ENGAGEMENT_SURFACES = ["ask_landing", "insight_list", "conversation"] as const;
export type EngagementSurface = (typeof ENGAGEMENT_SURFACES)[number];

export type StageSource = { record: string; instrumentation: "live" | "pending" | "not_applicable"; note?: string };

/** Where each question in the brief is answered today. */
export const STAGES: Record<SubjectKind, Record<string, StageSource>> = {
  insight: {
    generated: { record: "intelligence_insights (first_detected_at, occurrence, rule_version)", instrumentation: "live" },
    served: { record: "none", instrumentation: "not_applicable", note: "An API response is not evidence that a person saw it. Not recorded on purpose." },
    displayed: { record: `ops_events ${ENGAGEMENT_EVENTS.displayed}`, instrumentation: "pending", note: "Client cards do not post insight-engagement yet." },
    opened: { record: `ops_events ${ENGAGEMENT_EVENTS.opened}`, instrumentation: "pending", note: "Client cards do not post insight-engagement yet." },
    decided: { record: `ops_events ${ENGAGEMENT_EVENTS.decided} (server, on dismiss or snooze)`, instrumentation: "live", note: "Insights have no accept or modify control. intelligence_insight_states keeps only the latest state per user." },
    executed: { record: "none", instrumentation: "not_applicable", note: "No action is launched from an insight card, so no operation can be linked to one." },
    outcome: { record: "intelligence_insights.status = resolved, then living_map_outcome_assessments", instrumentation: "live", note: "Resolution means the rule no longer matches. It does not show the insight caused it." },
  },
  proposal: {
    generated: { record: "intelligence_proposals (created_at, capability, rules)", instrumentation: "live" },
    displayed: { record: "none", instrumentation: "pending", note: "Proposals are returned in the Ask response. Display is not recorded." },
    decided: { record: "intelligence_proposals.status", instrumentation: "live", note: "Proposals are immutable, so modified is not observable." },
    executed: { record: "intelligence_audit (operation_id); production_job_events.id for production.due_date", instrumentation: "live" },
    outcome: { record: "living_map_outcome_assessments", instrumentation: "live", note: "Business effect after execution is not evaluated in v1." },
  },
};

type InsightRef = { id: string; businessId: string; occurrence: number; rule: string; ruleVersion: string };
type Actor = { businessId: string; userId: string };

function insightRefOk(insight: InsightRef, actor: Actor) {
  return isUuid(insight.id) && isUuid(actor.userId) && insight.businessId === actor.businessId
    && Number.isInteger(insight.occurrence) && insight.occurrence >= 1;
}

/** One displayed or opened event per person, insight and occurrence. */
export function buildEngagementEvent(actor: Actor, insight: InsightRef, kind: EngagementKind, surface: EngagementSurface): OpsEventInput | null {
  if (!insightRefOk(insight, actor) || !ENGAGEMENT_SURFACES.includes(surface)) return null;
  const name = ENGAGEMENT_EVENTS[kind];
  return {
    name,
    businessId: actor.businessId,
    actorUserId: actor.userId,
    status: "success",
    entityType: "insight",
    entityId: insight.id,
    metadata: { rule: insight.rule, ruleVersion: insight.ruleVersion, occurrence: insight.occurrence, surface },
    idempotencyKey: `${name}:${insight.id}:${insight.occurrence}:${actor.userId}`,
  };
}

/** Server-observed decision. Dismiss is a rejection and snooze a deferral. */
export function buildDecisionEvent(actor: Actor, insight: InsightRef, state: "dismissed" | "snoozed"): OpsEventInput | null {
  if (!insightRefOk(insight, actor)) return null;
  const decision: Decision = state === "dismissed" ? "rejected" : "deferred";
  return {
    name: ENGAGEMENT_EVENTS.decided,
    businessId: actor.businessId,
    actorUserId: actor.userId,
    status: "success",
    entityType: "insight",
    entityId: insight.id,
    metadata: { rule: insight.rule, ruleVersion: insight.ruleVersion, occurrence: insight.occurrence, decision },
    idempotencyKey: `${ENGAGEMENT_EVENTS.decided}:${insight.id}:${insight.occurrence}:${actor.userId}:${decision}`,
  };
}

const ENGAGEMENT_KEYS = new Set(["action", "id", "entity", "kind", "surface"]);

/** Strict body for action insight-engagement. Unknown keys are refused, not dropped. */
export function parseEngagementBody(body: unknown) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false as const, error: "Invalid engagement." };
  const input = body as Record<string, unknown>;
  if (Object.keys(input).some((key) => !ENGAGEMENT_KEYS.has(key))) return { ok: false as const, error: "Invalid engagement." };
  if (typeof input.id !== "string" || !isUuid(input.id)) return { ok: false as const, error: "Invalid engagement." };
  if (typeof input.entity !== "string" || !isUuid(input.entity)) return { ok: false as const, error: "Invalid engagement." };
  if (input.kind !== "displayed" && input.kind !== "opened") return { ok: false as const, error: "Invalid engagement." };
  if (typeof input.surface !== "string" || !ENGAGEMENT_SURFACES.includes(input.surface as EngagementSurface)) return { ok: false as const, error: "Invalid engagement." };
  return { ok: true as const, id: input.id, entity: input.entity, kind: input.kind as EngagementKind, surface: input.surface as EngagementSurface };
}

export type ProposalFacts = {
  id: string;
  businessId: string;
  capability: string;
  status: string;
  rules: string;
  operationId: string | null;
  createdAt: string;
};

/** What the authoritative records say about one proposal. Never upgraded beyond them. */
export function proposalStage(proposal: Pick<ProposalFacts, "status">, audit: { operationId: string } | null, domainEvent: boolean | null) {
  const decision: Decision | null =
    proposal.status === "discarded" || proposal.status === "declined" ? "rejected"
    : proposal.status === "awaiting" || proposal.status === "applied" || proposal.status === "failed" ? "accepted"
    : null;
  if (proposal.status === "applied") {
    // domainEvent is null when the capability has no second record to check (purchase.delivery commits in the same transaction).
    const verified = Boolean(audit) && domainEvent !== false;
    return { decision, outcome: (verified ? "executed" : "not_executed") as Outcome, executionEvidence: (verified ? "transaction_verified" : "insufficient") as EvidenceLevel };
  }
  if (proposal.status === "failed") return { decision, outcome: "execution_failed" as Outcome, executionEvidence: "system_observed" as EvidenceLevel };
  if (proposal.status === "stale" || proposal.status === "expired") return { decision, outcome: "lapsed" as Outcome, executionEvidence: "system_observed" as EvidenceLevel };
  if (decision === "rejected") return { decision, outcome: "not_executed" as Outcome, executionEvidence: "system_observed" as EvidenceLevel };
  return { decision, outcome: "pending" as Outcome, executionEvidence: "unavailable" as EvidenceLevel };
}

export type EvidenceRef = { table: string; id: string };

export type AssessmentInput = {
  businessId: string;
  nodeId: string;
  subjectKind: SubjectKind;
  subjectId: string;
  subjectOccurrence: number;
  subjectVersion: string;
  operationId: string | null;
  decision: Decision | null;
  executionEvidence: EvidenceLevel;
  outcome: Outcome;
  outcomeEvidence: EvidenceLevel;
  causalStatus: CausalStatus;
  evidence: EvidenceRef[];
  limitations: string[];
};

const VERSION = /^[a-z0-9][a-z0-9._-]{0,79}$/i;
const TABLES = new Set(["intelligence_insights", "intelligence_proposals", "intelligence_audit", "production_job_events", "ops_events"]);

/** Validated, hashed insert row. The hash makes a repeated identical assessment a no-op. */
export function buildAssessmentRow(input: AssessmentInput) {
  const fail = (error: string) => ({ ok: false as const, error });
  if (!isUuid(input.businessId) || !isUuid(input.subjectId)) return fail("Unknown subject.");
  if (!getNode(input.nodeId)) return fail("Unknown node.");
  if (input.subjectKind !== "insight" && input.subjectKind !== "proposal") return fail("Unknown subject.");
  if (!Number.isInteger(input.subjectOccurrence) || input.subjectOccurrence < 0) return fail("Invalid occurrence.");
  if (!VERSION.test(input.subjectVersion)) return fail("A version reference is required.");
  if (input.operationId !== null && !isUuid(input.operationId)) return fail("Invalid operation.");
  if (!EVIDENCE_LEVELS.includes(input.executionEvidence) || !EVIDENCE_LEVELS.includes(input.outcomeEvidence)) return fail("Invalid evidence level.");
  if (!OUTCOMES.includes(input.outcome)) return fail("Invalid outcome.");
  if (input.outcome === "executed" && (input.executionEvidence !== "transaction_verified" || !input.operationId)) return fail("Executed requires a verified operation.");
  if (input.causalStatus !== "not_assessed" && input.causalStatus !== "observed_change_only") return fail("Causal claims are not supported in this version.");
  if (input.evidence.length > 10 || input.evidence.some((ref) => !TABLES.has(ref.table) || !isUuid(ref.id))) return fail("Invalid evidence reference.");
  const limitations = input.limitations.map((text) => text.slice(0, 240)).slice(0, 8);
  const row = {
    contract_version: MEASUREMENT_CONTRACT_VERSION,
    method_version: ASSESSMENT_METHOD_VERSION,
    business_id: input.businessId,
    node_id: input.nodeId,
    subject_kind: input.subjectKind,
    subject_id: input.subjectId,
    subject_occurrence: input.subjectOccurrence,
    subject_version: input.subjectVersion,
    operation_id: input.operationId,
    decision: input.decision,
    execution_evidence: input.executionEvidence,
    outcome: input.outcome,
    outcome_evidence: input.outcomeEvidence,
    causal_status: input.causalStatus,
    evidence: input.evidence,
    limitations,
  };
  const assessment_hash = createHash("sha256").update(JSON.stringify(row)).digest("hex");
  return { ok: true as const, row: { ...row, assessment_hash } };
}

const NO_CAUSAL = "Threadflo has no holdout or comparison group, so this does not show that the recommendation caused the outcome.";

export function assessProposal(proposal: ProposalFacts, nodeId: string, audit: { operationId: string } | null, domainEvent: boolean | null): AssessmentInput {
  const stage = proposalStage(proposal, audit, domainEvent);
  const limitations = [NO_CAUSAL, "Business effect after the change is not evaluated in this version."];
  if (proposal.status === "applied" && stage.outcome !== "executed") limitations.push("Proposal is marked applied but the authoritative audit or domain event was not found.");
  const evidence: EvidenceRef[] = [{ table: "intelligence_proposals", id: proposal.id }];
  if (audit) evidence.push({ table: "intelligence_audit", id: audit.operationId });
  if (domainEvent && proposal.operationId) evidence.push({ table: "production_job_events", id: proposal.operationId });
  return {
    businessId: proposal.businessId,
    nodeId,
    subjectKind: "proposal",
    subjectId: proposal.id,
    subjectOccurrence: 0,
    subjectVersion: proposal.rules,
    operationId: stage.outcome === "executed" ? (audit?.operationId ?? null) : null,
    decision: stage.decision,
    executionEvidence: stage.executionEvidence,
    outcome: stage.outcome,
    outcomeEvidence: "unavailable",
    causalStatus: "not_assessed",
    evidence,
    limitations,
  };
}

export type InsightFacts = { id: string; businessId: string; rule: string; ruleVersion: string; occurrence: number; status: string };

export function assessInsight(insight: InsightFacts, nodeId: string, decision: Decision | null): AssessmentInput {
  const resolved = insight.status === "resolved";
  return {
    businessId: insight.businessId,
    nodeId,
    subjectKind: "insight",
    subjectId: insight.id,
    subjectOccurrence: insight.occurrence,
    subjectVersion: insight.ruleVersion,
    operationId: null,
    decision,
    executionEvidence: "unavailable",
    outcome: resolved ? "condition_resolved" : "condition_persisting",
    outcomeEvidence: "system_observed",
    causalStatus: resolved ? "observed_change_only" : "not_assessed",
    evidence: [{ table: "intelligence_insights", id: insight.id }],
    limitations: [
      NO_CAUSAL,
      "No action is linked to an insight, so execution is unavailable.",
      ...(decision ? [] : ["No recorded decision for this occurrence."]),
    ],
  };
}

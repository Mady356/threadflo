import type { ComponentNote } from "./component-workspace";

export type DecisionRef = { id: string; revision: string };
export type DecisionStatus = "draft" | "proposed" | "awaiting_approval" | "sync_pending" | "sync_failed" | "approved" | "superseded";
export type GoalAssessment = {
  item: string; goal: string; score: 1 | 2 | 3 | 4 | 5; milestone: string | null; fixture: boolean;
  goalRevision?: string;
};
export type ItemGoal = { text: string; revision: string | null };
export type GoalChange = { item: string; previousGoal: ItemGoal; fixture: boolean };
export type SessionOutput = {
  id: string; sessionId: string; component: string; title: string; summary: string;
  source: string | null; recordedAt: string; author: string; goal: ItemGoal | null; repository: string | null;
  target: { objective: string; completionCriteria: string[] };
};
export type Decision = {
  id: string; sessionId: string; version: number; status: DecisionStatus;
  text: string; rationale: string; criteria: string[]; components: string[];
  evidence: string[]; discussion: string[]; sources: { id: string; component: string; version: number }[]; previous: DecisionRef | null;
  author: string; created: string; updated: string;
  approval: { by: string; at: string; version: number; authority: "brain" | "fixture" | "ledger" } | null;
  authority: { mode: "brain" | "fixture" | "ledger"; reference: string | null; revision: string } | null;
  syncError: string | null;
  assessment?: GoalAssessment;
  goalChange?: GoalChange;
  writeAuthorization?: { founder: string; approvedVersion: number; at: string };
};
export type ApprovedAssessment = Pick<Decision, "id" | "sessionId" | "rationale" | "evidence"> &
  { assessment: GoalAssessment; revision: string };
export type DecisionSummary = Pick<Decision, "id" | "sessionId" | "status" | "text" | "components" | "authority">
  & Partial<Pick<Decision, "created" | "updated" | "assessment" | "goalChange">>;
export type DecisionHistory = { decisions: DecisionSummary[]; next: string | null };

export function summarizeDecision({ id, sessionId, status, text, components, authority, created, updated, assessment, goalChange }: Decision): DecisionSummary {
  return { id, sessionId, status, text, components, authority, created, updated, ...(assessment && { assessment }), ...(goalChange && { goalChange }) };
}

export function decisionRecordedTime(updated: unknown, created: unknown) {
  if (typeof updated === "string") {
    const millis = Date.parse(updated);
    if (Number.isFinite(millis)) return { at: updated, millis, label: "Last changed" } as const;
  }
  if (typeof created === "string") {
    const millis = Date.parse(created);
    if (Number.isFinite(millis)) return { at: created, millis, label: "Created" } as const;
  }
  return undefined;
}

export type ProvenDecision = Pick<Decision, "id" | "text" | "criteria" | "components" | "rationale" | "previous" | "authority"> & {
  assessment?: ApprovedAssessment;
  indexed?: { title: string; approval: string; documentRevision: string; predecessor?: string };
};
export type BrainReadStatus = {
  checkedAt: string | null; connection: "direct" | "connector_capture" | "unavailable"; sectionReady: boolean;
  refreshAvailable: boolean; unavailable: string[];
};
export type TransitionPreview = { handoff: string; finding: string; baseline: string; paths: string[]; checks: string[]; digest: string };

export type SessionContext = {
  schemaVersion: 1; repository: string | null; registry: number;
  components: string[]; decisions: ProvenDecision[]; knownDecisions?: DecisionRef[];
  itemGoals?: Record<string, ItemGoal>;
  completionCriteria?: string[];
  findings: { id: string; title: string; status: string }[];
  evidence: { id: string; revision: string; result: string; freshness: string }[];
  constraints: string[]; verification: string[];
};
export type ScopedSession = {
  id: string; version: number; creator: string; participants: string[]; assignee?: string; created: string; updated: string;
  title: string; objective: string; components: string[]; writable: string[];
  completionCriteria?: string[];
  status: "active" | "paused" | "archived"; decisions: DecisionRef[]; findings: string[];
  notes: { id: string; component: string }[]; linkedGoals: string[];
  outputs?: SessionOutput[];
  pinned: SessionContext; budget: { modelCalls: 0 };
};
export type SessionActivity = { at: string; actor: string; action: string; reference: string | null };
export type HandoffNote = { id: string; version: number; component: string; text: string };
export type SessionGoal = { id: string; title: string; status: string; candidate: string | null; integrated: string | null; verification: string | null; context: SessionContext | null; supportingNotes: HandoffNote[]; promotedFrom?: string; stage?: string;
  executionScope?: { pathCeiling: string[]; checks: string[]; planApproved: boolean };
};
export type SessionView = {
  eligibleAgents?: string[];
  session: ScopedSession; read: string[]; write: string[]; founder: boolean;
  components: { id: string; name: string; summary: string; goal?: string; goalRevision?: string;
    references?: { nextCheck: string; designs: { title: string; href: string }[]; pullRequests: { title: string; href: string }[] };
  }[];
  findings: { id: string; title: string }[];
  notes: ComponentNote[]; decisions: Decision[]; goals: SessionGoal[];
  activity: SessionActivity[];
  changed: { id: string; reason: string }[];
  available: ProvenDecision[];
  sync: "brain" | "fixture" | "unconfigured";
  brain: BrainReadStatus;
};
export const decisionLabels: Record<DecisionStatus, string> = {
  draft: "Draft", proposed: "Proposed", awaiting_approval: "Awaiting approval",
  sync_pending: "Approval recorded · awaiting Brain synchronization", sync_failed: "Synchronization failed",
  approved: "Approved and synchronized", superseded: "Superseded",
};

export function decisionStatusLabel(decision: Pick<Decision, "status" | "authority" | "assessment" | "goalChange">) {
  const fixture = decision.authority?.mode === "fixture" || decision.assessment?.fixture || decision.goalChange?.fixture;
  const label = decision.status === "approved"
    ? decision.assessment ? "Approved assessment" : decision.goalChange ? "Approved goal wording" : decisionLabels.approved
    : decisionLabels[decision.status];
  return (fixture ? "Test fixture · " : "") + label;
}

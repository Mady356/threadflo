import type { Caveat, RecordOutputProposal } from "../shared/ledger-records";

export type CheckRun = {
  name: string;
  status: "queued" | "in_progress" | "completed" | string;
  conclusion: string | null;
  /** Provider annotations, data only. Used solely to recognise "blocked before start". */
  annotations?: { level?: string | null; message?: string | null }[];
  /** Set by the snapshot builder when the provider said the job never started. */
  blockedBeforeStart?: boolean;
};

export type PullSnapshot = {
  number: number;
  /** Untrusted text: displayed as data, never interpreted. */
  title: string;
  body?: string | null;
  state: "open" | "closed";
  draft: boolean;
  merged: boolean;
  head: { ref: string; sha: string };
  base: { ref: string; sha: string };
  updatedAt: string;
  /** null = not fetched. [] = fetched, none exist. */
  checks: CheckRun[] | null;
  /** null = not fetched. */
  reviewCount: number | null;
  commits: { ahead: number | null; behind: number | null };
  /** Branches whose history contains this head SHA. null = not checked. */
  containedIn: string[] | null;
};

export type StackSnapshot = {
  schemaVersion: 1;
  capturedAt: string;
  repository?: string;
  defaultBranch: string;
  /** Current branch heads at capture time. */
  branches: { name: string; sha: string }[];
  pulls: PullSnapshot[];
  /** Gaps the snapshot builder hit (rate limit, truncation, a call that failed). */
  collectionNotes?: string[];
};

export type CheckState =
  | "passing"
  | "pending"
  | "failing"
  | "blocked_before_start"
  | "absent"
  | "unknown";

export type StackNode = {
  number: number;
  title: string;
  draft: boolean;
  headRef: string;
  baseRef: string;
  /** Base refs from this PR down to the stack root, e.g. ["feature/a", "main"]. */
  baseChain: string[];
  /** PR numbers this PR builds on, nearest first. */
  parents: number[];
  children: number[];
};

export type StackTree = { root: number; rootBase: string; nodes: StackNode[] };

export type FindingKind =
  | "stale_base"
  | "no_review"
  | "review_unknown"
  | "checks_failing"
  | "checks_blocked_before_start"
  | "checks_absent"
  | "checks_unknown"
  | "closed_contained_in_merge"
  | "closed_not_contained"
  | "closed_containment_unknown"
  | "stack_overlap"
  | "stack_ambiguous_parent"
  | "stack_cycle";

export type StackFinding = {
  caseKey: string;
  revision: string;
  kind: FindingKind;
  /** The pull request the finding is about. */
  subject: number;
  /** Subject plus related pull requests, sorted. */
  pulls: number[];
  status: "attention" | "unverified" | "informational";
  reasonCodes: string[];
  evidence: string[];
  detail: string;
  authorizedActions: [];
};

export type PullChange =
  | "new"
  | "closed"
  | "merged"
  | "reopened"
  | "retargeted"
  | "newly_failing"
  | "new_reviews"
  | "missing_from_current_snapshot";

export type VisitDiff = {
  from: string;
  to: string;
  changes: { number: number; change: PullChange; detail: string }[];
  caveats: Caveat[];
};

export type StackLibrarianReport = {
  agent: "stack-librarian";
  capturedAt: string;
  stacks: StackTree[];
  findings: StackFinding[];
  checkStates: Record<number, CheckState>;
  sinceLastVisit: VisitDiff | null;
  proposals: RecordOutputProposal[];
  caveats: Caveat[];
  authorizedActions: [];
  never: string[];
};

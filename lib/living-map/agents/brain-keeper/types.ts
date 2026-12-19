/** Brain Keeper input and output shapes. Read/propose only: no I/O, no Brain writes. */

export type CheckConclusion =
  "success" | "failure" | "neutral" | "cancelled" | "skipped" | "pending";

export type PullRequestRecord = {
  number: number;
  url: string;
  title: string;
  body: string;
  state: "open" | "merged" | "closed";
  mergedAt: string | null;
  mergeCommitSha: string | null;
  /** null = not captured (abstain). [] = verified empty. */
  changedPaths: string[] | null;
  /** CI or test evidence captured with the snapshot. null = not captured. */
  checks: { name: string; conclusion: CheckConclusion; url: string }[] | null;
};

export type PrSnapshot = {
  capturedAt: string;
  repository: string;
  pullRequests: PullRequestRecord[];
};

export type DecisionRecord = {
  id: string;
  title: string;
  status: "accepted" | "superseded" | "proposed";
  /** Living Map node ids the decision governs (module:, workflow:, step:, entity:). */
  areas: string[];
  /** Brain document revision the entry was read from, when known. */
  revision: string | null;
};

export type DecisionIndex = {
  observedAt: string;
  source: "fixture" | "connector_capture" | "direct";
  records: DecisionRecord[];
  /** Ids known to exist but not readable in this capture (mirrors BrainIndex.unavailable). */
  unavailable: string[];
};

export type MappingCitation = {
  path: string;
  node: string;
  nodeKind: string;
  field: "code" | "migrations";
  evidencePath: string;
  /** node → ... → module, following belongs_to edges in lib/living-map/graph.ts */
  chain: string[];
  source: "lib/living-map/graph.ts";
};

export type CaseKind = "uncited_workflow_change" | "unknown_decision_id";

export type ReasonCode =
  | "no_decision_cited"
  | "cited_decisions_do_not_govern_area"
  | "governing_decision_not_accepted"
  | "schema_change_unmapped"
  | "decision_id_not_in_index"
  | "index_stale";

export type Case = {
  fingerprint: string;
  revision: string;
  kind: CaseKind;
  status: "open" | "needs_confirmation";
  pr: { number: number; url: string; state: PullRequestRecord["state"] };
  area: string | null;
  decisionId: string | null;
  reasonCodes: ReasonCode[];
  evidence: {
    mapping: MappingCitation[];
    citedDecisionIds: string[];
    changedPaths: string[];
    /** Accepted decisions in the index that govern this area: what the PR could have cited. */
    indexGoverning: string[];
  };
  authorizedActions: [];
};

export type DraftStatus =
  "draft" | "draft_needs_evidence" | "draft_needs_governance";

/**
 * ASSUMPTION: the repo does not define the native Brain update format that
 * DEC-010 / UPD-01 require (that text lives in Brain 08, unreachable here). The
 * only machine format in the repo, THREADFLO_DECISION_V1 in brain-document.ts,
 * is for founder-approved Control Room decisions, so it is not used for drafts.
 * This minimal record follows what AGENTS.md says UPD-01 needs: affected native
 * records, a PR or test-evidence link, preserved prior decisions, and a
 * verification step after saving.
 */
export type BrainUpdateDraft = {
  kind: "brain_keeper.update_draft";
  format: "brain-keeper-draft-v1";
  formatSource: "assumption";
  rulesFollowed: ["DEC-010", "UPD-01"];
  fingerprint: string;
  revision: string;
  status: DraftStatus;
  pr: {
    number: number;
    url: string;
    quotedTitle: string;
    mergeCommitSha: string | null;
    mergedAt: string | null;
  };
  affectedRecords: string[];
  areas: string[];
  testEvidence: {
    checks: { name: string; conclusion: CheckConclusion; url: string }[];
    changedTestPaths: string[];
    captured: boolean;
  };
  proposedNote: string;
  links: string[];
  preservesPriorDecisions: true;
  supersedes: [];
  requiresVerificationAfterSave: true;
  dryRun: true;
  authorizedActions: [];
};

export type CaveatCode =
  | "index_missing"
  | "index_stale"
  | "index_conflict"
  | "decision_unreadable"
  | "changed_paths_missing"
  | "checks_missing"
  | "unmapped_paths"
  | "non_business_paths"
  | "closed_unmerged_skipped"
  | "no_affected_brain_records";

export type Caveat = { code: CaveatCode; pr: number | null; detail: string[] };

export type BrainKeeperReport = {
  agent: "brain-keeper";
  version: 1;
  status: "ok" | "partial" | "abstained";
  inputDigest: string;
  mapping: {
    source: "lib/living-map/graph.ts";
    graphVersion: number;
    rule: string;
  };
  cases: Case[];
  drafts: BrainUpdateDraft[];
  caveats: Caveat[];
  brainChecked: false;
  authorizedActions: [];
};

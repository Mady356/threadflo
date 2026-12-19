import type { Caveat, RecordOutputProposal } from "../shared/ledger-records";

export type EnvironmentKind = "production" | "staging" | "preview";

/** GitHub compare semantics: `head` relative to `base`. */
export type Comparison = {
  base: string;
  head: string;
  status: "ahead" | "behind" | "identical" | "diverged";
  aheadBy: number;
  behindBy: number;
};

export type AppliedMigrations = {
  /** Versions recorded as applied (Supabase migration history), e.g. "001" or "20261213100000". */
  versions: string[];
  observedAt: string;
  /** Where the observation came from, e.g. "operator:schema_migrations". Data only. */
  source: string;
  /**
   * Names recorded in the history, in the same order as `versions`.
   * A history row recorded under another version (for example a timestamp for an
   * old numbered file, or "090_sales_return_owner_disposition") matches a repo
   * migration by name.
   */
  names?: string[];
  /**
   * Migrations applied before history was kept. Versions up to and including
   * `throughVersion` count as applied only when this cites schema evidence; the
   * report keeps a caveat saying they were taken from the baseline.
   */
  baseline?: {
    throughVersion: string;
    evidence: string;
    verifiedAt: string;
  } | null;
};

export type ReleaseEnvironment = {
  name: string;
  kind: EnvironmentKind;
  /** null = not observed. Never read as "nothing applied". */
  appliedMigrations: AppliedMigrations | null;
};

export type Deployment = {
  id: string;
  project: string;
  environment: string;
  /** null when the provider returned no Git metadata (for example a CLI upload). */
  sha: string | null;
  state: string;
  createdAt: string;
  branch?: string | null;
  /** True when the snapshot observed this deployment serving the environment's alias. */
  current?: boolean;
  url?: string | null;
};

export type GateEvidence = {
  kind: string;
  reference: string;
  observedAt?: string | null;
};

export type ReleaseGate = {
  id: string;
  kind: string;
  title: string;
  status: "open" | "satisfied" | "waived";
  evidence?: GateEvidence[];
};

export type ReleaseSnapshot = {
  schemaVersion: 1;
  capturedAt: string;
  /** "owner/name"; used only to build https compare links. */
  repository?: string;
  main: { sha: string | null };
  branches?: { name: string; sha: string | null }[];
  comparisons?: Comparison[];
  /** Migration file names under supabase/migrations at a commit. */
  migrations?: { sha: string; files: string[] }[];
  environments: ReleaseEnvironment[];
  deployments: Deployment[];
  gates?: ReleaseGate[];
};

export type Tri<T extends string> = T | "unverified";

export type EnvironmentLedgerEntry = {
  caseKey: string;
  revision: string;
  environment: string;
  kind: EnvironmentKind | "unknown";
  project: string;
  branch: string | null;
  deployment: {
    id: string;
    sha: string | null;
    state: string;
    createdAt: string;
    selection: "marked_current" | "latest_ready";
  } | null;
  deployedSha: string | null;
  main: {
    sha: string | null;
    relation:
      "identical" | "main_ahead" | "deployed_ahead" | "diverged" | "unknown";
    commitsAhead: number | null;
    commitsBehind: number | null;
  };
  schema: {
    status: "verified" | "stale" | "unverified";
    observedAt: string | null;
    appliedCount: number | null;
  };
  /** Migrations in main's repo but not applied here. null = unverified, never zero. */
  pendingFromMain: {
    status: Tri<"known">;
    versions: string[] | null;
    count: number | null;
  };
  /** Deployed code that needs migrations this environment lacks. */
  codeAheadOfSchema: {
    status: Tri<"hazard" | "clear">;
    missing: string[] | null;
  };
  /** Whether promoting main here would put code ahead of schema. */
  promotionOfMain: {
    status: Tri<"needs_migrations_first" | "clear">;
    missing: string[] | null;
  };
  /** Applied versions with no file in main: history drift to explain. */
  appliedNotInRepo: string[] | null;
  status: "hazard" | "attention" | "unverified" | "clear";
  reasonCodes: string[];
  evidence: string[];
  caveats: Caveat[];
  authorizedActions: [];
};

export type GateChecklistItem = {
  gateId: string;
  kind: string;
  title: string;
  derived: boolean;
  recordedStatus: ReleaseGate["status"] | "not_recorded";
  status:
    | "evidence_missing"
    | "evidence_present_awaiting_founder"
    | "recorded_satisfied"
    | "waived_by_record"
    | "conflict_recorded_without_evidence"
    | "unknown_gate_kind";
  requiredEvidence: {
    kind: string;
    description: string;
    maxAgeHours: number | null;
    present: boolean;
    reference: string | null;
  }[];
  caveats: Caveat[];
};

export type ReleaseStewardReport = {
  agent: "release-steward";
  capturedAt: string;
  ledger: EnvironmentLedgerEntry[];
  checklist: GateChecklistItem[];
  proposals: RecordOutputProposal[];
  caveats: Caveat[];
  authorizedActions: [];
  never: string[];
};

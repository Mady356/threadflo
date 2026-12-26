/**
 * Pilot Pulse snapshot contract.
 *
 * A snapshot holds ONLY aggregates: counts, durations and rates per organisation
 * per day or week, plus reason codes. It holds no customer, supplier or staff
 * names, no phone numbers, no message or invoice text and no item names.
 *
 * Every row has the same four parts so that one check can prove that:
 *   org   an organisation id (UUID) or null when a record belongs to no organisation
 *   day   an India-time date (YYYY-MM-DD) or null. A week is given by its Monday.
 *   dims  short lower-case codes only (status, reason code, provider, step)
 *   n     numbers only
 *
 * `validateSnapshot` in snapshot.ts refuses anything else. An organisation's
 * label is the one piece of free text. The caller supplies it; it is never read
 * from the database and is treated as data, never as an instruction.
 */

export const SNAPSHOT_SCHEMA_VERSION = 1;
export const PULSE_TIMEZONE = "Asia/Kolkata";

/** Every signal the snapshot can carry. One read-only SQL statement fills each. */
export const SIGNAL_NAMES = [
  "organisations",
  "sign_ins",
  "people_active",
  "ops_events",
  "search_results",
  "ops_errors",
  "support_reports",
  "saved_drafts",
  "open_drafts",
  "invoice_review_drafts",
  "purchase_discards",
  "purchase_receipts",
  "invoice_uploads",
  "invoice_extractions",
  "capture_runs",
  "sales_visits",
  "sales_receipts",
  "sales_orders",
  "sales_returns",
  "job_work",
  "stock_movements",
  "sync_jobs",
  "sync_outboxes",
  "accounting_events",
  "print_jobs",
  "connections",
  "master_imports",
  "master_import_rows",
  "staff_invitations",
  "milestones",
  "health_purchase_stock",
  "health_sales_money",
  "health_negative_stock",
  "health_duplicate_purchases",
  "health_unattributed",
  "stuck_work",
] as const;

export type SignalName = (typeof SIGNAL_NAMES)[number];

/**
 * real: a shop using the app for its own work. Only this counts as adoption.
 * demo: the seeded demo business. test: the founders' own test organisation.
 * unknown: nobody has said. It never counts as adoption.
 */
export type OrganisationKind = "real" | "demo" | "test" | "unknown";

export type PulseOrganisation = {
  id: string;
  /** Supplied by the caller. Never read from the database. */
  label: string;
  kind: OrganisationKind;
};

export type PulseRow = {
  org: string | null;
  day: string | null;
  dims: Record<string, string>;
  n: Record<string, number | null>;
};

/**
 * ok: the statement ran. Zero rows then means zero.
 * missing: the statement was not run or failed. Its numbers are unknown, not zero.
 * truncated: the row limit was reached, so totals are a lower bound.
 */
export type SignalStatus = "ok" | "missing" | "truncated";

export type PulseSignal = { status: SignalStatus; rows: PulseRow[] };

export type PulseWindow = { from: string; to: string; timezone: string };

export type PulseSnapshot = {
  schemaVersion: typeof SNAPSHOT_SCHEMA_VERSION;
  /** True for every fixture in this repository. */
  synthetic: boolean;
  /** A plain note about where the numbers came from. Shown in the digest. */
  note?: string;
  generatedAt: string;
  window: PulseWindow;
  organisations: PulseOrganisation[];
  signals: Partial<Record<SignalName, PulseSignal>>;
};

export type Caveat = { code: string; detail: string };

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

export type Severity = "urgent" | "watch" | "info" | "expected";
export type FindingGroup = "friction" | "data_health" | "adoption";
/** new: not in the previous snapshot. still_present: in both. first_snapshot: nothing to compare with. */
export type FindingStatus = "new" | "still_present" | "first_snapshot";

export type MilestoneKey =
  | "first_invoice_read"
  | "first_purchase_posted"
  | "first_sale"
  | "first_job_issued"
  | "first_books_sync"
  | "first_label_printed";

export type MilestoneState = {
  key: MilestoneKey;
  label: string;
  /** null when the signal is missing: unknown, not "not reached". */
  reached: boolean | null;
  day: string | null;
  inWindow: boolean;
};

export type AreaUse = {
  /** A Living Map item id, as HQ's map uses it. */
  area: string;
  name: string;
  /** null when no signal for this area was in the snapshot. */
  used: boolean | null;
  activity: number | null;
};

export type OrganisationPulse = {
  org: string;
  label: string;
  kind: OrganisationKind;
  countsAsAdoption: boolean;
  activeDays: number | null;
  peopleActive: number | null;
  members: number | null;
  membersSignedIn: number | null;
  lastActiveDay: string | null;
  /** Counted from the end of the window. null when there was no activity in it, or it is unknown. */
  daysSinceLastActivity: number | null;
  areas: AreaUse[];
  milestones: MilestoneState[];
  /** Plain counts for the digest. A missing signal gives null, never zero. */
  numbers: Record<string, number | null>;
  caveats: Caveat[];
};

export type RateState =
  | { state: "ok"; rate: number }
  | { state: "too_little_use"; rate: null }
  | { state: "unknown"; rate: null };

export type FunnelStep = {
  key: string;
  label: string;
  count: number | null;
  /** Share of the previous step that did not reach this one. */
  dropFromPrevious: RateState | null;
};

export type Funnel = {
  key: "invoice_to_purchase" | "sale" | "job_work" | "onboarding";
  label: string;
  org: string;
  orgLabel: string;
  kind: OrganisationKind;
  area: string;
  steps: FunnelStep[];
  /** Counted beside the funnel, not a step in it (for example drafts discarded). */
  side: { key: string; label: string; count: number | null }[];
  sentence: string;
  caveats: Caveat[];
};

export type Finding = {
  id: string;
  group: FindingGroup;
  kind: string;
  org: string | null;
  orgLabel: string;
  orgKind: OrganisationKind | "none";
  /** A Living Map item id, so HQ can show the finding on the right item. */
  area: string;
  areaName: string;
  severity: Severity;
  /** One plain sentence. No codes. */
  sentence: string;
  /** The numbers behind the sentence. */
  numbers: Record<string, number | null>;
  /** Reason code this finding is grouped by, when it has one. */
  reason: string | null;
  rate: RateState | null;
  signals: SignalName[];
  /** Same problem in the same place keeps the same fingerprint between snapshots. */
  fingerprint: string;
  /** Changes when the numbers change. */
  revision: string;
  status: FindingStatus;
  firstSeen: string;
  caveats: Caveat[];
};

export type PastFinding = {
  fingerprint: string;
  kind: string;
  org: string | null;
  orgLabel: string;
  area: string;
  sentence: string;
  firstSeen: string;
  /**
   * resolved: the signal was read again and the problem is gone.
   * cannot_tell: the signal it came from is missing or cut short now.
   */
  outcome: "resolved" | "cannot_tell";
};

export type AreaPulse = {
  area: string;
  name: string;
  realOrganisationsUsing: number;
  otherOrganisationsUsing: number;
  findings: string[];
  worst: Severity | null;
};

export type NotMeasured = { signal: string; why: string };

/** Shaped like the HQ agents' `record_output` proposals. Nothing submits it. */
export type HqProposal = {
  tool: "record_output";
  key: string;
  input: {
    id: string;
    component: string;
    title: string;
    summary: string;
    source: string | null;
  };
  requiresFounderReview: true;
  authorizedActions: [];
};

export type PulseReport = {
  agent: "pilot-pulse";
  version: 1;
  synthetic: boolean;
  generatedAt: string;
  window: PulseWindow;
  comparedWith: string | null;
  caveats: Caveat[];
  organisations: OrganisationPulse[];
  funnels: Funnel[];
  findings: Finding[];
  past: PastFinding[];
  areas: AreaPulse[];
  notMeasured: NotMeasured[];
  /** Proposals a founder could add to HQ. Pilot Pulse never writes to HQ. */
  proposals: HqProposal[];
  digest: string;
  authorizedActions: [];
};

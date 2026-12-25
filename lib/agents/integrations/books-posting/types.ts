/**
 * Books Posting agent: snapshot (input) and result (output) types.
 *
 * Outbox state names are copied as string unions from the code and migrations
 * that own them; nothing here imports server or database modules.
 */
import type { Actor, AuthorizedActions, InputIssue } from "../shared";

export const BOOKS_PROVIDERS = ["tally", "zoho_books"] as const;
export type BooksProvider = (typeof BOOKS_PROVIDERS)[number];

/** State machine per outbox, with the path each is copied from. */
export const OUTBOX_STATES = {
  /** supabase/migrations/074_bridge_settlements_returns.sql (Tally receipts, refunds, payments, returns). */
  bridge_financial_outbox: [
    "pending",
    "checking",
    "queued",
    "blocked",
    "linked",
  ],
  /** supabase/migrations/071_bridge_purchase_automation.sql (Tally purchases). */
  bridge_purchase_outbox: ["pending", "checking", "queued", "blocked"],
  /** supabase/migrations/064_bridge_automation_documents.sql (Tally sales). */
  bridge_sale_outbox: ["pending", "queued", "blocked"],
  /** lib/bridge/types.ts SyncStatus (the Bridge job that carries a Tally write). */
  sync_jobs: [
    "queued",
    "running",
    "completed",
    "failed",
    "paused",
    "cancelled",
  ],
  /** supabase/migrations/081_bridge_zoho_books.sql bridge_cloud_outbox (Zoho Books). */
  bridge_cloud_outbox: [
    "pending",
    "processing",
    "completed",
    "blocked",
    "uncertain",
  ],
  /** lib/integrations/accounting/types.ts AccountingSyncStatus (accounting_sync_events outbox). */
  accounting_sync_events: [
    "pending",
    "processing",
    "synced",
    "failed",
    "requires_review",
    "awaiting_connection",
    "dead_letter",
  ],
} as const;
export type OutboxName = keyof typeof OUTBOX_STATES;
export type OutboxState = (typeof OUTBOX_STATES)[OutboxName][number];

/** Which outboxes belong to which target. */
export const OUTBOXES_BY_PROVIDER: Record<
  BooksProvider,
  readonly OutboxName[]
> = {
  tally: [
    "bridge_financial_outbox",
    "bridge_purchase_outbox",
    "bridge_sale_outbox",
    "sync_jobs",
  ],
  zoho_books: ["bridge_cloud_outbox", "accounting_sync_events"],
};

/** Target connection statuses: lib/bridge/types.ts ErpConnectionStatus and lib/integrations/accounting/types.ts AccountingConnectionStatus. */
export const TARGET_STATUSES = {
  tally: [
    "pending_setup",
    "checking",
    "connected",
    "needs_attention",
    "disconnected",
  ],
  zoho_books: ["disconnected", "connected", "error", "reconnect_required"],
} as const;

export const ENTRY_KINDS = [
  "voucher",
  "invoice",
  "bill",
  "credit_note",
] as const;
export type EntryKind = (typeof ENTRY_KINDS)[number];

/** Tally: company GUID pin (lib/bridge/erp/tally.ts). Zoho: organisation pin (bridge_cloud_settings.organization_id). */
export const PIN_STATES = ["pinned", "unpinned", "mismatch"] as const;
export type PinState = (typeof PIN_STATES)[number];

export type TargetInput = {
  connectionId: string;
  provider: BooksProvider;
  connectionStatus: string | null;
  lastErrorCode: string | null;
  companyPin: PinState | null;
  currentMappingVersion: string | null;
  /** Zoho: bridge_cloud_settings.reviewed_at is set. Cleared when mappings change. */
  mappingsReviewed: boolean | null;
  postingEnabled: boolean | null;
};

export type OutboxEntryInput = {
  id: string;
  connectionId: string;
  outbox: OutboxName;
  kind: EntryKind;
  state: string | null;
  attempts: number | null;
  lastErrorCode: string | null;
  /** true = remote outcome uncertain; false = known not written; null = not known. */
  outcomeUncertain: boolean | null;
  /** sync_jobs.is_idempotent; reads are idempotent, financial writes are not. */
  isIdempotent: boolean | null;
  companyPin: PinState | null;
  mappingVersion: string | null;
};

export type BooksPostingSnapshot = {
  schemaVersion: 1;
  businessId: string;
  observedAt: string;
  targets: TargetInput[];
  entries: OutboxEntryInput[];
};

export const CLASSIFICATIONS = [
  "uncertain_outcome_needs_readback",
  "company_mismatch_or_unpinned",
  "mapping_changed_review",
  "auth_expired",
  "target_not_running",
  "validation_rejected",
  "unknown",
] as const;
export type PostingClassification = (typeof CLASSIFICATIONS)[number];

/**
 * never: do not resend; read back or review first (uncertain, unknown certainty, company, mapping).
 * not_needed: the queue continues on its own once the human fixes the cause.
 * after_fix_by_owner: the write is known not to have happened; an owner may retry after fixing the data.
 */
export type ResendPolicy = "never" | "not_needed" | "after_fix_by_owner";

export type PostingProposal = {
  actor: Actor;
  where: string;
  step: string;
  resend: ResendPolicy;
};

export type PostingEvidence = {
  ref: string;
  field: string;
  value: string | number | boolean | null;
};

export type EntryAssessment = {
  entryId: string;
  connectionId: string;
  provider: BooksProvider;
  outbox: OutboxName;
  kind: EntryKind;
  state: string | null;
  classification: PostingClassification;
  alsoObserved: PostingClassification[];
  evidence: PostingEvidence[];
  ruleSources: string[];
  proposal: PostingProposal;
  caveats: string[];
};

export type PostingGroup = {
  fingerprint: string;
  revision: string;
  connectionId: string;
  provider: BooksProvider;
  classification: PostingClassification;
  entryIds: string[];
  proposal: PostingProposal;
};

export type BooksPostingResult = {
  agent: "books-posting";
  engineVersion: string;
  inputStatus: "ok" | "invalid";
  issues: InputIssue[];
  businessId: string | null;
  observedAt: string | null;
  entries: EntryAssessment[];
  groups: PostingGroup[];
  summary: {
    done: number;
    inFlight: number;
    cancelled: number;
    classified: Record<PostingClassification, number>;
  };
  authorizedActions: AuthorizedActions;
};

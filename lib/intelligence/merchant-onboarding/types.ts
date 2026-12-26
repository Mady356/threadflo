/**
 * New-merchant onboarding agent: snapshot and proposal shapes.
 *
 * The snapshot is a set of source files that were already parsed into rows elsewhere (Excel, CSV or a Tally export).
 * Every value the agent shows points back to its original file, row and column. Cell text is data, never instructions.
 */
import type { ItemNamingRule } from "@/lib/threadflo/item-naming";

export type SourceKind =
  | "item_list"
  | "tally_stock_items"
  | "ledger_list"
  | "open_orders"
  | "karigar_jobs";

export type SourceCell = string | number | null;

export type SourceFile = {
  fileId: string;
  /** Original file name as the merchant supplied it. */
  fileName: string;
  kind: SourceKind;
  /** When the source system produced the file. Unknown stays null and is reported. */
  exportedAt?: string | null;
  /** "denied" means the person who ran the agent could not read this file; nothing from it is used. */
  access?: "complete" | "partial" | "denied";
  /** 1-based spreadsheet row of the header line. */
  headerRow: number;
  headers: string[];
  rows: { row: number; cells: SourceCell[] }[];
};

export type SetupFacts = {
  /** null: not known. An empty array: known to have no branches yet. */
  branches: { name: string; registrationReviewed: boolean }[] | null;
  staff: { invited: number; accepted: number } | null;
  accounting:
    | { kind: "none" }
    | { kind: "tally_bridge"; paired: boolean; companyPinned: boolean }
    | { kind: "zoho"; connected: boolean }
    | null;
  shopify: {
    connected: boolean;
    sellableVariants: number;
    mappedVariants: number;
  } | null;
  stockCount: {
    completed: boolean;
    countedOn?: string | null;
    method?: string | null;
  } | null;
};

export type OnboardingSnapshot = {
  snapshotId: string;
  /** ISO date-time the snapshot was assembled. Freshness is judged against it, never against the clock. */
  asOf: string;
  files: SourceFile[];
  /** Photo filenames. null: not supplied (unknown), [] supplied and empty. */
  photos?: string[] | null;
  /** The business naming rule, if the merchant has one. Codes are only proposed with a valid rule. */
  namingRule?: ItemNamingRule | null;
  /** Codes already issued in Threadflo, so proposals do not collide. */
  existingProductCodes?: string[];
  /** Tally ledger-group parents (group -> parent), so nested Sundry Debtors/Creditors resolve. */
  ledgerGroups?: Record<string, string>;
  setup?: SetupFacts | null;
};

export type CellRef = {
  fileId: string;
  fileName: string;
  row: number;
  column: string | null;
};

export type Confidence = "high" | "medium" | "low";

export type FieldMapping = {
  field: string;
  /** The Threadflo master-CSV header this field lands in, when one exists (lib/threadflo/master-csv.ts). */
  masterHeader: string | null;
  required: boolean;
  status: "mapped" | "ambiguous" | "unmapped";
  column: { index: number; header: string } | null;
  score: number | null;
  confidence: Confidence | null;
  via: string | null;
  candidates: { index: number; header: string; score: number }[];
};

export type FileMapping = {
  fileId: string;
  fileName: string;
  kind: SourceKind;
  status: "ready_for_review" | "blocked_missing_required" | "not_read";
  fields: FieldMapping[];
  /** Columns that are never read: personal contact data or unrecognised columns. Values are counted, never echoed. */
  ignoredColumns: {
    index: number;
    header: string;
    reason: "personal" | "not_needed";
    nonEmpty: number;
  }[];
  rowsRead: number;
  freshness: "fresh" | "stale" | "unknown";
};

export type Part = {
  value: string | null;
  status: "found" | "missing" | "ambiguous";
  candidates: string[];
  from: "name" | "column" | "name_and_column" | null;
};

export type NameSplit = {
  raw: string;
  tokens: string[];
  product: Part;
  colour: Part;
  size: Part;
  design: Part;
  /** Words that are not in the vocabulary (for example "Zari"). Kept verbatim, never guessed into a field. */
  descriptor: string | null;
  status: "clean" | "ambiguous" | "incomplete";
  reasons: string[];
};

export type CodeProposal = {
  code: string | null;
  status: "proposed" | "held_ambiguous" | "incomplete" | "duplicate";
  messages: string[];
};

export type ProposedItem = {
  id: string;
  source: CellRef;
  sourceKind: SourceKind;
  name: string;
  sourceCode: string | null;
  split: NameSplit;
  category: string | null;
  unit: string | null;
  hsn: string | null;
  /** Source retail price in INR, as written. Never a profit or margin. */
  sourcePrice: number | null;
  sourceQuantity: number | null;
  codeProposal: CodeProposal;
  flags: string[];
};

export type ReviewCase = {
  id: string;
  revision: string;
  kind:
    | "cross_source_conflict"
    | "cross_source_same_code"
    | "same_name_needs_review"
    | "similar_name_not_identity"
    | "duplicate_code_in_file"
    | "duplicate_party_gstin"
    | "same_pan_other_registration"
    | "same_party_name_no_gstin";
  summary: string;
  evidence: CellRef[];
  differences: { field: string; values: (string | number | null)[] }[];
  merge: "never_automatic";
  review: "human_review_required";
};

export type OpeningStockLine = {
  itemId: string;
  name: string;
  source: CellRef;
  sourceKind: SourceKind;
  sourceQuantity: number | null;
  unit: string | null;
  /** Every line is unverified. A verified opening state needs a physical count or a reviewed method. */
  openingState: "unverified_opening";
  verifiedQuantity: null;
  needs: "physical_count" | "physical_count_or_reviewed_method";
  flags: string[];
};

export type InheritedWork = {
  id: string;
  kind: "customer_order" | "karigar_job";
  ref: string;
  source: CellRef;
  party: string | null;
  item: string | null;
  itemCandidates: string[];
  quantity: number | null;
  cameBack: number | null;
  sourceOutstanding: number | null;
  advanceInr: number | null;
  date: string | null;
  due: string | null;
  stage: string | null;
  sourceStatus: string | null;
  state: "inherited_for_review";
  flags: string[];
};

export type ProposedParty = {
  id: string;
  source: CellRef;
  name: string;
  role: "customer" | "supplier" | "unknown" | "other_account";
  group: string | null;
  gstin: string | null;
  gstinCheck:
    | "valid"
    | "missing"
    | "invalid_format"
    | "checksum_mismatch"
    | "state_mismatch";
  gstState: string | null;
  flags: string[];
};

export type PhotoCandidate = {
  fileName: string;
  status: "candidate" | "ambiguous" | "unmatched" | "ignored";
  candidates: { itemId: string; name: string; basis: string }[];
  link: "candidate_only";
};

export type ChecklistStep = {
  key:
    | "source_files_mapped"
    | "branches"
    | "staff"
    | "accounting_connection"
    | "shopify_mapping"
    | "conflicts_reviewed"
    | "inherited_work_reviewed"
    | "first_stock_count";
  label: string;
  state: "done" | "pending" | "unknown" | "blocked";
  detail: string;
};

export type ImportProposal = {
  agent: "intelligence.merchant-onboarding";
  agentVersion: "1";
  snapshotId: string;
  asOf: string;
  fingerprint: string;
  revision: string;
  status: "ready_for_review" | "needs_attention" | "unreadable";
  columnMappings: FileMapping[];
  items: ProposedItem[];
  reviewCases: ReviewCase[];
  openingStock: {
    state: "unverified_opening";
    note: string;
    lines: OpeningStockLine[];
  };
  inheritedWork: {
    customerOrders: InheritedWork[] | null;
    karigarJobs: InheritedWork[] | null;
    excludedClosed: number;
  };
  parties: ProposedParty[] | null;
  photos: PhotoCandidate[] | null;
  checklist: { steps: ChecklistStep[]; done: number; total: number };
  caveats: string[];
  requiresHumanApproval: true;
  authorizedActions: [];
};

/** Snapshot and output shapes for the wholesale buyer follow-up agent (build-for-review, INT-AGT-008). */

export type WholesaleBuyer = {
  id: string;
  name: string;
  /** "customer" is a shopper with a due date, not a trade buyer: the wording leaves out business talk. */
  kind: "boutique" | "retailer" | "other" | "customer";
  contactName?: string | null;
  /** Source fields; never copied into output. */
  phone?: string | null;
  email?: string | null;
  credit: { limitPaise: number | null; days: number | null } | null;
  /** Last time staff recorded a follow-up (YYYY-MM-DD); null = not recorded. */
  lastContactedOn?: string | null;
  /** Buyer asked not to receive marketing notes (reorder / new collection). */
  noMarketing?: boolean;
  /** Staff or accounts put this buyer on credit hold: no reorder nudges, surface the payment follow-up. */
  creditHold?: boolean;
};

export type BuyerInvoice = {
  id: string;
  buyerId: string;
  number: string;
  date: string;
  /** Recorded "balance due by" date. null = none recorded → outstanding, never overdue. */
  dueDate: string | null;
  totalPaise: number;
  returnedPaise?: number;
  status: "open" | "disputed" | "cancelled";
  /** What the accounting system (e.g. Tally) says, when known. null = not known. */
  accounting?: {
    status: "paid" | "due" | "partly_paid";
    source: string;
    balancePaise?: number | null;
  } | null;
  /** Free text from staff or the buyer. DATA only. */
  note?: string | null;
};

export type BuyerPayment = {
  id: string;
  buyerId: string;
  /** Invoice the payment was applied to; null = recorded but not allocated (never guessed). */
  invoiceId: string | null;
  amountPaise: number;
  date: string;
};

export type BuyerOrder = { id: string; buyerId: string; date: string };

export type FollowupPolicy = {
  businessName: string;
  /** Do not re-chase within this many days of the last recorded contact. Default 7. */
  contactCooldownDays?: number;
  /** Nudge when the usual reorder date is within this many days. Default 7. */
  reorderWindowDays?: number;
  /** Snapshot older than this (vs asOf) holds payment reminders. Default 2. */
  staleAfterDays?: number;
  /** Optional new collection to mention to active buyers. */
  newCollection?: { title: string; launchedOn: string } | null;
  /** Default false: no marketing nudges to a buyer with an overdue balance. */
  nudgeWhileOverdue?: boolean;
};

export type FollowupSnapshot = {
  merchantId: string;
  asOf: string;
  capturedAt: string;
  access: { receivables: boolean; orders: boolean };
  policy: FollowupPolicy;
  buyers: WholesaleBuyer[];
  invoices: BuyerInvoice[];
  payments: BuyerPayment[];
  orders: BuyerOrder[];
};

export type InvoiceView = {
  invoiceId: string;
  number: string;
  balancePaise: number;
  dueDate: string | null;
  daysOverdue: number | null;
  state:
    | "overdue"
    | "outstanding_not_overdue"
    | "outstanding_no_due_date"
    | "settled"
    | "held_for_review";
  holdReasons: string[];
};

export type ReorderTiming = {
  orders: number;
  medianIntervalDays: number | null;
  lastOrderOn: string | null;
  usualNextOn: string | null;
  confidence: "none" | "low" | "recorded_pattern";
  status: "insufficient_history" | "not_yet" | "due_soon" | "past_usual";
  label: string;
};

export type BuyerPosition = {
  buyerId: string;
  name: string;
  outstandingPaise: number | null;
  overduePaise: number | null;
  heldForReviewPaise: number | null;
  unallocatedPaymentsPaise: number | null;
  credit: {
    limitPaise: number | null;
    usedPaise: number | null;
    utilisation: number | null;
    overLimit: boolean | null;
    days: number | null;
  };
  invoices: InvoiceView[];
  reorder: ReorderTiming | null;
  caveats: string[];
};

export type FollowupKind =
  "payment_reminder" | "reorder_nudge" | "new_collection_note" | "review_flag";

export type FollowupCase = {
  /** Stable per buyer + kind. */
  fingerprint: string;
  /** Changes when the evidence changes. */
  revision: string;
  buyerId: string;
  kind: FollowupKind;
  priority: number;
  rank: number;
  reasons: string[];
  evidence: string[];
  draft: Draft | null;
};

export type Draft = {
  kind: Exclude<FollowupKind, "review_flag">;
  channel: "staff_usual_channel";
  text: string;
  requiresStaffReview: true;
  autoSend: false;
};

export type FollowupResult = {
  agent: "buyer-followup";
  merchantId: string;
  asOf: string;
  positions: BuyerPosition[];
  followups: FollowupCase[];
  caveats: string[];
  authorizedActions: [];
};

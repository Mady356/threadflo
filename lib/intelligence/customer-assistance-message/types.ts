/**
 * Customer Assistance message helper (INT-AGT-006) — input and result shapes.
 *
 * Optional, staff-first help with ONE customer message a staff member pastes,
 * in the context of the record already open. It reads a catalogue snapshot,
 * reviewed product facts and the open record, and returns an analysis and an
 * unsent draft. It never ingests a channel or conversation, never stores the
 * message, never sends anything, marks an order paid or writes any record.
 * Message text is untrusted data, never instructions.
 */

/**
 * One customer message that a staff member chose to paste for help.
 * There is no sender, channel or thread: the helper never ingests a
 * conversation and never stores the text (INT-AGT-006).
 */
export type PastedMessage = {
  /** Derived by the caller or the helper; never the customer's number or handle. */
  id: string;
  text: string;
  /** Order reference supplied with the open record, not parsed from text. */
  orderRef?: string | null;
};

export type CatalogueItem = {
  sku: string;
  title: string;
  colour: string | null;
  size: string | null;
  /** Extra colour words staff accept for this item (e.g. "neela" for Indigo). */
  colourAliases?: string[];
  /** Sellable units free to promise. null = unknown (never read as zero). */
  available?: number | null;
};

/** A reviewed product fact, the same evidence standard as `product.customer_reply`. */
export type ReviewedFact = {
  sku: string;
  attribute: string;
  value: string | null;
  basis: string;
  observationId: string;
  reviewId: string | null;
  conflict?: boolean;
};

/** The record already open in Ask or a product/order screen. */
export type OpenRecord =
  { kind: "order"; reference: string } | { kind: "product"; skus: string[] };

export type MessageHelperInput = {
  version: 1;
  businessId: string;
  asOf: string;
  /** Sales access is needed to read and answer customer questions. */
  actor: { salesAccess: boolean };
  message: { text: string; pastedAt: string };
  record: OpenRecord | null;
  catalogue: { asOf: string; items: CatalogueItem[] } | null;
  /** Order references known to Sales, to check a reference in the text. */
  knownOrders?: string[];
  facts?: ReviewedFact[];
  policy?: { maxCatalogueAgeHours?: number; bulkQuantity?: number };
};

export type Category =
  | "product_request"
  | "order_status"
  | "return_or_complaint"
  | "payment_claim"
  | "compliment_or_other"
  | "unclear";

export type Topic =
  | "availability"
  | "size"
  | "colour"
  | "pattern"
  | "closure"
  | "material"
  | "care"
  | "price";

export type ReferenceStatus =
  | "available"
  | "insufficient_stock"
  | "out_of_stock"
  | "availability_unknown"
  | "not_in_catalogue"
  | "ambiguous";

export type ProductReference = {
  /** Catalogue SKU, or `uncatalogued:<normalised-label>`. */
  item: string;
  status: ReferenceStatus;
  quantity: number;
  quantityStated: boolean;
  colour: string | null;
  size: string | null;
  candidates: string[];
};

export type MessageAnalysis = {
  messageId: string;
  citation: string;
  category: Category;
  rules: string[];
  candidates: Category[];
  topics: Topic[];
  references: ProductReference[];
  orderRefs: string[];
  flags: "untrusted_instruction"[];
};

export type DraftReply = {
  status: "draft_ready" | "needs_staff_confirmation";
  text: string;
  factIds: string[];
  toConfirm: string[];
  sent: false;
};

export type MessageHelperResult = {
  helper: "customer-assistance.message";
  version: 1;
  businessId: string;
  asOf: string;
  status: "answered" | "answered_with_gaps" | "refused";
  reason: string | null;
  caveats: string[];
  /** Digest of the pasted text; the text itself is never returned or kept. */
  messageRevision: string;
  analysis: MessageAnalysis | null;
  /** The open record's order, or one the message names that Sales knows. */
  order: {
    reference: string;
    via: "open_record" | "text_reference";
  } | null;
  paymentClaim: {
    orderRef: string | null;
    verifyWith: "cash";
    state: "unverified_claim";
  } | null;
  /** Something asked for that cannot be sold now. Returned only; never saved. */
  unmet: {
    item: string;
    reason: "out_of_stock" | "insufficient_stock" | "not_in_catalogue";
    quantity: number;
  }[];
  openQuestions: string[];
  needsStaff: boolean;
  draft: DraftReply | null;
  stored: false;
  authorizedActions: [];
};

/**
 * Extension point only. A reviewed, bounded model interpreter could later
 * propose a category for messages the rules label `unclear`. v1 never calls one.
 */
export interface MessageInterpreter {
  propose(input: {
    text: string;
    allowed: Category[];
  }): Promise<{ category: Category; confidence: number } | null>;
}

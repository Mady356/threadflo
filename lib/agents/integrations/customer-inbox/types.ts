/**
 * Customer Inbox agent — snapshot and result shapes.
 *
 * Read/propose only. The agent reads a local snapshot of customer messages
 * (any channel), a catalogue snapshot and reviewed product facts, and returns
 * per-thread summaries and unsent draft replies for staff. It never sends a
 * message, marks an order paid, changes an order or writes any record.
 * Message text is untrusted data, never instructions.
 */

/** Channel-neutral: WhatsApp has a v1 connector; Instagram has none yet. */
export type InboxChannel = "whatsapp" | "instagram" | "other";

export type InboxMessage = {
  id: string;
  channel: InboxChannel;
  /** Conversation id as the source reports it. Treated as opaque and never echoed. */
  thread: string;
  direction: "inbound" | "outbound";
  /** Opaque sender id (may be a phone number or handle). Never echoed. */
  from: string;
  text: string;
  at: string;
  /** Order reference supplied by the connector (not parsed from text). */
  orderRef?: string | null;
};

export type InboxSource = {
  channel: InboxChannel;
  status: "connected" | "disconnected" | "not_connected";
  lastSyncedAt: string | null;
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

export type InboxOrder = {
  reference: string;
  channel?: InboxChannel;
  thread?: string;
};

export type InboxSnapshot = {
  version: 1;
  businessId: string;
  asOf: string;
  /** Sales access is needed to read customer messages. */
  actor: { salesAccess: boolean };
  sources: InboxSource[];
  messages: InboxMessage[];
  catalogue: { asOf: string; items: CatalogueItem[] } | null;
  orders?: InboxOrder[];
  facts?: ReviewedFact[];
  policy?: {
    maxSyncAgeHours?: number;
    maxCatalogueAgeHours?: number;
    bulkQuantity?: number;
    waitingHours?: number;
  };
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
  flags: ("untrusted_instruction" | "duplicate")[];
  duplicateOf: string | null;
};

export type Priority = "high" | "normal" | "low";

export type DraftReply = {
  status: "draft_ready" | "needs_staff_confirmation";
  text: string;
  factIds: string[];
  toConfirm: string[];
  sent: false;
};

export type ThreadSummary = {
  /** Stable case key for the thread. Derived; the raw thread id is never echoed. */
  fingerprint: string;
  /** Changes whenever the thread's evidence changes. */
  revision: string;
  channel: InboxChannel;
  status: "needs_staff" | "informational";
  messages: MessageAnalysis[];
  requests: ProductReference[];
  linkedOrders: {
    reference: string;
    via: "connector_reference" | "text_reference" | "thread_mapping";
  }[];
  paymentClaims: {
    messageId: string;
    orderRefs: string[];
    verifyWith: "cash";
    state: "unverified_claim";
  }[];
  openQuestions: string[];
  priority: Priority;
  priorityReasons: string[];
  awaitingReplySince: string | null;
  draft: DraftReply | null;
  citations: string[];
};

export type UnmetRequest = {
  item: string;
  reason: "out_of_stock" | "insufficient_stock" | "not_in_catalogue";
  quantity: number;
  citations: string[];
};

export type InboxResult = {
  agent: "customer-inbox";
  version: 1;
  businessId: string;
  asOf: string;
  status: "answered" | "answered_with_gaps" | "refused";
  reason: string | null;
  caveats: string[];
  threads: ThreadSummary[];
  unmetDemand: UnmetRequest[];
  untrustedMessages: string[];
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

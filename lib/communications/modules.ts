/**
 * Business modules that use Communications.
 *
 * Communications owns the channel (provider, webhooks, contacts, inbox,
 * outbox, consent, audit). A module owns its records and decides what its
 * events mean. Adding Purchase or Sales means adding an entry here plus a
 * small adapter like ./production.ts — not another provider, inbox, queue or
 * contact matcher.
 *
 * Only Production is implemented. Planned modules are typed here so the
 * shape is agreed, but they are not registered in the UI or rules until their
 * adapters exist.
 */

export type ModuleKey = "production" | "purchase" | "sales";
export type ModuleStatus = "available" | "planned";

export type ModuleEvent = {
  /** Stable id of the module's own committed event (used for idempotency). */
  key: string;
  /** Rule key stored in comms_automation_rules / comms_outbox.rule_key. */
  rule: string;
  description: string;
  /** Business-initiated messages need consent and, outside 24h, an approved template. */
  businessInitiated: boolean;
};

export type CommsModule = {
  key: ModuleKey;
  status: ModuleStatus;
  /** Master party types whose WhatsApp identities this module may use. */
  partyTypes: string[];
  /** comms_record_links.record_type values this module owns. */
  recordTypes: string[];
  events: ModuleEvent[];
  /** What an inbound statement may become. Never a stock, money or accounting change. */
  declarations: string[];
  /** Hard limits the adapter must keep. */
  boundaries: string[];
};

export const COMMS_MODULES: CommsModule[] = [
  {
    key: "production",
    status: "available",
    partyTypes: ["karigar", "tailor", "dyer", "finisher"],
    recordTypes: ["production_job"],
    events: [
      { key: "production.issue", rule: "production.job_issued", description: "Job issue recorded", businessInitiated: true },
      { key: "production.receive", rule: "production.receipt_recorded", description: "Receipt recorded", businessInitiated: true },
      { key: "inbound.ready", rule: "production.ready_declared", description: "Worker reports pieces ready", businessInitiated: false },
    ],
    declarations: ["ready_for_pickup"],
    boundaries: [
      "A ready declaration never records receipt, acceptance, custody, completion or payable amounts.",
      "Receipt messages describe what Production recorded; they never create one.",
    ],
  },
  {
    key: "purchase",
    status: "planned",
    partyTypes: ["supplier", "manufacturer"],
    recordTypes: ["purchase"],
    events: [
      { key: "purchase.invoice_requested", rule: "purchase.invoice_request", description: "Ask a supplier for an invoice", businessInitiated: true },
      { key: "purchase.delivery_question", rule: "purchase.delivery_question", description: "Ask about expected delivery", businessInitiated: true },
    ],
    declarations: ["invoice_attached", "delivery_estimate"],
    boundaries: ["No purchase is created or posted from an unreviewed WhatsApp message; attachments go to invoice review."],
  },
  {
    key: "sales",
    status: "planned",
    partyTypes: ["customer"],
    recordTypes: ["sale", "sales_alteration"],
    events: [
      { key: "sales.alteration_ready", rule: "sales.alteration_ready", description: "Alteration ready for collection", businessInitiated: true },
      { key: "sales.payment_recorded", rule: "sales.payment_ack", description: "Recorded payment acknowledgment", businessInitiated: true },
    ],
    declarations: ["collection_question"],
    boundaries: ["Sending 'ready' never marks an item collected.", "Never reveal business-wide stock to a WhatsApp contact."],
  },
];

export const availableModules = () => COMMS_MODULES.filter((m) => m.status === "available");

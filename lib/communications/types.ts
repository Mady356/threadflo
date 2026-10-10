/**
 * Threadflo Communications — shared types.
 *
 * WhatsApp is the conversation channel; Threadflo remains the source of truth.
 * Nothing in Communications creates stock movements, receipts, payments or
 * accounting records. Business modules (Production today; Purchase and Sales
 * later — see ./modules.ts) emit events and read declarations.
 */

export type ProviderKind = "whatsapp_cloud" | "local_test";
export type ConnectionMode = "local_test" | "meta_test" | "live";
export type ConnectionStatus = "pending" | "active" | "disabled" | "error";

export type Connection = {
  id: string;
  business_group_id: string;
  provider: ProviderKind;
  mode: ConnectionMode;
  status: ConnectionStatus;
  sender_id: string;
  display_phone: string | null;
  verified_name: string | null;
  waba_id: string | null;
  quality_rating: string | null;
  status_detail: string | null;
  last_checked_at: string | null;
  created_at: string;
};

export type MatchStatus = "unknown" | "suggested" | "verified" | "rejected";
export type ConsentStatus = "unknown" | "opted_in" | "opted_out";
export type PartyKind = "job_worker" | "supplier" | "customer" | "other";

export type Contact = {
  id: string;
  business_group_id: string;
  wa_phone: string | null;
  wa_user_id: string | null;
  profile_name: string | null;
  party_id: string | null;
  party_kind: PartyKind | null;
  match_status: MatchStatus;
  suggested_party_id: string | null;
  match_note: string | null;
  consent_status: ConsentStatus;
  consent_source: string | null;
  consent_at: string | null;
  language: string;
  last_inbound_at: string | null;
};

export type Module = "production" | "purchase" | "sales" | "general";

export type Conversation = {
  id: string;
  business_group_id: string;
  contact_id: string;
  module: Module;
  last_message_at: string | null;
  last_preview: string | null;
  unread_count: number;
  needs_action: boolean;
  action_reason: string | null;
  seen_at: string | null;
};

export type MessageStatus =
  | "received"
  | "queued"
  | "submitted"
  | "sent"
  | "delivered"
  | "read"
  | "failed"
  | "uncertain"
  | "suppressed";

export type MessageKind = "text" | "template" | "interactive" | "button" | "media" | "unsupported";

export type Message = {
  id: string;
  business_group_id: string;
  conversation_id: string;
  connection_id: string | null;
  direction: "inbound" | "outbound";
  kind: MessageKind;
  body: string | null;
  template_name: string | null;
  payload: Record<string, any>;
  provider_message_id: string | null;
  status: MessageStatus;
  status_detail: string | null;
  error_code: string | null;
  rule_key: string | null;
  created_at: string;
  status_updated_at: string | null;
};

export type RuleKey = "production.job_issued" | "production.ready_declared" | "production.receipt_recorded";

/** What to send. Rendered once at enqueue so retries send identical content. */
export type OutboundSpec =
  // Automation content: sent as free text inside the 24-hour window, otherwise
  // as the rule's approved template. Decided at send time, not at enqueue.
  | { kind: "auto"; rule: RuleKey; body: string; params: string[] }
  | { kind: "text"; body: string }
  | { kind: "template"; name: string; language: string; params: string[]; body: string }
  | { kind: "buttons"; body: string; buttons: { id: string; title: string }[] }
  | { kind: "list"; body: string; button: string; rows: { id: string; title: string; description?: string }[] };

export type OutboxStatus = "ready" | "submitting" | "submitted" | "failed" | "uncertain" | "suppressed" | "cancelled";
export type OutboxPurpose = "automation" | "reply" | "clarification" | "acknowledgment" | "opt_out_confirmation";

export type OutboxRow = {
  id: string;
  business_group_id: string;
  connection_id: string | null;
  contact_id: string | null;
  conversation_id: string | null;
  message_id: string | null;
  party_id: string | null;
  rule_key: RuleKey | null;
  purpose: OutboxPurpose;
  dedupe_key: string;
  record_type: string | null;
  record_id: string | null;
  record_reference: string | null;
  spec: OutboundSpec;
  status: OutboxStatus;
  reason: string | null;
  attempts: number;
  max_attempts: number;
  next_attempt_at: string;
  last_error_code: string | null;
  last_error: string | null;
  provider_message_id: string | null;
  resolved_at: string | null;
  created_at: string;
  updated_at: string;
};

export type DeclarationStatus = "needs_job" | "needs_scope" | "confirmed" | "rejected" | "cancelled";

export type Declaration = {
  id: string;
  business_group_id: string;
  kind: "ready_for_pickup";
  contact_id: string;
  party_id: string | null;
  conversation_id: string;
  source_message_id: string;
  job_id: string | null;
  job_reference: string | null;
  output_id: string | null;
  declared_quantity: number | null;
  scope: "additional" | "total" | "all_remaining" | "unspecified" | null;
  quantity: number | null;
  unit: string | null;
  previously_reported: number;
  status: DeclarationStatus;
  options: { jobId: string; reference: string; title: string; item?: string; pending: number; unit: string }[];
  interpretation: Record<string, any>;
  fulfilled_quantity: number;
  closed_at: string | null;
  shop_seen_at: string | null;
  confirmed_at: string | null;
  created_at: string;
};

/** The signed-in shop user, in their business. */
export type CommsActor = {
  userId: string;
  businessId: string;
  businessGroupId: string;
  role: string;
  canRead: boolean;
  canAct: boolean;
  canManage: boolean;
};

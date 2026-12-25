/**
 * Communication Lab — canonical communication model and provider contract.
 *
 * Experimental, founder-only. Nothing here is imported by merchant-facing code,
 * and core Threadflo operations never depend on it. The persistent form of
 * this model is drafted (not applied) in docs/communications/lab/03-architecture.md.
 *
 * Rule: provider identifiers stay inside `provider*` fields. Everything else in
 * Threadflo keys on the canonical ids below.
 */

// ── Capabilities ────────────────────────────────────────────────────────────

/** What a provider can actually do. Never assume parity between providers. */
export type Support = "supported" | "limited" | "unsupported" | "unverified";

export const CAPABILITY_KEYS = [
  "existing_direct_chats",
  "existing_groups",
  "history_sync",
  "realtime_inbound",
  "outbound_echo", // messages the business sends from its phone are observed
  "delivery_status",
  "media",
  "voice_notes",
  "contact_metadata",
  "group_metadata",
  "replies",
  "reactions",
  "edits",
  "deletions",
  "multiple_numbers",
  "event_replay",
  "sequence_numbers", // per-conversation ordering the engine can use to detect gaps
  "connection_health",
  "remote_data_deletion",
  "selective_conversation_access", // provider can limit what it reads, not just what Threadflo shows
  "outbound_send",
] as const;
export type CapabilityKey = (typeof CAPABILITY_KEYS)[number];
export type Capabilities = Record<CapabilityKey, { support: Support; note?: string }>;

// ── Provider-side shapes (what a provider hands the engine after normalising) ─

export type ProviderKind = "simulated_linked_device" | "simulated_cloud_api" | "periskope" | "meta_cloud_api" | "linked_device";

export type NormalizedEvent =
  | {
      type: "message";
      providerEventKey: string; // idempotency key, unique per account
      providerConversationId: string;
      conversationKind: "direct" | "group";
      conversationTitle: string | null;
      providerMessageId: string;
      sender: ProviderIdentity;
      fromBusiness: boolean; // sent by the connected number itself
      /** Groups: the message mentions the connected number, or replies to it. */
      addressedToUs?: boolean;
      sentAt: string;
      sequence: number | null; // only when the provider supplies one
      body: MessageBody;
      replyToProviderMessageId: string | null;
      /** Direct chats: the other party's number as the provider reports it. Evidence for continuity across a provider switch. */
      counterpartPhone: string | null;
      attachments: { providerRef: string; kind: AttachmentKind; mimeType: string; sizeBytes: number; fileName: string | null }[];
    }
  | { type: "edit"; providerEventKey: string; providerMessageId: string; text: string; editedAt: string }
  | { type: "delete"; providerEventKey: string; providerMessageId: string; deletedAt: string }
  | { type: "status"; providerEventKey: string; providerMessageId: string; status: DeliveryStatus; at: string }
  | { type: "reaction"; providerEventKey: string; providerMessageId: string; sender: ProviderIdentity; emoji: string | null; at: string }
  | { type: "connection"; providerEventKey: string; state: AccountState; reason: string; at: string }
  /** Push-style history (Meta coexistence): how far the provider says its one-time sync has got. */
  | { type: "history_progress"; providerEventKey: string; progress: number | null; declined: boolean; detail: string; at: string }
  | { type: "unsupported"; providerEventKey: string; providerType: string; at: string };

export type ProviderIdentity = { providerIdentityId: string; phone: string | null; displayName: string | null };
export type MessageBody =
  | { type: "text"; text: string }
  | { type: "media"; caption: string | null }
  | { type: "unsupported"; providerType: string };
export type AttachmentKind = "image" | "video" | "audio" | "voice_note" | "document" | "other";
export type DeliveryStatus = "failed" | "pending" | "sent" | "delivered" | "read" | "played";
export type AccountState = "connected" | "degraded" | "disconnected" | "revoked";

export class ProviderError extends Error {
  constructor(readonly kind: "transient" | "auth" | "revoked", message: string) {
    super(message);
  }
}

export type HistoryPage = { events: unknown[]; nextCursor: string | null };

/**
 * The single contract every provider implements. Outbound sending is absent on
 * purpose: this phase is read-only. `normalize` is pure so it can be tested
 * against recorded payloads without a network.
 */
export interface CommunicationProvider {
  readonly kind: ProviderKind;
  /** "pull": the engine fetches pages (default). "push": history arrives as events; syncHistory does nothing. */
  readonly historyMode?: "pull" | "push";
  capabilities(): Capabilities;
  connect(account: CommAccount): Promise<{ state: AccountState; detail: string }>;
  health(account: CommAccount): Promise<{ state: AccountState; detail: string }>;
  /** Raw provider payloads, oldest first, resumable from `cursor`. */
  fetchHistory(account: CommAccount, cursor: string | null): Promise<HistoryPage>;
  normalize(raw: unknown): NormalizedEvent[];
  fetchAttachment(account: CommAccount, providerRef: string): Promise<{ bytes: Uint8Array; mimeType: string }>;
  /** Revoke provider-side access (log out the linked device / remove the app). */
  revoke(account: CommAccount): Promise<void>;
}

// ── Canonical records ───────────────────────────────────────────────────────

export type CommAccount = {
  id: string;
  merchantId: string;
  providerKind: ProviderKind;
  label: string;
  state: AccountState;
  stateReason: string;
  /** Lab rule: only dedicated, non-critical test numbers. */
  purpose: "synthetic" | "authorized_test_number";
  consent: { grantedBy: string; grantedAt: string; scope: string } | null;
  historyCursor: string | null;
  historyComplete: boolean;
  /** Events the provider sent that could not be read. History stays incomplete until a retry applies them. */
  historyIssue: { atCursor: string | null; rejected: number; detail: string } | null;
  /** Provider-side cleanup after revocation, one per connection. Local access is already closed whatever these say. */
  revocation: { providerKind: ProviderKind; status: "requested" | "succeeded" | "pending"; detail: string | null }[];
  /** Push-style history only: the provider's last reported progress, or that sharing was declined. */
  historyProgress?: { percent: number | null; declined: boolean; detail: string };
};

export type Identity = {
  id: string;
  merchantId: string;
  accountId: string;
  providerKind: ProviderKind;
  providerIdentityId: string;
  phone: string | null; // provider-reported; not verification of who the person is
  displayName: string | null; // provider-reported profile name; never used for matching
  isBusiness: boolean;
};

export type Conversation = {
  id: string;
  merchantId: string;
  accountId: string;
  providerConversationId: string;
  providerKind: ProviderKind; // the provider that first reported it
  /** Chat ids from later providers that were matched to this conversation, with the evidence. */
  aliases: { providerKind: ProviderKind; providerConversationId: string; basis: string }[];
  /** Earlier conversations this one may be, when the evidence was ambiguous. Kept separate until a person decides. */
  possibleSameAs: string[];
  kind: "direct" | "group";
  title: string | null;
  /** Direct chats: the other party's number as the first provider reported it, known even before they write. */
  counterpartPhone?: string | null;
  participantIds: string[];
  /** Conversation-level access is enforced inside Threadflo; most providers read everything. */
  access: "lab_reviewers";
  lastSequence: number | null;
  gaps: { after: number; before: number }[];
};

export type Message = {
  id: string;
  merchantId: string;
  accountId: string;
  conversationId: string;
  providerKind: ProviderKind; // provider message ids are only unique within this provider
  providerMessageId: string;
  senderId: string;
  direction: "inbound" | "outbound_observed";
  sentAt: string;
  ingestedAt: string;
  sequence: number | null;
  body: MessageBody;
  replyToProviderMessageId: string | null;
  state: "active" | "edited" | "deleted";
  revisions: { text: string; at: string; rawEventId: string }[];
  status: DeliveryStatus | null;
  reactions: { senderId: string; emoji: string; at: string }[];
  attachmentIds: string[];
  rawEventId: string; // provenance: the original provider event
};

export type Attachment = {
  id: string;
  merchantId: string;
  messageId: string;
  providerRef: string;
  kind: AttachmentKind;
  mimeType: string;
  sizeBytes: number;
  fileName: string | null;
  status: "pending" | "stored" | "failed" | "blocked" | "discarded";
  reason: string | null;
};

export type RawEvent = {
  id: string;
  merchantId: string;
  accountId: string;
  providerKind: ProviderKind;
  providerEventKey: string | null;
  receivedAt: string;
  via: "webhook" | "history";
  payloadBytes: number;
  outcome: "applied" | "duplicate" | "deferred" | "unsupported" | "rejected";
  detail: string;
};

// ── Interpretations (Threadflo-generated, never facts) ──────────────────────

export type Evidence = { messageId: string; excerpt: string };

export type RecordLink = {
  id: string;
  merchantId: string;
  identityId: string;
  recordType: "customer" | "supplier" | "employee" | "external_worker";
  recordId: string;
  status: "suggested" | "confirmed" | "rejected";
  confidence: number;
  basis: string[];
};

export type Insight = {
  id: string;
  merchantId: string;
  domain: "customer" | "supplier" | "production" | "operations";
  kind: string;
  summary: string;
  evidence: Evidence[];
  confidence: number;
  /** A statement in a conversation is a claim, not a business fact. */
  epistemic: "claim" | "observation" | "discrepancy";
  status: "proposed";
  proposedAction: { description: string; requiresApproval: true } | null;
  /** Why the rule reached this, in the rule's own terms (e.g. how a reply was matched to a question). */
  basis?: string;
  generatedBy: string; // rule id + version
};

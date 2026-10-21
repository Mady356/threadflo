import { randomUUID } from "crypto";
import { automationsAllowed } from "./automation-policy";
import type { CommsDB } from "./db";
import type {
  Connection, Contact, Conversation, Module, OutboundSpec, OutboxPurpose, OutboxRow, RuleKey,
} from "./types";

/**
 * Shared building blocks: policy, durable enqueue, contacts, conversations,
 * record links and audit. Every function takes the business group explicitly.
 */

export const SERVICE_WINDOW_MS = 24 * 60 * 60 * 1000;
export const WORKER_PARTY_TYPES = ["karigar", "tailor", "dyer", "finisher"];

export const nowIso = () => new Date().toISOString();

export class CommsError extends Error {
  constructor(message: string, readonly status = 400, readonly code?: string) {
    super(message);
  }
}

// ---------------------------------------------------------------- audit

export async function audit(db: CommsDB, group: string, actor: string | null, action: string, target: { type?: string; id?: string | null } = {}, detail: Record<string, unknown> = {}) {
  await db.insert("comms_audit", {
    business_group_id: group,
    actor_user_id: actor && /^[0-9a-f-]{36}$/.test(actor) ? actor : null,
    action,
    target_type: target.type ?? null,
    target_id: target.id ?? null,
    detail,
  });
}

// ---------------------------------------------------------------- connections and rules

export async function currentConnection(db: CommsDB, group: string): Promise<Connection | null> {
  const rows = await db.select<Connection>("comms_connections", { business_group_id: group, status: { in: ["active", "pending", "error"] } }, { limit: 1 });
  return rows[0] ?? null;
}

export async function businessName(db: CommsDB, group: string) {
  const [g] = await db.select<{ name: string }>("business_groups", { id: group }, { columns: "name", limit: 1 });
  return g?.name || "Your shop";
}

export type Rule = { rule_key: RuleKey; enabled: boolean; template_name: string | null; template_language: string };

export async function ruleFor(db: CommsDB, group: string, key: RuleKey): Promise<Rule | null> {
  const [r] = await db.select<Rule>("comms_automation_rules", { business_group_id: group, rule_key: key }, { limit: 1 });
  return r ?? null;
}

export async function approvedTemplate(db: CommsDB, connectionId: string, name: string | null, language: string, params: number) {
  if (!name) return null;
  const [t] = await db.select<{ name: string; language: string; status: string; parameter_count: number }>("comms_templates", { connection_id: connectionId, name, language }, { limit: 1 });
  return t && t.status === "APPROVED" && t.parameter_count === params ? t : null;
}

// ---------------------------------------------------------------- policy

export const windowOpen = (contact: Pick<Contact, "last_inbound_at"> | null, at = Date.now()) =>
  Boolean(contact?.last_inbound_at && at - new Date(contact.last_inbound_at).getTime() < SERVICE_WINDOW_MS);

export const SUPPRESSION_COPY: Record<string, string> = {
  connection_not_active: "WhatsApp is not connected for this business.",
  contact_not_connected: "This worker is not connected on WhatsApp yet.",
  contact_not_verified: "This WhatsApp contact has not been linked to the worker.",
  no_consent: "The worker has not agreed to receive WhatsApp updates.",
  opted_out: "The worker turned off WhatsApp updates (STOP).",
  automation_off: "This automation is turned off.",
  template_required: "Outside WhatsApp's 24-hour window and no approved template is set for this automation.",
  window_closed: "WhatsApp only allows free replies within 24 hours of the contact's last message.",
  before_connection: "Recorded before WhatsApp was connected.",
};

/**
 * Whether a message may be queued. Window/template is re-checked at send time.
 * Business-initiated automations need a verified contact who opted in;
 * replies to the contact need an open service window.
 */
export function precheck(p: { connection: Connection | null; contact: Contact | null; purpose: OutboxPurpose; rule: Rule | null }): string | null {
  // Checked again at delivery, including work queued before the switch was disabled.
  if ((p.purpose === "automation" || p.purpose === "acknowledgment") && !automationsAllowed()) return "automation_off";
  if (!p.connection || p.connection.status !== "active") return "connection_not_active";
  if (!p.contact) return "contact_not_connected";
  if (p.purpose === "opt_out_confirmation") return windowOpen(p.contact) ? null : "window_closed";
  if (p.contact.match_status !== "verified") return "contact_not_verified";
  if (p.contact.consent_status === "opted_out") return "opted_out";
  if (p.purpose === "automation") {
    if (!p.rule?.enabled) return "automation_off";
    if (p.contact.consent_status !== "opted_in") return "no_consent";
    return null;
  }
  if (p.purpose === "acknowledgment" && !p.rule?.enabled) return "automation_off";
  return windowOpen(p.contact) ? null : "window_closed";
}

// ---------------------------------------------------------------- contacts and conversations

export async function verifiedContactForParty(db: CommsDB, group: string, partyId: string): Promise<Contact | null> {
  const [c] = await db.select<Contact>("comms_contacts", { business_group_id: group, party_id: partyId, match_status: "verified" }, { limit: 1 });
  return c ?? null;
}

export async function ensureConversation(db: CommsDB, group: string, contactId: string, module: Module = "general"): Promise<Conversation> {
  const [existing] = await db.select<Conversation>("comms_conversations", { contact_id: contactId }, { limit: 1 });
  if (existing) {
    if (existing.business_group_id !== group) throw new CommsError("Conversation belongs to another business.", 500);
    if (existing.module === "general" && module !== "general") {
      await db.update("comms_conversations", { id: existing.id }, { module });
      existing.module = module;
    }
    return existing;
  }
  await db.insert("comms_conversations", { business_group_id: group, contact_id: contactId, module }, { onConflict: ["contact_id"], ignoreDuplicates: true });
  const [row] = await db.select<Conversation>("comms_conversations", { contact_id: contactId }, { limit: 1 });
  return row;
}

export async function touchConversation(db: CommsDB, id: string, p: { at: string; preview: string; direction: "inbound" | "outbound"; unread?: number; needsAction?: boolean; reason?: string | null }) {
  await db.rpcValue("comms_touch_conversation", {
    p_id: id, p_at: p.at, p_preview: p.preview, p_direction: p.direction, p_unread: p.unread ?? 0,
    p_needs_action: Boolean(p.needsAction), p_reason: p.reason ?? null,
  });
}

export async function linkRecord(db: CommsDB, group: string, p: { conversationId: string | null; messageId?: string | null; recordType: "production_job"; recordId: string; reference: string | null; relation: string; dedupeKey: string }) {
  await db.insert("comms_record_links", {
    business_group_id: group,
    conversation_id: p.conversationId,
    message_id: p.messageId ?? null,
    record_type: p.recordType,
    record_id: p.recordId,
    reference: p.reference,
    relation: p.relation,
    dedupe_key: p.dedupeKey,
  }, { onConflict: ["dedupe_key"], ignoreDuplicates: true });
}

// ---------------------------------------------------------------- outbound

export const previewOf = (spec: OutboundSpec) => spec.body.replace(/\s+/g, " ").slice(0, 240);

/**
 * Durable intent to send. Idempotent on `dedupeKey`: the same business event
 * or user action never produces a second message. Returns the outbox row.
 */
export async function enqueue(db: CommsDB, p: {
  group: string;
  connection: Connection | null;
  contact: Contact | null;
  conversation: Conversation | null;
  partyId?: string | null;
  purpose: OutboxPurpose;
  rule: Rule | null;
  ruleKey?: RuleKey | null;
  spec: OutboundSpec;
  dedupeKey: string;
  record?: { type: "production_job"; id: string; reference: string | null };
  createdBy?: string | null;
  suppress?: string | null;
}): Promise<OutboxRow> {
  const reason = p.suppress ?? precheck({ connection: p.connection, contact: p.contact, purpose: p.purpose, rule: p.rule });
  const id = randomUUID();
  const [inserted] = await db.insert<OutboxRow>("comms_outbox", {
    id,
    business_group_id: p.group,
    connection_id: p.connection?.id ?? null,
    contact_id: p.contact?.id ?? null,
    conversation_id: p.conversation?.id ?? null,
    party_id: p.partyId ?? p.contact?.party_id ?? null,
    rule_key: p.ruleKey ?? null,
    purpose: p.purpose,
    dedupe_key: p.dedupeKey,
    record_type: p.record?.type ?? null,
    record_id: p.record?.id ?? null,
    record_reference: p.record?.reference ?? null,
    spec: p.spec,
    status: reason ? "suppressed" : "ready",
    reason,
    created_by: p.createdBy && /^[0-9a-f-]{36}$/.test(p.createdBy) ? p.createdBy : null,
  }, { onConflict: ["dedupe_key"], ignoreDuplicates: true });
  if (!inserted) {
    const [existing] = await db.select<OutboxRow>("comms_outbox", { dedupe_key: p.dedupeKey }, { limit: 1 });
    return existing;
  }
  if (p.conversation) await ensureOutboundMessage(db, inserted);
  return inserted;
}

/** The conversation message for an outbox row (created once). */
export async function ensureOutboundMessage(db: CommsDB, row: OutboxRow) {
  if (row.message_id || !row.conversation_id) return row.message_id;
  const spec = row.spec;
  const [msg] = await db.insert<{ id: string; created_at: string }>("comms_messages", {
    business_group_id: row.business_group_id,
    conversation_id: row.conversation_id,
    connection_id: row.connection_id,
    direction: "outbound",
    kind: spec.kind === "template" ? "template" : spec.kind === "buttons" || spec.kind === "list" ? "interactive" : "text",
    body: spec.body,
    payload: { purpose: row.purpose, outboxId: row.id, ...(spec.kind === "buttons" ? { buttons: spec.buttons } : spec.kind === "list" ? { rows: spec.rows } : {}) },
    status: row.status === "suppressed" ? "suppressed" : "queued",
    status_detail: row.reason,
    rule_key: row.rule_key,
    sent_by: row.purpose === "reply" ? (row as any).created_by ?? null : null,
  });
  await db.update("comms_outbox", { id: row.id }, { message_id: msg.id });
  row.message_id = msg.id;
  if (row.status !== "suppressed") {
    await touchConversation(db, row.conversation_id, { at: msg.created_at, preview: previewOf(spec), direction: "outbound" });
  }
  return msg.id;
}

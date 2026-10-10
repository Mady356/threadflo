import { randomUUID } from "crypto";
import { approvedTemplate, ensureConversation, ensureOutboundMessage, nowIso, precheck, ruleFor, verifiedContactForParty, windowOpen } from "./core";
import type { CommsDB } from "./db";
import { processInboundMessage } from "./inbound";
import { providerFor } from "./providers";
import type { InboundEvent } from "./providers/types";
import type { Connection, Contact, MessageStatus, OutboundSpec, OutboxRow } from "./types";

/**
 * Durable execution: webhook receipts in, outbox out. Both are claimed with
 * row leases (SKIP LOCKED) so several workers and `after()` calls can run
 * side by side without double processing.
 */

const BACKOFF_SECONDS = [30, 120, 600, 1800, 3600];

// ---------------------------------------------------------------- webhook ingestion

const eventKey = (provider: string, ev: InboundEvent) =>
  ev.kind === "message" ? `${provider}:${ev.senderId}:msg:${ev.providerMessageId}`
  : ev.kind === "status" ? `${provider}:${ev.senderId}:status:${ev.providerMessageId}:${ev.status}`
  : null;

/**
 * Stores accepted events durably. The HTTP handler acknowledges the provider
 * only after this returns; interpretation happens later in the worker.
 */
export async function recordWebhookEvents(db: CommsDB, provider: Connection["provider"], events: InboundEvent[]) {
  let stored = 0, duplicates = 0, ignored = 0;
  const connections = new Map<string, Connection | null>();
  for (const ev of events) {
    const key = eventKey(provider, ev);
    if (!key) {
      ignored++;
      continue;
    }
    const sender = (ev as { senderId: string }).senderId;
    if (!connections.has(sender)) {
      const [c] = await db.select<Connection>("comms_connections", { provider, sender_id: sender }, { limit: 1 });
      connections.set(sender, c ?? null);
    }
    const connection = connections.get(sender) ?? null;
    const rows = await db.insert("comms_webhook_receipts", {
      provider,
      sender_id: sender,
      connection_id: connection?.id ?? null,
      event_key: key,
      kind: ev.kind,
      payload: ev,
      // An event for a number no business owns is kept for support but never processed.
      status: connection ? "pending" : "ignored",
      result: connection ? null : "unknown_receiving_number",
    }, { onConflict: ["event_key"], ignoreDuplicates: true });
    if (rows.length) stored++;
    else duplicates++;
  }
  return { stored, duplicates, ignored };
}

export async function processWebhookReceipts(db: CommsDB, workerId: string, limit = 25) {
  const receipts = await db.rpcRows<{ id: string; connection_id: string | null; kind: string; payload: InboundEvent; attempts: number }>("comms_claim_webhook_receipts", { p_worker: workerId, p_limit: limit, p_lease_seconds: 60 });
  let processed = 0;
  for (const r of receipts) {
    try {
      const [connection] = r.connection_id ? await db.select<Connection>("comms_connections", { id: r.connection_id }, { limit: 1 }) : [];
      if (!connection || connection.status === "disabled") {
        await finishReceipt(db, r.id, "ignored", "connection_unavailable");
        continue;
      }
      const ev = r.payload;
      const result = ev.kind === "message" ? await processInboundMessage(db, connection, ev)
        : ev.kind === "status" ? await applyStatus(db, connection, ev)
        : "unsupported";
      if (result === "status_unmatched" && r.attempts < 5) {
        // The send response may not be stored yet; look again shortly.
        await db.update("comms_webhook_receipts", { id: r.id }, { status: "pending", next_attempt_at: new Date(Date.now() + 15000 * r.attempts).toISOString(), lease_owner: null, result });
        continue;
      }
      await finishReceipt(db, r.id, result === "status_unmatched" ? "ignored" : "processed", result);
      processed++;
    } catch (e) {
      const message = (e as Error).message?.slice(0, 300) || "error";
      console.error("[communications] receipt failed", { receipt: r.id, error: message });
      await db.update("comms_webhook_receipts", { id: r.id }, r.attempts >= 5
        ? { status: "failed", error: message, lease_owner: null }
        : { status: "pending", error: message, lease_owner: null, next_attempt_at: new Date(Date.now() + 1000 * BACKOFF_SECONDS[Math.min(r.attempts, 4)]).toISOString() });
    }
  }
  return processed;
}

async function finishReceipt(db: CommsDB, id: string, status: "processed" | "ignored", result: string) {
  await db.update("comms_webhook_receipts", { id }, { status, result, processed_at: nowIso(), lease_owner: null });
}

// ---------------------------------------------------------------- delivery status

const RANK: Record<MessageStatus, number> = { received: 0, suppressed: 0, queued: 1, uncertain: 1, submitted: 2, sent: 3, delivered: 4, read: 5, failed: 6 };

export async function applyStatus(db: CommsDB, connection: Connection, ev: Extract<InboundEvent, { kind: "status" }>): Promise<string> {
  let [message] = await db.select<{ id: string; status: MessageStatus; conversation_id: string }>("comms_messages", { connection_id: connection.id, provider_message_id: ev.providerMessageId }, { limit: 1 });
  if (!message && ev.callbackData && /^[0-9a-f-]{36}$/.test(ev.callbackData)) {
    // Reconcile an uncertain/in-flight send through the opaque id we attached.
    const [row] = await db.select<OutboxRow>("comms_outbox", { id: ev.callbackData, business_group_id: connection.business_group_id }, { limit: 1 });
    if (row?.message_id) {
      await db.update("comms_messages", { id: row.message_id }, { provider_message_id: ev.providerMessageId });
      await db.update("comms_outbox", { id: row.id }, { provider_message_id: ev.providerMessageId, ...(row.status === "uncertain" || row.status === "submitting" ? { status: "submitted", reason: "reconciled_from_status_callback", resolved_at: nowIso() } : {}), updated_at: nowIso() });
      [message] = await db.select("comms_messages", { id: row.message_id }, { limit: 1 });
    }
  }
  if (!message) return "status_unmatched";
  const next: MessageStatus = ev.status === "played" ? "read" : ev.status;
  const advance = next === "failed" ? RANK[message.status] < RANK.delivered : RANK[next] > RANK[message.status];
  if (!advance) return "status_stale";
  await db.update("comms_messages", { id: message.id }, {
    status: next,
    status_updated_at: ev.timestamp,
    ...(ev.pricingCategory ? { pricing_category: ev.pricingCategory } : {}),
    ...(next === "failed" ? { error_code: ev.errors[0]?.code || null, status_detail: ev.errors[0]?.title || "Delivery failed" } : {}),
  });
  if (next === "failed") {
    await db.update("comms_outbox", { message_id: message.id }, { status: "failed", last_error_code: ev.errors[0]?.code || null, last_error: ev.errors[0]?.title || "Delivery failed", updated_at: nowIso() });
  }
  return `status_${next}`;
}

// ---------------------------------------------------------------- outbox

/** Final, send-time decision between free text and an approved template. */
async function resolveSpec(db: CommsDB, row: OutboxRow, connection: Connection, contact: Contact): Promise<{ spec: OutboundSpec } | { reason: string }> {
  const spec = row.spec;
  if (spec.kind !== "auto") return windowOpen(contact) ? { spec } : { reason: "window_closed" };
  if (windowOpen(contact)) return { spec: { kind: "text", body: spec.body } };
  const rule = await ruleFor(db, row.business_group_id, spec.rule);
  const t = rule ? await approvedTemplate(db, connection.id, rule.template_name, rule.template_language, spec.params.length) : null;
  if (!t || !rule) return { reason: "template_required" };
  return { spec: { kind: "template", name: t.name, language: t.language, params: spec.params, body: spec.body } };
}

export async function sendDueOutbox(db: CommsDB, workerId: string, limit = 20) {
  const rows = await db.rpcRows<OutboxRow>("comms_claim_outbox", { p_worker: workerId, p_limit: limit, p_lease_seconds: 60 });
  for (const row of rows) {
    try {
      await sendOne(db, row);
    } catch (e) {
      // Our own failure before or after the provider call: we can't tell which, so don't resend.
      const message = (e as Error).message?.slice(0, 300) || "error";
      console.error("[communications] send failed", { outbox: row.id, error: message });
      await db.update("comms_outbox", { id: row.id }, { status: "uncertain", reason: "worker_error", last_error: message, lease_owner: null, updated_at: nowIso() });
    }
  }
  return rows.length;
}

async function settle(db: CommsDB, row: OutboxRow, patch: Record<string, unknown>, message: Record<string, unknown> | null) {
  await db.update("comms_outbox", { id: row.id }, { ...patch, lease_owner: null, lease_expires_at: null, updated_at: nowIso() });
  if (message && row.message_id) await db.update("comms_messages", { id: row.message_id }, { ...message, status_updated_at: nowIso() });
}

async function sendOne(db: CommsDB, row: OutboxRow) {
  const [connection] = row.connection_id ? await db.select<Connection>("comms_connections", { id: row.connection_id }, { limit: 1 }) : [];
  const [contact] = row.contact_id ? await db.select<Contact>("comms_contacts", { id: row.contact_id }, { limit: 1 }) : [];
  const rule = row.rule_key ? await ruleFor(db, row.business_group_id, row.rule_key) : null;
  await ensureOutboundMessage(db, row);
  // Consent, connection and rule may have changed since the intent was queued.
  const blocked = precheck({ connection: connection ?? null, contact: contact ?? null, purpose: row.purpose, rule });
  const resolved = blocked ? { reason: blocked } : await resolveSpec(db, row, connection!, contact!);
  if ("reason" in resolved) {
    await settle(db, row, { status: "suppressed", reason: resolved.reason }, { status: "suppressed", status_detail: resolved.reason });
    return;
  }
  const result = await providerFor(connection!).send(connection!, { phone: contact!.wa_phone, userId: contact!.wa_user_id }, resolved.spec, { callbackData: row.id });
  if (result.ok) {
    await settle(db, row, { status: "submitted", provider_message_id: result.providerMessageId, reason: null, last_error: null, last_error_code: null }, {
      provider_message_id: result.providerMessageId,
      status: "submitted",
      kind: resolved.spec.kind === "template" ? "template" : resolved.spec.kind === "text" ? "text" : "interactive",
      template_name: resolved.spec.kind === "template" ? resolved.spec.name : null,
      template_language: resolved.spec.kind === "template" ? resolved.spec.language : null,
      status_detail: null,
    });
    return;
  }
  if (result.failure === "transient" && row.attempts < row.max_attempts) {
    const delay = result.retryAfterSeconds ?? BACKOFF_SECONDS[Math.min(row.attempts - 1, BACKOFF_SECONDS.length - 1)];
    await settle(db, row, { status: "ready", next_attempt_at: new Date(Date.now() + delay * 1000).toISOString(), last_error_code: result.code, last_error: result.title }, { status: "queued", status_detail: `retrying: ${result.code}` });
    return;
  }
  if (result.failure === "uncertain") {
    await settle(db, row, { status: "uncertain", reason: result.code, last_error_code: result.code, last_error: result.title }, { status: "uncertain", status_detail: result.title, error_code: result.code });
    return;
  }
  await settle(db, row, { status: "failed", reason: result.code, last_error_code: result.code, last_error: result.title }, { status: "failed", status_detail: result.title, error_code: result.code });
  if (row.rule_key) await db.update("comms_automation_rules", { business_group_id: row.business_group_id, rule_key: row.rule_key }, { last_error: `${result.code}: ${result.title}`.slice(0, 300), last_error_at: nowIso() });
}

/** Explicit, audited resend of a failed or uncertain message (a new intent; the old one is resolved). */
export async function resendOutbox(db: CommsDB, group: string, outboxId: string, actor: string) {
  const [row] = await db.select<OutboxRow>("comms_outbox", { id: outboxId, business_group_id: group }, { limit: 1 });
  if (!row || !["failed", "uncertain", "suppressed"].includes(row.status) || row.resolved_at) return null;
  const at = nowIso();
  // The worker may have been connected since this was first suppressed.
  const contact = row.party_id ? await verifiedContactForParty(db, group, row.party_id) : null;
  const conversation = contact ? await ensureConversation(db, group, contact.id, row.record_type === "production_job" ? "production" : "general") : null;
  const [connection] = await db.select<Connection>("comms_connections", { business_group_id: group, status: "active" }, { limit: 1 });
  await db.update("comms_outbox", { id: row.id }, { resolved_at: at, resolved_by: /^[0-9a-f-]{36}$/.test(actor) ? actor : null, updated_at: at });
  const [fresh] = await db.insert<OutboxRow>("comms_outbox", {
    id: randomUUID(),
    business_group_id: row.business_group_id,
    connection_id: connection?.id ?? row.connection_id,
    contact_id: contact?.id ?? row.contact_id,
    conversation_id: conversation?.id ?? row.conversation_id,
    party_id: row.party_id,
    rule_key: row.rule_key,
    purpose: row.purpose,
    dedupe_key: `${row.dedupe_key}:resend:${row.id}`,
    record_type: row.record_type,
    record_id: row.record_id,
    record_reference: row.record_reference,
    spec: row.spec,
    status: "ready",
    created_by: /^[0-9a-f-]{36}$/.test(actor) ? actor : null,
  }, { onConflict: ["dedupe_key"], ignoreDuplicates: true });
  if (fresh?.conversation_id) await ensureOutboundMessage(db, fresh);
  return fresh ?? null;
}

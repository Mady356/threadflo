import { COPY, MENU_BUTTON, qty } from "./copy";
import {
  audit, enqueue, ensureConversation, linkRecord, nowIso, ruleFor, touchConversation, WORKER_PARTY_TYPES,
} from "./core";
import type { CommsDB } from "./db";
import { choiceId, interpretChoice, interpretText, type Interpretation } from "./parse";
import { normalisePhone } from "./phone";
import { eligibleJobs, type EligibleJob } from "./production";
import type { InboundEvent } from "./providers/types";
import type { Connection, Contact, Conversation, Declaration } from "./types";

/**
 * Inbound messages. The receiving business number decides the tenant; the
 * sender's identity is resolved only within that tenant. Private job and
 * payment information is used only for contacts the shop has verified.
 */

type MessageEvent = Extract<InboundEvent, { kind: "message" }>;

// ---------------------------------------------------------------- contacts

async function upsertContact(db: CommsDB, group: string, from: MessageEvent["from"], at: string): Promise<Contact> {
  const phone = normalisePhone(from.phone ? `+${from.phone.replace(/^\+/, "")}` : null);
  const userId = from.userId;
  let contact: Contact | undefined;
  if (userId) [contact] = await db.select<Contact>("comms_contacts", { business_group_id: group, wa_user_id: userId }, { limit: 1 });
  if (!contact && phone) [contact] = await db.select<Contact>("comms_contacts", { business_group_id: group, wa_phone: phone }, { limit: 1 });
  if (!contact) {
    await db.insert("comms_contacts", { business_group_id: group, wa_phone: phone, wa_user_id: userId, profile_name: from.profileName, last_inbound_at: at }, { onConflict: userId ? ["business_group_id", "wa_user_id"] : ["business_group_id", "wa_phone"], ignoreDuplicates: true });
    [contact] = userId
      ? await db.select<Contact>("comms_contacts", { business_group_id: group, wa_user_id: userId }, { limit: 1 })
      : await db.select<Contact>("comms_contacts", { business_group_id: group, wa_phone: phone! }, { limit: 1 });
    if (!contact) throw Error("contact_upsert_failed");
    return contact;
  }
  const patch: Record<string, unknown> = { updated_at: nowIso() };
  if (userId && !contact.wa_user_id) patch.wa_user_id = userId;
  if (phone && !contact.wa_phone) patch.wa_phone = phone;
  if (from.profileName) patch.profile_name = from.profileName;
  if (!contact.last_inbound_at || contact.last_inbound_at < at) patch.last_inbound_at = at;
  const [updated] = await db.update<Contact>("comms_contacts", { id: contact.id }, patch);
  return updated || contact;
}

/** Suggests (never confirms) a master record with exactly this phone number. */
async function suggestMatch(db: CommsDB, group: string, contact: Contact) {
  if (contact.match_status !== "unknown" || !contact.wa_phone) return contact;
  const parties = await db.select<{ id: string; phone: string | null; party_type: string | null }>("external_parties", { business_group_id: group }, { columns: "id,phone,party_type", limit: 5000 });
  const matches = parties.filter((p) => normalisePhone(p.phone) === contact.wa_phone);
  const note = matches.length > 1 ? `${matches.length} contacts share this number` : null;
  const [updated] = await db.update<Contact>("comms_contacts", { id: contact.id }, {
    match_status: matches.length === 1 ? "suggested" : "unknown",
    suggested_party_id: matches.length === 1 ? matches[0].id : null,
    party_kind: matches.length === 1 ? (WORKER_PARTY_TYPES.includes(matches[0].party_type || "") ? "job_worker" : matches[0].party_type === "supplier" ? "supplier" : matches[0].party_type === "customer" ? "customer" : "other") : null,
    match_note: note,
    updated_at: nowIso(),
  });
  return updated || contact;
}

// ---------------------------------------------------------------- receipt entry point

export async function processInboundMessage(db: CommsDB, connection: Connection, ev: MessageEvent): Promise<string> {
  const group = connection.business_group_id;
  let contact = await upsertContact(db, group, ev.from, ev.timestamp);
  const conversation = await ensureConversation(db, group, contact.id, contact.party_kind === "job_worker" ? "production" : "general");
  const m = ev.message;
  const body = m.type === "text" ? m.text : m.type === "interactive" ? m.title : m.type === "button" ? m.text : m.type === "media" ? m.caption : null;
  const [message] = await db.insert<{ id: string; created_at: string }>("comms_messages", {
    business_group_id: group,
    conversation_id: conversation.id,
    connection_id: connection.id,
    direction: "inbound",
    kind: m.type === "text" ? "text" : m.type === "interactive" ? "interactive" : m.type === "button" ? "button" : m.type === "media" ? "media" : "unsupported",
    body: body ? body.slice(0, 4096) : null,
    payload: { type: m.type, ...(m.type === "interactive" ? { replyId: m.replyId } : m.type === "button" ? { replyId: m.payload } : m.type === "media" ? { mediaType: m.mediaType } : m.type === "unsupported" ? { providerType: m.providerType } : {}), context: ev.contextMessageId },
    provider_message_id: ev.providerMessageId,
    status: "received",
    provider_timestamp: ev.timestamp,
  }, { onConflict: ["connection_id", "provider_message_id"], ignoreDuplicates: true });
  // Same provider message delivered twice: recorded and interpreted once.
  if (!message) return "duplicate";

  const preview = body || (m.type === "media" ? `${m.mediaType} received` : "Unsupported message");
  await touchConversation(db, conversation.id, { at: ev.timestamp, preview, direction: "inbound", unread: 1 });

  const interpretation: Interpretation = m.type === "text" ? interpretText(m.text)
    : m.type === "interactive" ? interpretChoice(m.replyId)
    : m.type === "button" ? interpretChoice(m.payload)
    : { kind: "unrecognised", rule: `type:${m.type}` };

  if (interpretation.kind === "opt_out" || interpretation.kind === "opt_in") {
    await setConsentFromUser(db, contact, conversation, connection, interpretation.kind, message.id);
    return interpretation.kind;
  }

  if (contact.match_status !== "verified") {
    contact = await suggestMatch(db, group, contact);
    await markMessage(db, message.id, { status: "awaiting_contact", interpretation });
    await flag(db, conversation, "link_contact");
    return "awaiting_contact";
  }
  return interpretForVerified(db, { connection, contact, conversation, messageId: message.id, interpretation, body });
}

async function markMessage(db: CommsDB, messageId: string, interpretation: Record<string, unknown>) {
  const [m] = await db.select<{ payload: Record<string, unknown> }>("comms_messages", { id: messageId }, { columns: "payload", limit: 1 });
  await db.update("comms_messages", { id: messageId }, { payload: { ...(m?.payload || {}), interpretation } });
}

async function flag(db: CommsDB, conversation: Conversation, reason: string) {
  await db.update("comms_conversations", { id: conversation.id }, { needs_action: true, action_reason: reason, updated_at: nowIso() });
}

async function setConsentFromUser(db: CommsDB, contact: Contact, conversation: Conversation, connection: Connection, kind: "opt_out" | "opt_in", messageId: string) {
  const at = nowIso();
  await db.update("comms_contacts", { id: contact.id }, {
    consent_status: kind === "opt_out" ? "opted_out" : "opted_in",
    consent_source: kind === "opt_out" ? "user_stop_keyword" : "user_start_keyword",
    consent_at: at,
    updated_at: at,
  });
  await markMessage(db, messageId, { status: kind });
  await audit(db, contact.business_group_id, null, kind === "opt_out" ? "contact.opted_out" : "contact.opted_in", { type: "contact", id: contact.id }, { source: "whatsapp_keyword" });
  const fresh = { ...contact, consent_status: kind === "opt_out" ? "opted_out" : "opted_in", last_inbound_at: at } as Contact;
  await enqueue(db, {
    group: contact.business_group_id, connection, contact: fresh, conversation, purpose: "opt_out_confirmation", rule: null,
    spec: { kind: "text", body: kind === "opt_out" ? COPY.en.optedOut : COPY.en.optedIn },
    dedupeKey: `consent:${messageId}`,
  });
}

// ---------------------------------------------------------------- interpretation for verified contacts

type Ctx = { connection: Connection; contact: Contact; conversation: Conversation; messageId: string; interpretation: Interpretation; body: string | null };

export async function interpretForVerified(db: CommsDB, ctx: Ctx): Promise<string> {
  const { interpretation: i } = ctx;
  if (i.kind === "choice") return resolveChoice(db, ctx, i);
  if (i.kind !== "ready") {
    await markMessage(db, ctx.messageId, { status: "for_person", rule: i.rule });
    await flag(db, ctx.conversation, "message");
    return "for_person";
  }
  const group = ctx.contact.business_group_id;
  const partyId = ctx.contact.party_id!;
  // A new statement replaces any unanswered question from this worker.
  await db.update("comms_declarations", { conversation_id: ctx.conversation.id, status: { in: ["needs_job", "needs_scope"] } }, { status: "cancelled", updated_at: nowIso() });

  const jobs = await eligibleJobs(db, group, partyId);
  const base = {
    business_group_id: group,
    kind: "ready_for_pickup",
    contact_id: ctx.contact.id,
    party_id: partyId,
    conversation_id: ctx.conversation.id,
    source_message_id: ctx.messageId,
    declared_quantity: i.quantity,
    scope: i.all ? "all_remaining" : i.scope,
    interpretation: { parser: "deterministic_v1", rule: i.rule, all: i.all, note: i.note },
  };
  if (!jobs.length) {
    const [d] = await db.insert<Declaration>("comms_declarations", { ...base, status: "rejected", interpretation: { ...base.interpretation, reason: "no_open_job" } }, { onConflict: ["source_message_id"], ignoreDuplicates: true });
    await markMessage(db, ctx.messageId, { status: "no_open_job", declarationId: d?.id });
    await flag(db, ctx.conversation, "no_open_job");
    await reply(db, ctx, "acknowledgment", COPY.en.noOpenJob, `ack:${ctx.messageId}`);
    return "no_open_job";
  }
  if (jobs.length > 1) {
    const options = jobs.slice(0, 10).map((j) => ({ jobId: j.id, reference: j.reference, title: j.title, item: j.outputs[0]?.name || "", pending: j.pending, unit: j.unit || "pcs" }));
    const [d] = await db.insert<Declaration>("comms_declarations", { ...base, status: "needs_job", options }, { onConflict: ["source_message_id"], ignoreDuplicates: true });
    if (!d) return "duplicate";
    await markMessage(db, ctx.messageId, { status: "needs_job", declarationId: d.id });
    await flag(db, ctx.conversation, "needs_job");
    const question = COPY.en.whichJob({ quantity: i.quantity, all: i.all, options });
    const spec = options.length <= 3
      ? { kind: "buttons" as const, body: question, buttons: options.map((o, n) => ({ id: choiceId.job(d.id, o.jobId), title: COPY.en.jobChoice(o, n).title })) }
      : { kind: "list" as const, body: question, button: MENU_BUTTON.en, rows: options.map((o, n) => ({ id: choiceId.job(d.id, o.jobId), ...COPY.en.jobChoice(o, n) })) };
    await sendClarification(db, ctx, spec, `clarify:job:${d.id}`);
    return "needs_job";
  }
  const [d] = await db.insert<Declaration>("comms_declarations", { ...base, status: "needs_job", options: [] }, { onConflict: ["source_message_id"], ignoreDuplicates: true });
  if (!d) return "duplicate";
  return resolveForJob(db, ctx, d, jobs[0]);
}

async function resolveChoice(db: CommsDB, ctx: Ctx, i: Extract<Interpretation, { kind: "choice" }>) {
  const [d] = await db.select<Declaration>("comms_declarations", { id: i.declarationId, business_group_id: ctx.contact.business_group_id, conversation_id: ctx.conversation.id }, { limit: 1 });
  const fresh = d && Date.now() - new Date(d.created_at).getTime() < 24 * 3600 * 1000;
  if (!d || !fresh || (i.action === "job" && d.status !== "needs_job") || (i.action === "scope" && d.status !== "needs_scope")) {
    await markMessage(db, ctx.messageId, { status: "stale_choice" });
    await flag(db, ctx.conversation, "message");
    return "stale_choice";
  }
  const jobs = await eligibleJobs(db, ctx.contact.business_group_id, ctx.contact.party_id!);
  if (i.action === "job") {
    const job = jobs.find((j) => j.id === i.jobId);
    if (!job || !d.options.some((o) => o.jobId === i.jobId)) {
      await markMessage(db, ctx.messageId, { status: "stale_choice" });
      await flag(db, ctx.conversation, "message");
      return "stale_choice";
    }
    await markMessage(db, ctx.messageId, { status: "job_chosen", declarationId: d.id });
    return resolveForJob(db, { ...ctx, messageId: d.source_message_id }, d, job, ctx.messageId);
  }
  const job = jobs.find((j) => j.id === d.job_id);
  if (!job) {
    await markMessage(db, ctx.messageId, { status: "stale_choice" });
    return "stale_choice";
  }
  await markMessage(db, ctx.messageId, { status: "scope_chosen", declarationId: d.id });
  return resolveForJob(db, { ...ctx, messageId: d.source_message_id }, { ...d, scope: i.scope }, job, ctx.messageId);
}

/** Applies Production's authoritative quantities to a declaration for one job. */
async function resolveForJob(db: CommsDB, ctx: Ctx, d: Declaration, job: EligibleJob, replyToMessageId?: string): Promise<string> {
  const at = nowIso();
  const unit = job.unit;
  const R = job.openReady;
  const patchBase = { job_id: job.id, job_reference: job.reference, unit, previously_reported: R, updated_at: at, output_id: job.outputs.length === 1 ? job.outputs[0].id : null };
  const ackKey = `ack:${replyToMessageId || ctx.messageId}`;
  const reject = async (reason: string, text: string | null) => {
    await db.update("comms_declarations", { id: d.id }, { ...patchBase, status: "rejected", interpretation: { ...d.interpretation, reason } });
    await flag(db, ctx.conversation, reason);
    // A correction request is part of handling the message, so it doesn't depend on the optional acknowledgment.
    if (text) await reply(db, ctx, "clarification", text, ackKey);
    return reason;
  };
  // Pieces in different units (e.g. kurtas and dupattas by metre) can't share one number.
  if (!unit) return reject("mixed_units", null);
  const all = d.scope === "all_remaining";
  const q = all ? job.pending : Number(d.declared_quantity);
  if (!all && q > job.pending) return reject("exceeds_outstanding", COPY.en.tooMany({ quantity: q, pending: job.pending, unit, reference: job.reference }));

  let scope = all ? "total" : d.scope;
  if (scope === "unspecified") {
    if (R === 0) scope = "additional";
    else if (q + R > job.pending) scope = "total"; // "more" is impossible; read as a total
    else {
      // Both readings possible: ask rather than guess or double count.
      await db.update("comms_declarations", { id: d.id }, { ...patchBase, status: "needs_scope" });
      await flag(db, ctx.conversation, "needs_scope");
      await sendClarification(db, ctx, {
        kind: "buttons",
        body: COPY.en.scopeQuestion({ quantity: q, previous: R, unit, reference: job.reference }),
        buttons: [
          { id: choiceId.scope(d.id, "total"), title: COPY.en.scopeTotal(q).slice(0, 20) },
          { id: choiceId.scope(d.id, "more"), title: COPY.en.scopeMore(q, q + R).slice(0, 20) },
        ],
      }, `clarify:scope:${d.id}`);
      return "needs_scope";
    }
  }
  if (scope === "additional" && q + R > job.pending) {
    return reject("exceeds_outstanding", COPY.en.tooMany({ quantity: q, pending: Math.max(0, job.pending - R), unit, reference: job.reference }));
  }
  const net = scope === "total" ? q - R : q;
  if (net <= 0) {
    await db.update("comms_declarations", { id: d.id }, { ...patchBase, status: "rejected", scope, interpretation: { ...d.interpretation, reason: "already_reported" } });
    await reply(db, ctx, "acknowledgment", COPY.en.alreadyReported({ total: R, unit, reference: job.reference }), ackKey);
    return "already_reported";
  }

  await db.update("comms_declarations", { id: d.id }, { ...patchBase, status: "confirmed", scope, quantity: net, confirmed_at: at });
  await markMessage(db, ctx.messageId, { status: "ready_confirmed", declarationId: d.id });
  await linkRecord(db, ctx.contact.business_group_id, { conversationId: ctx.conversation.id, messageId: ctx.messageId, recordType: "production_job", recordId: job.id, reference: job.reference, relation: "ready_declared", dedupeKey: `link:ready:${d.id}` });
  await db.update("comms_conversations", { id: ctx.conversation.id }, { needs_action: true, action_reason: "ready_declared", module: "production", updated_at: at });
  await touchConversation(db, ctx.conversation.id, { at, preview: `${qty(net, unit)} reported ready · ${job.reference}`, direction: "inbound" });
  const shop = (await db.select<{ name: string }>("business_groups", { id: ctx.contact.business_group_id }, { columns: "name", limit: 1 }))[0]?.name || "The shop";
  await reply(db, ctx, "acknowledgment", COPY.en.readyAck({ quantity: net, unit, reference: job.reference, shop, total: R + net }), ackKey);
  return "ready_confirmed";
}

async function reply(db: CommsDB, ctx: Ctx, purpose: "acknowledgment" | "clarification", body: string, dedupeKey: string) {
  const rule = purpose === "acknowledgment" ? await ruleFor(db, ctx.contact.business_group_id, "production.ready_declared") : null;
  await enqueue(db, {
    group: ctx.contact.business_group_id, connection: ctx.connection, contact: { ...ctx.contact, last_inbound_at: ctx.contact.last_inbound_at || nowIso() },
    conversation: ctx.conversation, purpose, rule, ruleKey: purpose === "acknowledgment" ? "production.ready_declared" : null, spec: { kind: "text", body }, dedupeKey,
  });
}

/** Clarifying questions are part of handling the worker's message, not an optional automation. */
async function sendClarification(db: CommsDB, ctx: Ctx, spec: { kind: "buttons"; body: string; buttons: { id: string; title: string }[] } | { kind: "list"; body: string; button: string; rows: { id: string; title: string; description?: string }[] }, dedupeKey: string) {
  await enqueue(db, {
    group: ctx.contact.business_group_id, connection: ctx.connection, contact: ctx.contact, conversation: ctx.conversation,
    purpose: "clarification", rule: null, spec, dedupeKey,
  });
}

/** Re-reads messages that arrived before the shop linked the contact. */
export async function reinterpretPending(db: CommsDB, connection: Connection, contact: Contact) {
  const [conversation] = await db.select<Conversation>("comms_conversations", { contact_id: contact.id }, { limit: 1 });
  if (!conversation) return 0;
  const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const msgs = await db.select<{ id: string; body: string | null; payload: any; kind: string }>("comms_messages", { conversation_id: conversation.id, direction: "inbound", created_at: { gte: since } }, { order: [["created_at", "asc"]], limit: 20 });
  const pending = msgs.filter((m) => m.payload?.interpretation?.status === "awaiting_contact");
  // Only the latest statement matters; earlier ones are superseded.
  const last = pending.at(-1);
  if (!last) return 0;
  for (const m of pending.slice(0, -1)) await markMessage(db, m.id, { status: "superseded" });
  const interpretation = last.kind === "text" ? interpretText(last.body || "") : interpretChoice(last.payload?.replyId || "");
  await interpretForVerified(db, { connection, contact, conversation, messageId: last.id, interpretation, body: last.body });
  return 1;
}

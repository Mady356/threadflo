import { randomUUID } from "crypto";
import { automationsAllowed } from "./automation-policy";
import { canAccessFunction } from "@/lib/function-access";
import { productionActor } from "@/lib/server/production-workspace";
import { qty, TEMPLATE_SUGGESTIONS } from "./copy";
import {
  audit, businessName, CommsError, currentConnection, enqueue, ensureConversation, nowIso, SUPPRESSION_COPY, windowOpen, WORKER_PARTY_TYPES,
} from "./core";
import { commsDB, type CommsDB } from "./db";
import { recordWebhookEvents, resendOutbox } from "./delivery";
import { reinterpretPending } from "./inbound";
import { normalisePhone, maskPhone, formatPhone } from "./phone";
import { localProviderAllowed, providerFor } from "./providers";
import { cloudEnv, cloudEnvStatus } from "./providers/cloud";
import type { InboundEvent } from "./providers/types";
import type { CommsActor, Connection, Contact, Conversation, Declaration, Message, OutboxRow, RuleKey } from "./types";
import { scheduleCommsWork } from "./worker";

/**
 * What the Communications screens and Production read and do. Every call is
 * scoped to the actor's business group and checked against their role.
 */

export async function commsActor(request: Request): Promise<CommsActor> {
  const a = await productionActor(request);
  const role = a.role as Parameters<typeof canAccessFunction>[0];
  return {
    userId: a.userId,
    businessId: a.businessId,
    businessGroupId: a.businessGroupId,
    role: a.role,
    canRead: canAccessFunction(role, "view_external_worker_ledger"),
    canAct: canAccessFunction(role, "assign_work_to_external_worker"),
    canManage: ["owner", "admin"].includes(a.role),
  };
}

const need = (ok: boolean, message = "You don't have access to this.") => {
  if (!ok) throw new CommsError(message, 403, "forbidden");
};

// ---------------------------------------------------------------- connection

export type ConnectionView = {
  state: "not_configured" | "local_test" | "meta_test" | "live" | "pending" | "error";
  label: string;
  detail: string | null;
  connectionId: string | null;
  displayPhone: string | null;
  verifiedName: string | null;
  lastCheckedAt: string | null;
};

export function connectionView(c: Connection | null): ConnectionView {
  if (!c) return { state: "not_configured", label: "WhatsApp connection not configured", detail: null, connectionId: null, displayPhone: null, verifiedName: null, lastCheckedAt: null };
  const base = { connectionId: c.id, displayPhone: c.display_phone, verifiedName: c.verified_name, lastCheckedAt: c.last_checked_at, detail: c.status_detail };
  if (c.status === "error") return { ...base, state: "error", label: "WhatsApp connection has a problem" };
  if (c.status === "pending") return { ...base, state: "pending", label: "WhatsApp connection being checked" };
  if (c.provider === "local_test") return { ...base, state: "local_test", label: "Local test provider · not WhatsApp" };
  if (c.mode === "meta_test") return { ...base, state: "meta_test", label: "WhatsApp connected · Meta test number" };
  return { ...base, state: "live", label: "WhatsApp connected" };
}

export async function commsStatus(actor: CommsActor, db = commsDB()) {
  need(actor.canRead);
  const [connection, name, [counts]] = await Promise.all([
    currentConnection(db, actor.businessGroupId),
    businessName(db, actor.businessGroupId),
    db.select<{ n: number }>("comms_conversations", { business_group_id: actor.businessGroupId, needs_action: true }, { columns: "id" }).then((r) => [{ n: r.length }]),
  ]);
  return {
    business: { name },
    connection: connectionView(connection),
    needsAction: counts.n,
    permissions: { canAct: actor.canAct, canManage: actor.canManage },
  };
}

export async function connectionSettings(actor: CommsActor, db = commsDB()) {
  need(actor.canRead);
  const connection = await currentConnection(db, actor.businessGroupId);
  const env = cloudEnvStatus();
  const cloudReady = env.accessToken && env.appSecret && env.verifyToken && env.phoneNumberId && env.businessGroupId;
  const templates = connection ? await db.select("comms_templates", { connection_id: connection.id }, { order: [["name", "asc"]] }) : [];
  const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString();
  const sent = await db.select<{ kind: string; status: string; pricing_category: string | null }>("comms_messages", { business_group_id: actor.businessGroupId, direction: "outbound", created_at: { gte: monthStart } }, { columns: "kind,status,pricing_category", limit: 10000 });
  return {
    connection: connectionView(connection),
    cloud: {
      env,
      // The Cloud number can only be registered for the business named in WHATSAPP_CLOUD_BUSINESS_GROUP_ID.
      available: Boolean(cloudReady && cloudEnv().businessGroupId === actor.businessGroupId),
      graphVersion: process.env.WHATSAPP_GRAPH_API_VERSION || "v24.0",
    },
    localAvailable: localProviderAllowed(),
    templates,
    usage: {
      month: monthStart.slice(0, 7),
      submitted: sent.filter((m) => !["suppressed", "queued", "failed"].includes(m.status)).length,
      templates: sent.filter((m) => m.kind === "template" && m.status !== "suppressed").length,
      byCategory: Object.entries(sent.reduce((acc, m) => (m.pricing_category ? { ...acc, [m.pricing_category]: (acc[m.pricing_category] || 0) + 1 } : acc), {} as Record<string, number>)).map(([category, count]) => ({ category, count })),
    },
    canManage: actor.canManage,
  };
}

async function ensureRules(db: CommsDB, group: string, connection: Connection) {
  const keys: RuleKey[] = ["production.job_issued", "production.ready_declared", "production.receipt_recorded"];
  for (const key of keys) {
    const suggestion = key === "production.ready_declared" ? null : TEMPLATE_SUGGESTIONS[key];
    await db.insert("comms_automation_rules", {
      business_group_id: group, rule_key: key, enabled: false,
      template_name: connection.provider === "local_test" ? suggestion?.name ?? null : null, template_language: "en",
    }, { onConflict: ["business_group_id", "rule_key"], ignoreDuplicates: true });
  }
}

async function syncTemplatesFor(db: CommsDB, connection: Connection) {
  const templates = await providerFor(connection).listTemplates(connection);
  for (const t of templates) {
    const row = { connection_id: connection.id, name: t.name, language: t.language, category: t.category, status: t.status, parameter_count: t.parameterCount, body_preview: t.bodyPreview, synced_at: nowIso() };
    const updated = await db.update("comms_templates", { connection_id: connection.id, name: t.name, language: t.language }, row);
    if (!updated.length) await db.insert("comms_templates", row, { onConflict: ["connection_id", "name", "language"], ignoreDuplicates: true });
  }
  return templates.length;
}

export async function connectionAction(actor: CommsActor, action: string, db = commsDB()) {
  need(actor.canManage, "Only the owner or an admin can change the WhatsApp connection.");
  const group = actor.businessGroupId;
  const current = await currentConnection(db, group);
  if (action === "use_local") {
    if (!localProviderAllowed()) throw new CommsError("The local test provider is only available in development.", 403);
    if (current) throw new CommsError("Disconnect the current connection first.", 409);
    const [connection] = await db.insert<Connection>("comms_connections", {
      business_group_id: group, provider: "local_test", mode: "local_test", status: "active", sender_id: `local-${group}`,
      display_phone: "Local test number", status_detail: "Messages stay on this computer.", last_checked_at: nowIso(), created_by: actor.userId,
    });
    await syncTemplatesFor(db, connection);
    await ensureRules(db, group, connection);
    await audit(db, group, actor.userId, "connection.local_test_enabled", { type: "connection", id: connection.id });
    return connectionView(connection);
  }
  if (action === "register_cloud") {
    const env = cloudEnv();
    if (!env.phoneNumberId || !env.accessToken || !env.appSecret || !env.verifyToken) throw new CommsError("WhatsApp Cloud API credentials are not configured on the server.", 409, "cloud_not_configured");
    if (env.businessGroupId !== group) throw new CommsError("This WhatsApp number is configured for a different business.", 403);
    if (current) throw new CommsError("Disconnect the current connection first.", 409);
    const [connection] = await db.insert<Connection>("comms_connections", {
      business_group_id: group, provider: "whatsapp_cloud", mode: env.mode, status: "pending", sender_id: env.phoneNumberId, waba_id: env.wabaId, created_by: actor.userId,
    });
    await audit(db, group, actor.userId, "connection.cloud_registered", { type: "connection", id: connection.id }, { mode: env.mode });
    return checkConnection(db, actor, connection);
  }
  if (!current) throw new CommsError("No WhatsApp connection is set up.", 404);
  if (action === "check") return checkConnection(db, actor, current);
  if (action === "sync_templates") {
    const n = await syncTemplatesFor(db, current);
    await audit(db, group, actor.userId, "connection.templates_synced", { type: "connection", id: current.id }, { count: n });
    return connectionView(current);
  }
  if (action === "disable") {
    const [c] = await db.update<Connection>("comms_connections", { id: current.id }, { status: "disabled", status_detail: "Disconnected by the business.", updated_at: nowIso() });
    await audit(db, group, actor.userId, "connection.disabled", { type: "connection", id: current.id });
    return connectionView(c.status === "disabled" ? null : c);
  }
  throw new CommsError("Unknown action.");
}

async function checkConnection(db: CommsDB, actor: CommsActor, connection: Connection) {
  const result = await providerFor(connection).checkConnection(connection);
  const [c] = await db.update<Connection>("comms_connections", { id: connection.id }, {
    status: result.ok ? "active" : "error",
    status_detail: result.detail,
    display_phone: result.displayPhone ?? connection.display_phone,
    verified_name: result.verifiedName ?? connection.verified_name,
    quality_rating: result.qualityRating ?? connection.quality_rating,
    last_checked_at: nowIso(),
    updated_at: nowIso(),
  });
  if (result.ok) {
    await syncTemplatesFor(db, c).catch(() => undefined);
    await ensureRules(db, actor.businessGroupId, c);
  }
  await audit(db, actor.businessGroupId, actor.userId, "connection.checked", { type: "connection", id: connection.id }, { ok: result.ok });
  return connectionView(c);
}

// ---------------------------------------------------------------- inbox

const PARTY_LABEL: Record<string, string> = { karigar: "Karigar", tailor: "Tailor", dyer: "Dyer", finisher: "Finisher", supplier: "Supplier", manufacturer: "Manufacturer", customer: "Customer" };

function actionText(row: any): string | null {
  const d = row.declaration;
  if (row.match_status === "suggested") return `Possible match: ${row.suggested_party_name} — confirm`;
  if (row.match_status !== "verified") return "Unknown number — link to a contact";
  if (d?.status === "confirmed") return `${qty(Number(d.quantity), d.unit || "pcs")} reported ready`;
  if (d?.status === "needs_job") return "Asked which job they mean";
  if (d?.status === "needs_scope") return "Asked: total or more?";
  if (d?.status === "rejected") return "Ready message needs a person";
  if (Number(row.attention) > 0) return "A message wasn't delivered";
  if (row.unread_count > 0) return "New message";
  return null;
}

export async function inbox(actor: CommsActor, p: { needsAction: boolean; q: string }, db = commsDB()) {
  need(actor.canRead);
  const rows = (await db.rpcValue<any[]>("comms_inbox", { p_group: actor.businessGroupId, p_needs_action: p.needsAction, p_query: p.q.slice(0, 80), p_limit: 100 })) || [];
  return rows.map((r) => ({
    id: r.id as string,
    title: (r.party_name || r.profile_name || maskPhone(r.wa_phone)) as string,
    contactType: r.match_status === "verified" ? PARTY_LABEL[r.party_type] || "Contact" : r.match_status === "suggested" ? "Unconfirmed contact" : "Unknown contact",
    module: r.module === "production" ? "Production" : r.module === "general" ? null : r.module,
    reference: r.linked?.reference ?? null,
    // While the worker is still choosing a job, no single job is "the" job.
    jobId: r.linked?.record_type === "production_job" && !["needs_job"].includes(r.declaration?.status) ? r.linked.record_id : null,
    preview: r.last_preview as string | null,
    direction: r.last_direction as string | null,
    at: r.last_message_at as string | null,
    unread: Number(r.unread_count) || 0,
    needsAction: Boolean(r.needs_action || r.unread_count > 0 || Number(r.attention) > 0),
    actionText: actionText(r),
    declarationJobId: r.declaration?.status === "confirmed" ? r.declaration.job_id : null,
  }));
}

// ---------------------------------------------------------------- conversation

async function ownConversation(db: CommsDB, actor: CommsActor, id: string) {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new CommsError("Conversation not found.", 404);
  const [c] = await db.select<Conversation>("comms_conversations", { id, business_group_id: actor.businessGroupId }, { limit: 1 });
  if (!c) throw new CommsError("Conversation not found.", 404);
  return c;
}

export async function conversationDetail(actor: CommsActor, id: string, db = commsDB()) {
  need(actor.canRead);
  const c = await ownConversation(db, actor, id);
  const [[contact], messages, declarations, links, attention, connection] = await Promise.all([
    db.select<Contact>("comms_contacts", { id: c.contact_id }, { limit: 1 }),
    db.select<Message>("comms_messages", { conversation_id: c.id }, { order: [["created_at", "desc"]], limit: 200 }),
    db.select<Declaration>("comms_declarations", { conversation_id: c.id }, { order: [["created_at", "desc"]], limit: 30 }),
    db.select<{ record_id: string; reference: string | null; record_type: string; relation: string; created_at: string }>("comms_record_links", { conversation_id: c.id }, { order: [["created_at", "desc"]], limit: 50 }),
    db.select<OutboxRow>("comms_outbox", { conversation_id: c.id, status: { in: ["failed", "uncertain"] }, resolved_at: null }, { order: [["created_at", "desc"]], limit: 10 }),
    currentConnection(db, actor.businessGroupId),
  ]);
  const [party] = contact.party_id ? await db.select<{ id: string; name: string; party_type: string | null }>("external_parties", { id: contact.party_id, business_group_id: actor.businessGroupId }, { columns: "id,name,party_type", limit: 1 }) : [];
  const [suggested] = contact.suggested_party_id ? await db.select<{ id: string; name: string }>("external_parties", { id: contact.suggested_party_id, business_group_id: actor.businessGroupId }, { columns: "id,name", limit: 1 }) : [];
  const records = new Map<string, { id: string; reference: string | null; type: string; href: string }>();
  for (const l of links) if (!records.has(l.record_id)) records.set(l.record_id, { id: l.record_id, reference: l.reference, type: l.record_type, href: `/production?job=${l.record_id}` });
  const verified = contact.match_status === "verified";
  const open = windowOpen(contact);
  return {
    id: c.id,
    seenAt: c.seen_at,
    unread: c.unread_count,
    needsAction: c.needs_action,
    contact: {
      id: contact.id,
      name: party?.name || contact.profile_name || maskPhone(contact.wa_phone),
      profileName: contact.profile_name,
      phone: maskPhone(contact.wa_phone),
      hasUserId: Boolean(contact.wa_user_id),
      matchStatus: contact.match_status,
      partyType: party?.party_type ? PARTY_LABEL[party.party_type] || party.party_type : null,
      suggested: suggested ? { id: suggested.id, name: suggested.name } : null,
      matchNote: contact.match_note,
      consent: contact.consent_status,
    },
    records: Array.from(records.values()),
    // Private job details are shown only once the contact is linked to the worker.
    declarations: verified ? declarations.map((d) => ({
      id: d.id, status: d.status, quantity: d.quantity === null ? null : Number(d.quantity), declared: d.declared_quantity === null ? null : Number(d.declared_quantity),
      unit: d.unit, scope: d.scope, jobId: d.job_id, reference: d.job_reference, previous: Number(d.previously_reported), fulfilled: Number(d.fulfilled_quantity),
      closed: Boolean(d.closed_at), seen: Boolean(d.shop_seen_at), reason: d.interpretation?.reason ?? null, note: d.interpretation?.note ?? null,
      options: d.options?.map((o) => o.reference) ?? [], at: d.created_at, messageId: d.source_message_id,
    })) : [],
    messages: messages.reverse().map((m) => ({
      id: m.id, direction: m.direction, kind: m.kind, body: m.body, status: m.status, detail: m.status_detail, errorCode: m.error_code,
      at: m.created_at, statusAt: m.status_updated_at, rule: m.rule_key, interpretation: m.payload?.interpretation?.status ?? null,
      buttons: (m.payload?.buttons || m.payload?.rows || []).map((b: any) => b.title),
      purpose: m.payload?.purpose ?? null,
    })),
    attention: attention.map((o) => ({ id: o.id, status: o.status, reason: o.reason, error: o.last_error, at: o.updated_at, preview: o.spec.body.length > 120 ? `${o.spec.body.slice(0, 120).replace(/\s+\S*$/, "")}…` : o.spec.body, messageId: o.message_id })),
    reply: {
      allowed: actor.canAct && verified && open && connection?.status === "active" && contact.consent_status !== "opted_out",
      windowOpen: open,
      windowClosesAt: contact.last_inbound_at ? new Date(new Date(contact.last_inbound_at).getTime() + 24 * 3600 * 1000).toISOString() : null,
      reason: !connection || connection.status !== "active" ? SUPPRESSION_COPY.connection_not_active
        : !verified ? "Link this number to a contact before replying."
        : contact.consent_status === "opted_out" ? SUPPRESSION_COPY.opted_out
        : !open ? SUPPRESSION_COPY.window_closed : null,
    },
    connection: connectionView(connection),
    localProvider: connection?.provider === "local_test",
    permissions: { canAct: actor.canAct, canManage: actor.canManage },
  };
}

/** Shop acknowledgement only: not a WhatsApp read receipt, not a receipt of goods. */
export async function markSeen(actor: CommsActor, id: string, db = commsDB()) {
  need(actor.canAct);
  const c = await ownConversation(db, actor, id);
  const at = nowIso();
  await db.update("comms_conversations", { id: c.id }, { unread_count: 0, needs_action: false, action_reason: null, seen_at: at, seen_by: actor.userId, updated_at: at });
  await db.update("comms_declarations", { conversation_id: c.id, shop_seen_at: null }, { shop_seen_at: at, shop_seen_by: actor.userId, updated_at: at });
  await audit(db, actor.businessGroupId, actor.userId, "conversation.seen", { type: "conversation", id: c.id });
  return { ok: true };
}

export async function sendReply(actor: CommsActor, id: string, text: string, db = commsDB()) {
  need(actor.canAct);
  const body = String(text || "").trim();
  if (!body) throw new CommsError("Write a message first.");
  if (body.length > 1000) throw new CommsError("Keep replies under 1,000 characters.");
  const c = await ownConversation(db, actor, id);
  const [contact] = await db.select<Contact>("comms_contacts", { id: c.contact_id }, { limit: 1 });
  const connection = await currentConnection(db, actor.businessGroupId);
  const row = await enqueue(db, {
    group: actor.businessGroupId, connection, contact, conversation: c, purpose: "reply", rule: null,
    spec: { kind: "text", body }, dedupeKey: `reply:${randomUUID()}`, createdBy: actor.userId,
  });
  if (row.status === "suppressed") throw new CommsError(SUPPRESSION_COPY[row.reason || ""] || "This reply can't be sent.", 409, row.reason || undefined);
  await audit(db, actor.businessGroupId, actor.userId, "message.reply_queued", { type: "conversation", id: c.id });
  scheduleCommsWork();
  return { ok: true, outboxId: row.id };
}

export async function outboxAction(actor: CommsActor, outboxId: string, action: "resend" | "dismiss", db = commsDB()) {
  need(actor.canAct);
  if (!/^[0-9a-f-]{36}$/.test(outboxId)) throw new CommsError("Not found.", 404);
  if (action === "resend") {
    const fresh = await resendOutbox(db, actor.businessGroupId, outboxId, actor.userId);
    if (!fresh) throw new CommsError("This message can't be resent.", 409);
    await audit(db, actor.businessGroupId, actor.userId, "message.resend", { type: "outbox", id: outboxId }, { newOutboxId: fresh.id });
    scheduleCommsWork();
    return { ok: true, outboxId: fresh.id };
  }
  const rows = await db.update<OutboxRow>("comms_outbox", { id: outboxId, business_group_id: actor.businessGroupId, resolved_at: null }, { resolved_at: nowIso(), resolved_by: actor.userId, updated_at: nowIso() });
  if (!rows.length) throw new CommsError("Not found.", 404);
  if (rows[0].message_id) await db.update("comms_messages", { id: rows[0].message_id }, { status_detail: rows[0].status === "uncertain" ? "Marked as not sent by the shop" : rows[0].reason });
  await audit(db, actor.businessGroupId, actor.userId, "message.dismissed", { type: "outbox", id: outboxId }, { status: rows[0].status });
  return { ok: true };
}

// ---------------------------------------------------------------- contacts

export async function contactsDirectory(actor: CommsActor, db = commsDB()) {
  need(actor.canRead);
  const group = actor.businessGroupId;
  const [parties, contacts, conversations] = await Promise.all([
    db.select<{ id: string; name: string; phone: string | null; party_type: string | null }>("external_parties", { business_group_id: group, party_type: { in: WORKER_PARTY_TYPES } }, { columns: "id,name,phone,party_type", order: [["name", "asc"]], limit: 1000 }),
    db.select<Contact>("comms_contacts", { business_group_id: group }, { limit: 2000 }),
    db.select<{ id: string; contact_id: string }>("comms_conversations", { business_group_id: group }, { columns: "id,contact_id", limit: 2000 }),
  ]);
  const conv = new Map(conversations.map((c) => [c.contact_id, c.id]));
  const byParty = new Map(contacts.filter((c) => c.match_status === "verified" && c.party_id).map((c) => [c.party_id!, c]));
  const names = new Map(parties.map((p) => [p.id, p.name]));
  return {
    workers: parties.map((p) => {
      const c = byParty.get(p.id);
      const phone = normalisePhone(p.phone);
      return {
        partyId: p.id, name: p.name, type: PARTY_LABEL[p.party_type || ""] || "Job worker",
        masterPhone: phone ? maskPhone(phone) : null, masterPhoneValid: Boolean(phone),
        contact: c ? { id: c.id, phone: maskPhone(c.wa_phone), consent: c.consent_status, consentSource: c.consent_source, consentAt: c.consent_at, conversationId: conv.get(c.id) ?? null } : null,
      };
    }),
    unlinked: contacts.filter((c) => c.match_status !== "verified").map((c) => ({
      id: c.id, name: c.profile_name || maskPhone(c.wa_phone), phone: maskPhone(c.wa_phone), status: c.match_status,
      suggested: c.suggested_party_id ? { id: c.suggested_party_id, name: names.get(c.suggested_party_id) || "Contact" } : null,
      note: c.match_note, conversationId: conv.get(c.id) ?? null,
    })),
    canAct: actor.canAct,
  };
}

const CONSENT_SOURCES = ["in_person", "phone_call", "written", "whatsapp_message"];

async function partyInGroup(db: CommsDB, group: string, partyId: string) {
  if (!/^[0-9a-f-]{36}$/.test(partyId)) throw new CommsError("Contact not found.", 404);
  const [p] = await db.select<{ id: string; name: string; phone: string | null; party_type: string | null }>("external_parties", { id: partyId, business_group_id: group }, { columns: "id,name,phone,party_type", limit: 1 });
  if (!p) throw new CommsError("Contact not found.", 404);
  return p;
}

/** Connect a worker from the master using the number stored there, with recorded consent. */
export async function connectWorker(actor: CommsActor, p: { partyId: string; consent: boolean; consentSource?: string }, db = commsDB()) {
  need(actor.canAct);
  const group = actor.businessGroupId;
  const party = await partyInGroup(db, group, p.partyId);
  if (!WORKER_PARTY_TYPES.includes(party.party_type || "")) throw new CommsError("Only job workers can be connected in this version.", 409);
  const phone = normalisePhone(party.phone);
  if (!phone) throw new CommsError(`Add a valid mobile number for ${party.name} in Job workers first.`, 409, "no_valid_phone");
  if (p.consent && !CONSENT_SOURCES.includes(p.consentSource || "")) throw new CommsError("Say how the worker agreed to WhatsApp updates.");
  const [existing] = await db.select<Contact>("comms_contacts", { business_group_id: group, wa_phone: phone }, { limit: 1 });
  if (existing?.match_status === "verified" && existing.party_id !== party.id) throw new CommsError("This number is already linked to another contact.", 409);
  const already = await db.select<Contact>("comms_contacts", { business_group_id: group, party_id: party.id, match_status: "verified" }, { limit: 1 });
  if (already[0] && already[0].wa_phone !== phone) throw new CommsError(`${party.name} is already connected with another number. Disconnect it first.`, 409);
  const at = nowIso();
  const patch = {
    party_id: party.id, party_kind: "job_worker", match_status: "verified", suggested_party_id: null, match_note: null, matched_by: actor.userId, matched_at: at,
    ...(p.consent ? { consent_status: "opted_in", consent_source: p.consentSource, consent_recorded_by: actor.userId, consent_at: at } : {}),
    updated_at: at,
  };
  let contact: Contact;
  if (existing) [contact] = await db.update<Contact>("comms_contacts", { id: existing.id }, patch);
  else [contact] = await db.insert<Contact>("comms_contacts", { business_group_id: group, wa_phone: phone, ...patch });
  await ensureConversation(db, group, contact.id, "production");
  await audit(db, group, actor.userId, "contact.connected", { type: "contact", id: contact.id }, { partyId: party.id, consent: p.consent ? p.consentSource : "not_recorded" });
  return { ok: true, contactId: contact.id };
}

/** Shop confirms an incoming number belongs to a worker. Then pending messages are read. */
export async function linkContact(actor: CommsActor, p: { contactId: string; partyId: string }, db = commsDB()) {
  need(actor.canAct);
  const group = actor.businessGroupId;
  if (!/^[0-9a-f-]{36}$/.test(p.contactId)) throw new CommsError("Contact not found.", 404);
  const [contact] = await db.select<Contact>("comms_contacts", { id: p.contactId, business_group_id: group }, { limit: 1 });
  if (!contact) throw new CommsError("Contact not found.", 404);
  const party = await partyInGroup(db, group, p.partyId);
  if (!WORKER_PARTY_TYPES.includes(party.party_type || "")) throw new CommsError("Only job workers can be linked in this version.", 409);
  const already = await db.select<Contact>("comms_contacts", { business_group_id: group, party_id: party.id, match_status: "verified" }, { limit: 1 });
  if (already[0] && already[0].id !== contact.id) throw new CommsError(`${party.name} is already connected with another number. Disconnect it first.`, 409);
  const at = nowIso();
  const [updated] = await db.update<Contact>("comms_contacts", { id: contact.id }, { party_id: party.id, party_kind: "job_worker", match_status: "verified", suggested_party_id: null, match_note: null, matched_by: actor.userId, matched_at: at, updated_at: at });
  const [conversation] = await db.select<Conversation>("comms_conversations", { contact_id: contact.id }, { limit: 1 });
  if (conversation) await db.update("comms_conversations", { id: conversation.id }, { module: "production", updated_at: at });
  await audit(db, group, actor.userId, "contact.linked", { type: "contact", id: contact.id }, { partyId: party.id });
  const connection = await currentConnection(db, group);
  if (connection?.status === "active") {
    await reinterpretPending(db, connection, updated);
    scheduleCommsWork();
  }
  return { ok: true };
}

export async function contactAction(actor: CommsActor, contactId: string, action: "reject" | "disconnect" | "opt_in" | "opt_out", body: { consentSource?: string }, db = commsDB()) {
  need(actor.canAct);
  const group = actor.businessGroupId;
  if (!/^[0-9a-f-]{36}$/.test(contactId)) throw new CommsError("Contact not found.", 404);
  const [contact] = await db.select<Contact>("comms_contacts", { id: contactId, business_group_id: group }, { limit: 1 });
  if (!contact) throw new CommsError("Contact not found.", 404);
  const at = nowIso();
  if (action === "reject") await db.update("comms_contacts", { id: contactId }, { match_status: "rejected", suggested_party_id: null, updated_at: at });
  else if (action === "disconnect") await db.update("comms_contacts", { id: contactId }, { match_status: "unknown", party_id: null, party_kind: null, updated_at: at });
  else if (action === "opt_in") {
    if (!CONSENT_SOURCES.includes(body.consentSource || "")) throw new CommsError("Say how the worker agreed to WhatsApp updates.");
    await db.update("comms_contacts", { id: contactId }, { consent_status: "opted_in", consent_source: body.consentSource, consent_recorded_by: actor.userId, consent_at: at, updated_at: at });
  } else await db.update("comms_contacts", { id: contactId }, { consent_status: "opted_out", consent_source: "shop_recorded", consent_recorded_by: actor.userId, consent_at: at, updated_at: at });
  await audit(db, group, actor.userId, `contact.${action}`, { type: "contact", id: contactId }, action === "opt_in" ? { source: body.consentSource } : {});
  return { ok: true };
}

// ---------------------------------------------------------------- automations

export const RULES: { key: RuleKey; name: string; trigger: string; scope: string; needsTemplate: boolean; description: string }[] = [
  { key: "production.job_issued", name: "New job recorded", trigger: "A job issue is recorded in Production", scope: "Job workers connected on WhatsApp who agreed to updates", needsTemplate: true, description: "Send work details: job number, work, quantity, due date and the agreed rate (or that it isn't agreed yet)." },
  { key: "production.ready_declared", name: "Worker reports ready", trigger: "A worker replies that pieces are ready", scope: "Connected job workers", needsTemplate: false, description: "The shop is always informed in Communications and on the job. This sends the worker a short acknowledgment that doesn't claim anything was received." },
  { key: "production.receipt_recorded", name: "Receipt recorded", trigger: "A receipt is recorded in Production", scope: "Job workers connected on WhatsApp who agreed to updates", needsTemplate: true, description: "Send what Production recorded: received, accepted, held for checking and what remains with the worker." },
];

export async function automations(actor: CommsActor, db = commsDB()) {
  need(actor.canRead);
  const group = actor.businessGroupId;
  const connection = await currentConnection(db, group);
  const [rules, templates] = await Promise.all([
    db.select<any>("comms_automation_rules", { business_group_id: group }),
    connection ? db.select<any>("comms_templates", { connection_id: connection.id }) : Promise.resolve([]),
  ]);
  const since = new Date(Date.now() - 30 * 86400000).toISOString();
  const history = await db.select<{ rule_key: string; status: string; reason: string | null; created_at: string; record_reference: string | null; last_error: string | null }>("comms_outbox", { business_group_id: group, rule_key: { isNull: false }, created_at: { gte: since } }, { columns: "rule_key,status,reason,created_at,record_reference,last_error", order: [["created_at", "desc"]], limit: 500 });
  return {
    connection: connectionView(connection),
    rules: RULES.map((r) => {
      const row = rules.find((x: any) => x.rule_key === r.key);
      const approved = templates.filter((t: any) => t.status === "APPROVED" && t.parameter_count === (r.key === "production.ready_declared" ? 0 : 5));
      const template = row?.template_name ? templates.find((t: any) => t.name === row.template_name && t.language === row.template_language) : null;
      const blockers = [
        !connection || connection.status !== "active" ? "Connect WhatsApp first." : null,
        r.needsTemplate && !(template && template.status === "APPROVED" && template.parameter_count === 5) ? "Choose an approved template with 5 variables." : null,
      ].filter(Boolean) as string[];
      const mine = history.filter((h) => h.rule_key === r.key);
      return {
        ...r,
        enabled: Boolean(row?.enabled),
        templateName: row?.template_name ?? null,
        templateLanguage: row?.template_language ?? "en",
        templateStatus: template?.status ?? null,
        templateOptions: approved.map((t: any) => ({ name: t.name, language: t.language })),
        suggestion: r.key === "production.ready_declared" ? null : TEMPLATE_SUGGESTIONS[r.key],
        canEnable: blockers.length === 0,
        blockers,
        lastError: row?.last_error ?? null,
        lastErrorAt: row?.last_error_at ?? null,
        counts: mine.reduce((acc, h) => ({ ...acc, [h.status]: (acc[h.status] || 0) + 1 }), {} as Record<string, number>),
        recent: mine.slice(0, 8).map((h) => ({ status: h.status, reason: h.reason ? SUPPRESSION_COPY[h.reason] || h.reason : null, at: h.created_at, reference: h.record_reference, error: h.last_error })),
      };
    }),
    canManage: actor.canManage,
    templatesLocal: connection?.provider === "local_test",
  };
}

export async function updateRule(actor: CommsActor, key: string, patch: { enabled?: unknown; templateName?: unknown; templateLanguage?: unknown }, db = commsDB()) {
  need(actor.canManage, "Only the owner or an admin can change automations.");
  if (patch.enabled !== undefined && typeof patch.enabled !== "boolean") throw new CommsError("Enabled must be true or false.", 400);
  if (patch.enabled === true && !automationsAllowed()) throw new CommsError("Automatic messaging is disabled. Share the document manually instead.", 403);
  const rule = RULES.find((r) => r.key === key);
  if (!rule) throw new CommsError("Unknown automation.", 404);
  const group = actor.businessGroupId;
  const connection = await currentConnection(db, group);
  if (!connection || connection.status !== "active") throw new CommsError("Connect WhatsApp first.", 409);
  const [row] = await db.select<any>("comms_automation_rules", { business_group_id: group, rule_key: key }, { limit: 1 });
  const templateName = patch.templateName === undefined ? row?.template_name ?? null : patch.templateName ? String(patch.templateName).slice(0, 120) : null;
  const templateLanguage = patch.templateLanguage === undefined ? row?.template_language ?? "en" : String(patch.templateLanguage || "en").slice(0, 10);
  const enabled = patch.enabled === undefined ? Boolean(row?.enabled) : Boolean(patch.enabled);
  if (enabled && !automationsAllowed()) throw new CommsError("Automatic messaging is disabled. Turn this rule off before editing it.", 403);
  if (enabled && rule.needsTemplate) {
    const [t] = templateName ? await db.select<any>("comms_templates", { connection_id: connection.id, name: templateName, language: templateLanguage }, { limit: 1 }) : [];
    if (!t || t.status !== "APPROVED" || t.parameter_count !== 5) throw new CommsError("Choose an approved template with 5 variables before turning this on.", 409, "template_required");
  }
  const values = { enabled, template_name: templateName, template_language: templateLanguage, updated_by: actor.userId, updated_at: nowIso() };
  const updated = await db.update("comms_automation_rules", { business_group_id: group, rule_key: key }, values);
  if (!updated.length) await db.insert("comms_automation_rules", { business_group_id: group, rule_key: key, ...values });
  await audit(db, group, actor.userId, "automation.updated", { type: "automation" }, { rule: key, enabled, templateName, templateLanguage });
  return { ok: true };
}

// ---------------------------------------------------------------- Production surfaces

export async function productionJobMessages(actor: CommsActor, jobId: string, db = commsDB()) {
  need(actor.canRead);
  if (!/^[0-9a-f-]{36}$/.test(jobId)) throw new CommsError("Job not found.", 404);
  const group = actor.businessGroupId;
  const [job] = await db.select<{ id: string; assigned_party_id: string | null }>("production_jobs", { id: jobId, business_group_id: group }, { columns: "id,assigned_party_id", limit: 1 });
  if (!job) throw new CommsError("Job not found.", 404);
  const connection = await currentConnection(db, group);
  const [contact] = job.assigned_party_id ? await db.select<Contact>("comms_contacts", { business_group_id: group, party_id: job.assigned_party_id, match_status: "verified" }, { limit: 1 }) : [];
  const [conversation] = contact ? await db.select<Conversation>("comms_conversations", { contact_id: contact.id }, { limit: 1 }) : [];
  const [notifications, declarations] = await Promise.all([
    db.select<OutboxRow>("comms_outbox", { business_group_id: group, record_type: "production_job", record_id: jobId }, { order: [["created_at", "desc"]], limit: 20 }),
    db.select<Declaration>("comms_declarations", { business_group_id: group, job_id: jobId, status: { in: ["confirmed", "needs_scope"] } }, { order: [["created_at", "desc"]], limit: 20 }),
  ]);
  const messageIds = notifications.map((n) => n.message_id).filter(Boolean) as string[];
  const msgs = messageIds.length ? await db.select<Message>("comms_messages", { id: { in: messageIds } }, { columns: "id,status,status_detail,status_updated_at" }) : [];
  const statusOf = new Map(msgs.map((m) => [m.id, m]));
  const recent = conversation ? await db.select<Message>("comms_messages", { conversation_id: conversation.id }, { order: [["created_at", "desc"]], limit: 4 }) : [];
  return {
    connection: connectionView(connection),
    worker: contact ? { connected: true, consent: contact.consent_status } : { connected: false, consent: null },
    conversationId: conversation?.id ?? null,
    unseen: Boolean(conversation && (conversation.unread_count > 0 || conversation.needs_action)),
    notifications: notifications.filter((n) => !n.resolved_at || n.status === "submitted").map((n) => {
      const m = n.message_id ? statusOf.get(n.message_id) : undefined;
      return {
        id: n.id, rule: n.rule_key, purpose: n.purpose, status: m?.status ?? n.status, outboxStatus: n.status,
        reason: n.reason ? SUPPRESSION_COPY[n.reason] || n.reason : null, error: n.last_error, at: n.created_at,
        canResend: actor.canAct && ["failed", "uncertain", "suppressed"].includes(n.status) && !n.resolved_at,
      };
    }),
    declarations: declarations.map((d) => ({ id: d.id, status: d.status, quantity: d.quantity === null ? null : Number(d.quantity), unit: d.unit, fulfilled: Number(d.fulfilled_quantity), closed: Boolean(d.closed_at), seen: Boolean(d.shop_seen_at), at: d.created_at, note: d.interpretation?.note ?? null })),
    recent: recent.reverse().map((m) => ({ id: m.id, direction: m.direction, body: m.body, status: m.status, at: m.created_at })),
    canAct: actor.canAct,
  };
}

export async function productionSummary(actor: CommsActor, db = commsDB()) {
  need(actor.canRead);
  const group = actor.businessGroupId;
  const [conversations, declarations] = await Promise.all([
    db.select<{ id: string; unread_count: number; needs_action: boolean }>("comms_conversations", { business_group_id: group, module: "production" }, { columns: "id,unread_count,needs_action", limit: 2000 }),
    db.select<Declaration>("comms_declarations", { business_group_id: group, status: "confirmed", closed_at: null }, { columns: "job_id,quantity,fulfilled_quantity,unit,shop_seen_at,party_id,created_at", limit: 2000 }),
  ]);
  const partyIds = Array.from(new Set(declarations.map((d) => d.party_id).filter(Boolean))) as string[];
  const parties = partyIds.length ? await db.select<{ id: string; name: string }>("external_parties", { id: { in: partyIds }, business_group_id: group }, { columns: "id,name" }) : [];
  const names = new Map(parties.map((p) => [p.id, p.name.split(" ")[0]]));
  const jobs: Record<string, { ready: number; unit: string; unseen: boolean; text: string }> = {};
  for (const d of declarations) {
    if (!d.job_id) continue;
    const open = Number(d.quantity) - Number(d.fulfilled_quantity);
    const j = (jobs[d.job_id] ||= { ready: 0, unit: d.unit || "pcs", unseen: false, text: "" });
    j.ready += open;
    j.unseen ||= !d.shop_seen_at;
    j.text = `${names.get(d.party_id || "") || "Worker"} reported ${qty(j.ready, j.unit)} ready`;
  }
  return { needsAction: conversations.filter((c) => c.needs_action || c.unread_count > 0).length, jobs };
}

// ---------------------------------------------------------------- local test provider

/** Development only: act as the worker through the same ingestion path as real webhooks. */
async function localConnection(db: CommsDB, actor: CommsActor) {
  need(actor.canManage);
  if (!localProviderAllowed()) throw new CommsError("Not available.", 404);
  const connection = await currentConnection(db, actor.businessGroupId);
  if (!connection || connection.provider !== "local_test") throw new CommsError("Simulation needs the local test provider.", 409);
  return connection;
}

/** The latest question's reply options in a conversation, for simulating a button tap. */
export async function simulateChoices(actor: CommsActor, conversationId: string, db = commsDB()) {
  await localConnection(db, actor);
  const c = await ownConversation(db, actor, conversationId);
  const [last] = await db.select<Message>("comms_messages", { conversation_id: c.id, direction: "outbound", kind: "interactive" }, { order: [["created_at", "desc"]], limit: 1 });
  const options = (last?.payload?.buttons || last?.payload?.rows || []) as { id: string; title: string }[];
  return { choices: options.map((o) => ({ id: o.id, title: o.title })) };
}

export async function simulateInbound(actor: CommsActor, p: { kind: string; conversationId?: string; from?: string; text?: string; replyId?: string; providerMessageId?: string; status?: string }, db = commsDB()) {
  const connection = await localConnection(db, actor);
  if (p.conversationId) {
    // Resolve the sender server-side; the browser never needs the number.
    const c = await ownConversation(db, actor, p.conversationId);
    const [contact] = await db.select<Contact>("comms_contacts", { id: c.contact_id }, { limit: 1 });
    p = { ...p, from: contact?.wa_phone ? `+${contact.wa_phone}` : undefined };
  }
  let event: InboundEvent;
  if (p.kind === "status") {
    if (!p.providerMessageId || !["sent", "delivered", "read", "failed"].includes(p.status || "")) throw new CommsError("Choose a message and status.");
    event = { kind: "status", senderId: connection.sender_id, providerMessageId: p.providerMessageId, status: p.status as "sent", timestamp: nowIso(), recipient: { phone: null, userId: null }, callbackData: null, pricingCategory: p.status === "sent" ? "utility" : null, errors: p.status === "failed" ? [{ code: "131026", title: "Message undeliverable (simulated)" }] : [] };
  } else {
    const phone = normalisePhone(p.from);
    if (!phone) throw new CommsError("Enter the worker's mobile number.");
    const text = String(p.text || "").slice(0, 1000);
    event = {
      kind: "message", senderId: connection.sender_id, providerMessageId: `wamid.sim.${randomUUID()}`, from: { phone, userId: null, profileName: null }, timestamp: nowIso(),
      message: p.replyId ? { type: "interactive", replyId: p.replyId, title: text || p.replyId } : { type: "text", text }, contextMessageId: null,
    };
  }
  const result = await recordWebhookEvents(db, "local_test", [event]);
  scheduleCommsWork();
  return result;
}

export { formatPhone };

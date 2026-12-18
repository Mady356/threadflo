import { ProviderError, type Capabilities, type CommAccount, type CommunicationProvider, type DeliveryStatus, type HistoryPage, type NormalizedEvent, type ProviderKind } from "../types";

/**
 * Two simulated providers with deliberately different payloads and
 * capabilities, so provider replacement is tested for real:
 *
 * - `simulated_linked_device`: shaped after the publicly documented
 *   linked-device webhook style (event_type + data, integer acks, groups).
 *   It is NOT a Periskope client and was not built from Periskope access.
 * - `simulated_cloud_api`: shaped after Meta Cloud API webhooks
 *   (entry/changes/value, messages + statuses, edit/revoke), coexistence
 *   limits: no groups.
 *
 * Nothing leaves the process. Faults are scripted.
 */

export type SimEvent =
  | {
      kind: "message";
      id: string;
      chat: { id: string; kind: "direct" | "group"; title: string | null; phone?: string | null }; // phone: the counterpart in a direct chat
      from: { id: string; phone: string | null; name: string | null };
      fromBusiness?: boolean;
      at: string;
      text?: string;
      media?: { kind: "image" | "video" | "voice_note" | "document"; mime: string; size: number; fileName?: string; caption?: string };
      replyTo?: string;
      seq?: number;
    }
  | { kind: "edit"; id: string; text: string; at: string }
  | { kind: "delete"; id: string; at: string }
  | { kind: "status"; id: string; status: DeliveryStatus; at: string }
  | { kind: "reaction"; id: string; from: { id: string; phone: string | null; name: string | null }; emoji: string | null; at: string }
  | { kind: "disconnect"; reason: string; at: string }
  | { kind: "sticker"; id: string; at: string };

export type Fault = "transient" | "auth" | "revoked";

const ACK: DeliveryStatus[] = ["failed", "pending", "sent", "delivered", "read", "played"];

const all = (support: Capabilities[keyof Capabilities]["support"], note?: string) => ({ support, note });

export class SimulatedProvider implements CommunicationProvider {
  history: unknown[] = [];
  pageSize = 50;
  historyFaults: (Fault | null)[] = []; // one entry consumed per fetchHistory call
  healthFault: Fault | null = null;
  attachmentFailures = new Set<string>();
  attachmentOverrides = new Map<string, { bytes: Uint8Array; mimeType: string }>();
  revoked = false;
  readonly calls = { history: 0, attachments: 0 };

  constructor(readonly kind: Extract<ProviderKind, "simulated_linked_device" | "simulated_cloud_api">, private opts: { sequences?: boolean } = {}) {}

  capabilities(): Capabilities {
    const linked = this.kind === "simulated_linked_device";
    return {
      existing_direct_chats: all("supported"),
      existing_groups: linked ? all("supported") : all("unsupported", "Coexistence does not sync groups; Groups API only covers API-created groups of ≤8"),
      history_sync: linked ? all("limited", "Depth decided by the phone; not documented") : all("limited", "One-time, last 6 months, within 24 h of onboarding"),
      realtime_inbound: all("supported"),
      outbound_echo: linked ? all("supported") : all("supported", "smb_message_echoes"),
      delivery_status: linked ? all("supported") : all("limited", "Only for messages sent through the API"),
      media: linked ? all("supported") : all("limited", "History media only within 14 days"),
      voice_notes: all("supported"),
      contact_metadata: all("supported"),
      group_metadata: linked ? all("supported") : all("unsupported"),
      replies: all("supported"),
      reactions: all("supported"),
      edits: linked ? all("limited", "Events documented for own messages") : all("supported", "Within 15 minutes"),
      deletions: linked ? all("limited") : all("supported", "Within 2 days"),
      multiple_numbers: all("supported"),
      event_replay: all("unsupported"),
      sequence_numbers: this.opts.sequences ? all("supported", "Simulation only — no real provider documents this") : all("unsupported"),
      connection_health: linked ? all("supported") : all("limited", "account_update / PARTNER_REMOVED"),
      remote_data_deletion: all("unverified"),
      selective_conversation_access: all("unsupported", "Connecting reads every chat on the number"),
      outbound_send: all("unsupported", "Disabled in this phase"),
    };
  }

  async connect() {
    return this.revoked ? { state: "revoked" as const, detail: "Revoked" } : { state: "connected" as const, detail: `${this.kind} (simulated, local only)` };
  }

  async health() {
    if (this.revoked) throw new ProviderError("revoked", "Linked access was removed");
    if (this.healthFault) throw new ProviderError(this.healthFault, `Simulated ${this.healthFault} failure`);
    return { state: "connected" as const, detail: "Simulated provider healthy" };
  }

  async fetchHistory(_account: CommAccount, cursor: string | null): Promise<HistoryPage> {
    this.calls.history++;
    const fault = this.historyFaults.shift();
    if (fault) throw new ProviderError(fault, `Simulated ${fault} failure during history sync`);
    const start = Number(cursor || 0);
    const end = start + this.pageSize;
    return { events: this.history.slice(start, end), nextCursor: end >= this.history.length ? null : String(end) };
  }

  async fetchAttachment(_account: CommAccount, ref: string) {
    this.calls.attachments++;
    if (this.attachmentFailures.has(ref)) throw new ProviderError("transient", "Media download failed");
    return this.attachmentOverrides.get(ref) || { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), mimeType: ref.split("|")[1] };
  }

  async revoke() {
    this.revoked = true;
  }

  /** Encode a scenario event in this provider's wire format. `null` = this provider cannot express it. */
  encode(event: SimEvent): unknown | null {
    return this.kind === "simulated_linked_device" ? this.encodeLinked(event) : this.encodeCloud(event);
  }

  normalize(raw: unknown): NormalizedEvent[] {
    return this.kind === "simulated_linked_device" ? normalizeLinked(raw, this.opts.sequences) : normalizeCloud(raw);
  }

  private encodeLinked(e: SimEvent) {
    const ts = e.at;
    switch (e.kind) {
      case "message":
        return {
          event_type: "message.created",
          timestamp: ts,
          data: {
            message_id: e.id,
            chat_id: e.chat.kind === "group" ? `${e.chat.id}@g.us` : `${e.chat.id}@c.us`,
            chat_name: e.chat.title,
            chat_phone: e.chat.kind === "direct" ? e.chat.phone ?? null : null,
            sender_phone: e.from.phone,
            sender_id: e.from.id,
            sender_name: e.from.name,
            from_me: Boolean(e.fromBusiness),
            body: e.media ? e.media.caption || "" : e.text,
            message_type: e.media ? e.media.kind : "chat",
            has_quoted_msg: Boolean(e.replyTo),
            quoted_message_id: e.replyTo || null,
            media: e.media ? { path: `${e.id}|${e.media.mime}`, mimetype: e.media.mime, size: e.media.size, filename: e.media.fileName || null } : null,
            timestamp: ts,
            ...(this.opts.sequences ? { seq: e.seq } : {}),
          },
        };
      case "edit":
        return { event_type: "message.updated", timestamp: ts, data: { message_id: e.id, body: e.text, updated_at: ts } };
      case "delete":
        return { event_type: "message.deleted", timestamp: ts, data: { message_id: e.id } };
      case "status":
        return { event_type: "message.ack.updated", timestamp: ts, data: { message_id: e.id, ack: ACK.indexOf(e.status) - 1 } };
      case "reaction":
        return { event_type: "reaction.created", timestamp: ts, data: { message_id: e.id, sender_id: e.from.id, sender_phone: e.from.phone, reaction: e.emoji || "" } };
      case "disconnect":
        return { event_type: "org.phone.disconnected", timestamp: ts, data: { reason: e.reason } };
      case "sticker":
        return { event_type: "message.created", timestamp: ts, data: { message_id: e.id, chat_id: "x@c.us", message_type: "sticker", from_me: false, timestamp: ts } };
    }
  }

  private encodeCloud(e: SimEvent) {
    const wrap = (value: object) => ({ object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: "SIM" }, ...value } }] }] });
    const unix = String(Math.floor(Date.parse(e.at) / 1000));
    switch (e.kind) {
      case "message": {
        if (e.chat.kind === "group") return null; // not representable on a coexistence number
        const base = { id: e.id, from: e.from.phone, from_user_id: e.from.id, timestamp: unix, ...(e.replyTo ? { context: { id: e.replyTo } } : {}) };
        const msg = e.media
          ? { ...base, type: e.media.kind === "voice_note" ? "audio" : e.media.kind, [e.media.kind === "voice_note" ? "audio" : e.media.kind]: { id: `${e.id}|${e.media.mime}`, mime_type: e.media.mime, file_size: e.media.size, filename: e.media.fileName, caption: e.media.caption, voice: e.media.kind === "voice_note" } }
          : { ...base, type: "text", text: { body: e.text } };
        return e.fromBusiness
          ? wrap({ message_echoes: [{ ...msg, to: e.chat.phone ?? e.chat.id }] })
          : wrap({ contacts: [{ wa_id: e.from.phone, user_id: e.from.id, profile: { name: e.from.name } }], messages: [msg] });
      }
      case "edit":
        return wrap({ messages: [{ id: `edit.${e.id}.${unix}`, timestamp: unix, type: "edit", edit: { original_message_id: e.id, message: { type: "text", text: { body: e.text } } } }] });
      case "delete":
        return wrap({ messages: [{ id: `revoke.${e.id}`, timestamp: unix, type: "revoke", revoke: { original_message_id: e.id } }] });
      case "status":
        return wrap({ statuses: [{ id: e.id, status: e.status, timestamp: unix }] });
      case "reaction":
        return wrap({ messages: [{ id: `react.${e.id}.${e.from.id}.${unix}`, from: e.from.phone, from_user_id: e.from.id, timestamp: unix, type: "reaction", reaction: { message_id: e.id, emoji: e.emoji || "" } }] });
      case "disconnect":
        return { object: "whatsapp_business_account", entry: [{ changes: [{ field: "account_update", value: { event: "PARTNER_REMOVED", disconnection_info: { reason: e.reason }, timestamp: unix } }] }] };
      case "sticker":
        return wrap({ messages: [{ id: e.id, from: "910000000000", timestamp: unix, type: "sticker" }] });
    }
  }
}

// ── Normalisers (pure) ───────────────────────────────────────────────────────

type Obj = Record<string, any>;
const iso = (unix: string) => new Date(Number(unix) * 1000).toISOString();

function normalizeLinked(raw: unknown, sequences?: boolean): NormalizedEvent[] {
  const { event_type: type, data, timestamp } = raw as Obj;
  if (!type || !data) throw Error("Missing event_type or data");
  switch (type) {
    case "message.created": {
      if (!["chat", "image", "video", "voice_note", "document"].includes(data.message_type)) return [{ type: "unsupported", providerEventKey: `created:${data.message_id}`, providerType: data.message_type, at: timestamp }];
      const group = String(data.chat_id).endsWith("@g.us");
      return [{
        type: "message",
        providerEventKey: `created:${data.message_id}`,
        providerConversationId: data.chat_id,
        conversationKind: group ? "group" : "direct",
        conversationTitle: data.chat_name ?? null,
        providerMessageId: data.message_id,
        sender: { providerIdentityId: data.sender_id, phone: data.sender_phone ?? null, displayName: data.sender_name ?? null },
        fromBusiness: Boolean(data.from_me),
        sentAt: data.timestamp,
        sequence: sequences && typeof data.seq === "number" ? data.seq : null,
        body: data.media ? { type: "media", caption: data.body || null } : { type: "text", text: String(data.body ?? "") },
        replyToProviderMessageId: data.has_quoted_msg ? data.quoted_message_id : null,
        counterpartPhone: !group && !data.from_me ? data.sender_phone ?? null : data.chat_phone ?? null,
        attachments: data.media ? [{ providerRef: data.media.path, kind: data.message_type, mimeType: data.media.mimetype, sizeBytes: data.media.size, fileName: data.media.filename }] : [],
      }];
    }
    case "message.updated":
      return [{ type: "edit", providerEventKey: `updated:${data.message_id}:${data.updated_at}`, providerMessageId: data.message_id, text: String(data.body ?? ""), editedAt: data.updated_at }];
    case "message.deleted":
      return [{ type: "delete", providerEventKey: `deleted:${data.message_id}`, providerMessageId: data.message_id, deletedAt: timestamp }];
    case "message.ack.updated":
      return [{ type: "status", providerEventKey: `ack:${data.message_id}:${data.ack}`, providerMessageId: data.message_id, status: ACK[Number(data.ack) + 1] || "pending", at: timestamp }];
    case "reaction.created":
      return [{ type: "reaction", providerEventKey: `reaction:${data.message_id}:${data.sender_id}:${timestamp}`, providerMessageId: data.message_id, sender: { providerIdentityId: data.sender_id, phone: data.sender_phone ?? null, displayName: null }, emoji: data.reaction || null, at: timestamp }];
    case "org.phone.disconnected":
      return [{ type: "connection", providerEventKey: `disconnected:${timestamp}`, state: "disconnected", reason: data.reason || "Phone disconnected", at: timestamp }];
    default:
      return [{ type: "unsupported", providerEventKey: `${type}:${timestamp}`, providerType: type, at: timestamp }];
  }
}

function normalizeCloud(raw: unknown): NormalizedEvent[] {
  const entries = (raw as Obj)?.entry;
  if (!Array.isArray(entries)) throw Error("Missing entry");
  const out: NormalizedEvent[] = [];
  for (const change of entries.flatMap((e: Obj) => e.changes || [])) {
    const v = change.value || {};
    if (change.field === "account_update") {
      if (v.event === "PARTNER_REMOVED") out.push({ type: "connection", providerEventKey: `account:${v.timestamp}`, state: "revoked", reason: v.disconnection_info?.reason || "Business removed the integration", at: iso(v.timestamp) });
      continue;
    }
    const names = new Map<string, string>((v.contacts || []).map((c: Obj) => [c.user_id, c.profile?.name]));
    for (const m of [...(v.messages || []).map((m: Obj) => ({ m, echo: false })), ...(v.message_echoes || []).map((m: Obj) => ({ m, echo: true }))]) {
      const { m: msg, echo } = m;
      const at = iso(msg.timestamp);
      if (msg.type === "edit") out.push({ type: "edit", providerEventKey: `msg:${msg.id}`, providerMessageId: msg.edit.original_message_id, text: msg.edit.message?.text?.body ?? "", editedAt: at });
      else if (msg.type === "revoke") out.push({ type: "delete", providerEventKey: `msg:${msg.id}`, providerMessageId: msg.revoke.original_message_id, deletedAt: at });
      else if (msg.type === "reaction") out.push({ type: "reaction", providerEventKey: `msg:${msg.id}`, providerMessageId: msg.reaction.message_id, sender: { providerIdentityId: msg.from_user_id, phone: msg.from, displayName: null }, emoji: msg.reaction.emoji || null, at });
      else if (msg.type === "text" || ["image", "video", "audio", "document"].includes(msg.type)) {
        const media = msg[msg.type];
        const counterpart = echo ? msg.to : msg.from; // the customer's wa_id, as in real Cloud API payloads
        out.push({
          type: "message",
          providerEventKey: `msg:${msg.id}`,
          providerConversationId: counterpart,
          conversationKind: "direct",
          conversationTitle: echo ? null : names.get(msg.from_user_id) ?? null,
          providerMessageId: msg.id,
          sender: echo ? { providerIdentityId: "business", phone: null, displayName: null } : { providerIdentityId: msg.from_user_id, phone: msg.from ?? null, displayName: names.get(msg.from_user_id) ?? null },
          fromBusiness: echo,
          sentAt: at,
          sequence: null,
          body: msg.type === "text" ? { type: "text", text: msg.text.body } : { type: "media", caption: media.caption || null },
          replyToProviderMessageId: msg.context?.id ?? null,
          counterpartPhone: counterpart ?? null,
          attachments: msg.type === "text" ? [] : [{ providerRef: media.id, kind: msg.type === "audio" && media.voice ? "voice_note" : msg.type === "audio" ? "audio" : msg.type, mimeType: media.mime_type, sizeBytes: media.file_size, fileName: media.filename ?? null }],
        });
      } else out.push({ type: "unsupported", providerEventKey: `msg:${msg.id}`, providerType: msg.type, at });
    }
    for (const s of v.statuses || []) out.push({ type: "status", providerEventKey: `status:${s.id}:${s.status}`, providerMessageId: s.id, status: s.status, at: iso(s.timestamp) });
  }
  return out;
}

import { createHmac, timingSafeEqual } from "node:crypto";
import { ProviderError, type AttachmentKind, type Capabilities, type CommAccount, type CommunicationProvider, type DeliveryStatus, type HistoryPage, type MessageBody, type NormalizedEvent } from "../types";

/**
 * Periskope (linked-device shared inbox), read-only.
 *
 * Periskope is unofficial: its own terms say a connected number can be
 * restricted or banned, with the risk on the customer. Threadflo uses it
 * only where a founder chose it, and only to read:
 * - webhooks `message.created`, `message.updated`, `message.ack.updated`
 *   and `message.deleted`, whose `data` is a full message object;
 * - history through `GET /v1/chats/{chat_id}/messages`, and only for the
 *   chats the account's policy names. No other endpoint is called and
 *   there is no send method.
 *
 * Field names follow Periskope's published message object (message_id,
 * chat_id, from_me, sender_phone, body, message_type, quoted_message_id,
 * ack, is_deleted, prev_body, updated_at, media). Behaviour not stated in
 * their docs (event ordering, retries, payloads of ack/deleted events) is
 * handled defensively and is unverified against a live account.
 */

const API = "https://api.periskope.app/v1";
const str = (v: unknown, max = 4096) => (typeof v === "string" ? v.slice(0, max) : null);
/** "919876543210@c.us" → "919876543210". */
export const periskopePhone = (chatId: unknown) => (typeof chatId === "string" ? chatId.split("@")[0].replace(/\D/g, "") || null : null);
const isoOf = (v: unknown) => {
  if (typeof v !== "string") return null;
  const d = new Date(v.includes("T") || v.endsWith("Z") ? v : v.replace(" ", "T").replace(/\+00$/, "Z"));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};
const ACK: Record<string, DeliveryStatus> = { "-1": "failed", "0": "pending", "1": "sent", "2": "delivered", "3": "delivered", "4": "read", "5": "played" };
const MEDIA: Record<string, AttachmentKind> = { image: "image", video: "video", document: "document", audio: "audio", ptt: "voice_note", sticker: "other" };

const support = (s: Capabilities[keyof Capabilities]["support"], note?: string) => ({ support: s, note });

export type PeriskopeConfig = {
  /** API key from Periskope → Settings → API & Webhooks. Server env only, never stored in tables. */
  token: string;
  /** The connected number, digits with country code; sent as `x-phone` so only that number is read. */
  phone: string;
  /** Chats whose history may be pulled (chat ids or phone digits). Nothing else is requested. */
  historyChats: string[];
  /** Messages per history request (Periskope allows 1–2000). */
  pageSize?: number;
  fetch?: typeof fetch;
};

export class PeriskopeProvider implements CommunicationProvider {
  readonly kind = "periskope" as const;
  readonly historyMode = "pull" as const;
  readonly requests: string[] = []; // every URL requested, for audit and tests

  constructor(private config: PeriskopeConfig) {}

  capabilities(): Capabilities {
    return {
      existing_direct_chats: support("supported"),
      existing_groups: support("supported", "Stored only when a group is named in the account's policy"),
      history_sync: support("limited", "Pulled per allowed chat; depth depends on the phone"),
      realtime_inbound: support("supported"),
      outbound_echo: support("supported", "from_me messages"),
      delivery_status: support("supported", "ack"),
      media: support("limited", "Metadata only in the pilot"),
      voice_notes: support("limited", "Metadata only in the pilot"),
      contact_metadata: support("limited"),
      group_metadata: support("limited"),
      replies: support("supported", "quoted_message_id"),
      reactions: support("unverified", "Reaction webhooks are not documented"),
      edits: support("limited", "prev_body on message.updated"),
      deletions: support("supported", "is_deleted"),
      multiple_numbers: support("supported"),
      event_replay: support("unverified"),
      sequence_numbers: support("unsupported"),
      connection_health: support("unverified"),
      remote_data_deletion: support("unverified"),
      selective_conversation_access: support("unsupported", "Periskope reads every chat; Threadflo filters before storing"),
      outbound_send: support("unsupported", "Read-only pilot: no send code exists"),
    };
  }

  async connect() {
    if (!this.config.token || !this.config.phone) return { state: "disconnected" as const, detail: "Periskope token or phone not configured" };
    return { state: "connected" as const, detail: "Waiting for Periskope webhooks" };
  }

  async health(account: CommAccount) {
    return { state: account.state, detail: account.stateReason };
  }

  /** Cursor: which allowed chat, and the offset inside it. Pages are newest-first from Periskope; order does not matter to the engine. */
  async fetchHistory(_account: CommAccount, cursor: string | null): Promise<HistoryPage> {
    const chats = this.config.historyChats;
    const at = cursor ? (JSON.parse(cursor) as { chat: number; offset: number }) : { chat: 0, offset: 0 };
    if (at.chat >= chats.length) return { events: [], nextCursor: null };
    const limit = this.config.pageSize ?? 200;
    const chat = chats[at.chat].includes("@") ? chats[at.chat] : `${chats[at.chat].replace(/\D/g, "")}@c.us`;
    const url = `${API}/chats/${encodeURIComponent(chat)}/messages?offset=${at.offset}&limit=${limit}`;
    this.requests.push(url);
    let response: Response;
    try {
      response = await (this.config.fetch ?? fetch)(url, { method: "GET", headers: { authorization: `Bearer ${this.config.token}`, "x-phone": this.config.phone.replace(/\D/g, "") } });
    } catch (error) {
      throw new ProviderError("transient", `Periskope unreachable: ${(error as Error).message}`);
    }
    if (response.status === 401 || response.status === 403) throw new ProviderError("auth", `Periskope refused the API key (${response.status})`);
    if (!response.ok) throw new ProviderError("transient", `Periskope returned ${response.status}`);
    const json = (await response.json()) as { messages?: unknown[] };
    const messages = Array.isArray(json?.messages) ? json.messages : [];
    const next = messages.length < limit ? { chat: at.chat + 1, offset: 0 } : { chat: at.chat, offset: at.offset + limit };
    return {
      events: messages.map((data) => ({ event_type: "message.history", data })),
      nextCursor: next.chat >= chats.length ? null : JSON.stringify(next),
    };
  }

  async fetchAttachment(): Promise<{ bytes: Uint8Array; mimeType: string }> {
    throw new ProviderError("transient", "Media download is off in the pilot");
  }

  async revoke() {
    throw Error("Disconnect the phone in Periskope (Settings → Phones) and unlink the device in WhatsApp (Linked devices).");
  }

  normalize(raw: unknown): NormalizedEvent[] {
    const envelope = raw as any;
    const type = String(envelope?.event_type ?? "");
    const m = envelope?.data;
    if (!type.startsWith("message.")) {
      return [{ type: "unsupported", providerEventKey: `${type || "unknown"}:${str(envelope?.timestamp, 64) ?? ""}`, providerType: type.slice(0, 40) || "unknown", at: isoOf(envelope?.timestamp) ?? new Date(0).toISOString() }];
    }
    const id = str(m?.message_id, 300);
    if (!id) throw Error("Message event without message_id");
    const chatId = str(m?.chat_id, 200);
    const at = isoOf(m?.timestamp) ?? new Date(0).toISOString();
    const out: NormalizedEvent[] = [];
    if (chatId) {
      const group = chatId.endsWith("@g.us");
      const fromMe = m?.from_me === true;
      const senderPhone = periskopePhone(m?.sender_phone);
      const kind = MEDIA[String(m?.message_type ?? "")];
      const text = str(m?.body);
      const body: MessageBody = m?.message_type === "chat" || (!kind && text !== null && !m?.message_type) ? { type: "text", text: text ?? "" }
        : kind ? { type: "media", caption: text }
        : { type: "unsupported", providerType: String(m?.message_type ?? "unknown").slice(0, 40) };
      out.push({
        type: "message",
        providerEventKey: `msg:${id}`, // created, updated and history all carry the message; it is stored once
        providerConversationId: chatId,
        conversationKind: group ? "group" : "direct",
        conversationTitle: null,
        providerMessageId: id,
        sender: fromMe ? { providerIdentityId: `business:${periskopePhone(m?.org_phone) ?? "unknown"}`, phone: periskopePhone(m?.org_phone), displayName: null } : { providerIdentityId: str(m?.sender_phone, 200) ?? chatId, phone: senderPhone, displayName: null },
        fromBusiness: fromMe,
        sentAt: at,
        sequence: null,
        // An edited message arrives with its current text; keep the first text we can, so the edit below is a revision.
        body: m?.prev_body && body.type === "text" ? { type: "text", text: String(m.prev_body).slice(0, 4096) } : body,
        replyToProviderMessageId: str(m?.quoted_message_id, 300),
        counterpartPhone: group ? null : periskopePhone(chatId),
        attachments: kind && m?.media ? [{ providerRef: id, kind, mimeType: str(m.media.mimetype, 100) ?? "application/octet-stream", sizeBytes: Number(m.media.size) || 0, fileName: str(m.media.filename, 200) }] : [],
      });
    }
    if (m?.prev_body && text(m) !== null && text(m) !== m.prev_body) {
      out.push({ type: "edit", providerEventKey: `edit:${id}:${str(m?.updated_at, 64) ?? text(m)!.length}`, providerMessageId: id, text: text(m)!, editedAt: isoOf(m?.updated_at) ?? at });
    }
    if (m?.is_deleted === true || type === "message.deleted") out.push({ type: "delete", providerEventKey: `delete:${id}`, providerMessageId: id, deletedAt: isoOf(m?.updated_at) ?? at });
    const ack = ACK[String(m?.ack ?? "")];
    if (ack && m?.from_me === true) out.push({ type: "status", providerEventKey: `ack:${id}:${ack}`, providerMessageId: id, status: ack, at: isoOf(m?.updated_at) ?? at });
    return out;
  }
}

const text = (m: any) => str(m?.body);

/**
 * Periskope's docs sign `JSON.stringify(body)` with the signing secret (hex HMAC-SHA256 in
 * `x-periskope-signature`). That is a re-serialisation, so we accept a signature over the raw
 * bytes or over the compact re-serialised JSON, and nothing else.
 */
export function verifyPeriskopeSignature(rawBody: Uint8Array, header: string | null, secret: string) {
  if (!secret || !header || !/^[0-9a-f]{64}$/i.test(header.trim())) return false;
  const given = Buffer.from(header.trim(), "hex");
  const candidates: Uint8Array[] = [rawBody];
  try {
    candidates.push(Buffer.from(JSON.stringify(JSON.parse(Buffer.from(rawBody).toString("utf8")))));
  } catch {
    return false;
  }
  return candidates.some((bytes) => {
    const expected = createHmac("sha256", secret).update(bytes).digest();
    return expected.length === given.length && timingSafeEqual(expected, given);
  });
}

/** The connected number a Periskope event belongs to (org_phone), used for routing. */
export const periskopeRoutingKey = (raw: unknown) => periskopePhone((raw as any)?.data?.org_phone);

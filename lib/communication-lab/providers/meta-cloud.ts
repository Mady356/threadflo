import { createHmac, timingSafeEqual } from "node:crypto";
import { ProviderError, type AttachmentKind, type Capabilities, type CommAccount, type CommunicationProvider, type DeliveryStatus, type HistoryPage, type MessageBody, type NormalizedEvent } from "../types";

/**
 * Meta WhatsApp Cloud API with Coexistence, read-only.
 *
 * The business keeps using the WhatsApp Business app on the phone. Meta sends
 * Threadflo copies through webhooks: `messages` (what customers send, plus
 * statuses, edits and deletions), `smb_message_echoes` (what the business
 * sends from the app), `history` (the one-time sync of up to 180 days of 1:1
 * chats) and `account_update`. Groups are never synced by Meta.
 *
 * There is no send method and this file makes no network calls: history is
 * pushed, media is not downloaded in the pilot, and offboarding is done by
 * the business in the app. Payload shapes follow Meta's webhook reference
 * (history, smb_message_echoes, messages); `normalize` never throws on an
 * unknown shape, it reports it as `unsupported`.
 */

const str = (v: unknown, max = 4096) => (typeof v === "string" ? v.slice(0, max) : null);
const digits = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v).replace(/\D/g, "") || null : null);
const iso = (unixSeconds: unknown) => {
  const n = Number(unixSeconds);
  return Number.isFinite(n) && n > 0 ? new Date(n * 1000).toISOString() : null;
};
const MEDIA: Record<string, AttachmentKind> = { image: "image", video: "video", audio: "audio", document: "document", sticker: "other" };
const STATUS: Record<string, DeliveryStatus> = { sent: "sent", delivered: "delivered", read: "read", played: "played", failed: "failed", pending: "pending" };

const support = (s: Capabilities[keyof Capabilities]["support"], note?: string) => ({ support: s, note });

export class MetaCloudProvider implements CommunicationProvider {
  readonly kind = "meta_cloud_api" as const;
  readonly historyMode = "push" as const;

  capabilities(): Capabilities {
    return {
      existing_direct_chats: support("supported", "Through the one-time history sync"),
      existing_groups: support("unsupported", "Coexistence does not sync groups"),
      history_sync: support("limited", "Once, up to 180 days, requested within 24 h of onboarding"),
      realtime_inbound: support("supported"),
      outbound_echo: support("supported", "smb_message_echoes"),
      delivery_status: support("limited", "History carries a final status; live statuses only for API sends"),
      media: support("limited", "Metadata only in the pilot; history media ids only within 14 days"),
      voice_notes: support("limited", "Metadata only in the pilot"),
      contact_metadata: support("limited", "Profile name on inbound messages"),
      group_metadata: support("unsupported"),
      replies: support("supported"),
      reactions: support("supported"),
      edits: support("supported", "Within 15 minutes"),
      deletions: support("supported", "Within 2 days"),
      multiple_numbers: support("supported"),
      event_replay: support("unsupported"),
      sequence_numbers: support("unsupported"),
      connection_health: support("limited", "account_update events"),
      remote_data_deletion: support("unverified"),
      selective_conversation_access: support("unsupported", "Every 1:1 chat on the number is shared; Threadflo filters before storing"),
      outbound_send: support("unsupported", "Read-only pilot: no send code exists"),
    };
  }

  async connect() {
    return { state: "connected" as const, detail: "Waiting for Meta webhooks" };
  }

  async health(account: CommAccount) {
    return { state: account.state, detail: account.stateReason };
  }

  async fetchHistory(): Promise<HistoryPage> {
    return { events: [], nextCursor: null }; // never called: historyMode is "push"
  }

  async fetchAttachment(): Promise<{ bytes: Uint8Array; mimeType: string }> {
    throw new ProviderError("transient", "Media download is off in the pilot");
  }

  async revoke() {
    throw Error("Disconnect Threadflo in the WhatsApp Business app (Settings → Business platform) and remove the app from the WhatsApp account in Meta Business Manager.");
  }

  normalize(raw: unknown): NormalizedEvent[] {
    const body = raw as any;
    if (!body || body.object !== "whatsapp_business_account" || !Array.isArray(body.entry)) throw Error("Not a WhatsApp Business Account webhook");
    const out: NormalizedEvent[] = [];
    for (const entry of body.entry) {
      for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
        const field = String(change?.field ?? "");
        const value = change?.value ?? {};
        const business = digits(value?.metadata?.display_phone_number);
        const businessId = str(value?.metadata?.phone_number_id, 64) ?? "unknown";
        const self = { providerIdentityId: `business:${businessId}`, phone: business, displayName: null };
        if (field === "messages") this.messages(value, self, out);
        else if (field === "smb_message_echoes") {
          for (const m of Array.isArray(value.message_echoes) ? value.message_echoes : []) this.message(m, { counterpart: digits(m?.to), fromBusiness: true, self, names: new Map() }, out);
        } else if (field === "history") this.history(value, business, self, out);
        else if (field === "account_update") {
          const event = str(value?.event, 80) ?? "unknown";
          const at = iso(entry?.time) ?? new Date(0).toISOString();
          if (/PARTNER_REMOVED|ACCOUNT_DELETED|DISCONNECTED|OFFBOARD/i.test(event)) out.push({ type: "connection", providerEventKey: `account:${event}:${entry?.time ?? ""}`, state: "revoked", reason: `Meta reported ${event}`, at });
          else out.push({ type: "unsupported", providerEventKey: `account:${event}:${entry?.time ?? ""}`, providerType: `account_update:${event}`, at });
        } else out.push({ type: "unsupported", providerEventKey: `field:${field}:${entry?.id ?? ""}:${entry?.time ?? JSON.stringify(value).length}`, providerType: field.slice(0, 40) || "unknown", at: iso(entry?.time) ?? new Date(0).toISOString() });
      }
    }
    return out;
  }

  private messages(value: any, self: { providerIdentityId: string; phone: string | null; displayName: null }, out: NormalizedEvent[]) {
    const names = new Map<string, string>();
    for (const c of Array.isArray(value.contacts) ? value.contacts : []) {
      const id = digits(c?.wa_id);
      const name = str(c?.profile?.name, 200);
      if (id && name) names.set(id, name);
    }
    for (const m of Array.isArray(value.messages) ? value.messages : []) this.message(m, { counterpart: digits(m?.from), fromBusiness: false, self, names }, out);
    for (const s of Array.isArray(value.statuses) ? value.statuses : []) {
      const id = str(s?.id, 200);
      const status = STATUS[String(s?.status ?? "")];
      if (!id || !status) continue;
      out.push({ type: "status", providerEventKey: `status:${id}:${status}`, providerMessageId: id, status, at: iso(s?.timestamp) ?? new Date(0).toISOString() });
    }
  }

  private history(value: any, business: string | null, self: { providerIdentityId: string; phone: string | null; displayName: null }, out: NormalizedEvent[]) {
    for (const chunk of Array.isArray(value.history) ? value.history : []) {
      const meta = chunk?.metadata ?? {};
      const declined = (Array.isArray(chunk?.errors) ? chunk.errors : []).find((e: any) => Number(e?.code) === 2593109);
      for (const thread of Array.isArray(chunk?.threads) ? chunk.threads : []) {
        const counterpart = digits(thread?.id);
        for (const m of Array.isArray(thread?.messages) ? thread.messages : []) {
          const fromBusiness = Boolean(business && digits(m?.from) === business);
          this.message(m, { counterpart, fromBusiness, self, names: new Map() }, out, "history");
          const id = str(m?.id, 200);
          const status = STATUS[String(m?.history_context?.status ?? "").toLowerCase()];
          if (id && status && fromBusiness) out.push({ type: "status", providerEventKey: `history-status:${id}`, providerMessageId: id, status, at: iso(m?.timestamp) ?? new Date(0).toISOString() });
        }
      }
      const progress = Number.isFinite(Number(meta.progress)) ? Number(meta.progress) : null;
      if (declined || progress !== null) {
        out.push({
          type: "history_progress",
          providerEventKey: declined ? "history:declined" : `history:${meta.phase ?? "?"}:${meta.chunk_order ?? "?"}:${progress}`,
          progress: declined ? null : progress,
          declined: Boolean(declined),
          detail: declined ? "History sharing was turned off on the phone; past chats will not arrive" : `Phase ${meta.phase ?? "?"}, chunk ${meta.chunk_order ?? "?"}: ${progress}%`,
          at: new Date(0).toISOString(),
        });
      }
    }
  }

  /** One Cloud message object, from any of the three fields. */
  private message(m: any, ctx: { counterpart: string | null; fromBusiness: boolean; self: { providerIdentityId: string; phone: string | null; displayName: null }; names: Map<string, string> }, out: NormalizedEvent[], source: "live" | "history" = "live") {
    const id = str(m?.id, 200);
    const type = String(m?.type ?? "");
    const at = iso(m?.timestamp) ?? new Date(0).toISOString();
    if (!id) return;
    if (type === "reaction") {
      const target = str(m?.reaction?.message_id, 200);
      if (!target) return;
      out.push({ type: "reaction", providerEventKey: `reaction:${id}`, providerMessageId: target, sender: ctx.fromBusiness ? ctx.self : this.person(ctx.counterpart, ctx.names), emoji: str(m?.reaction?.emoji, 16) || null, at });
      return;
    }
    if (type === "revoke") {
      const target = str(m?.revoke?.original_message_id, 200);
      if (target) out.push({ type: "delete", providerEventKey: `revoke:${id}`, providerMessageId: target, deletedAt: at });
      return;
    }
    if (type === "edit") {
      const target = str(m?.edit?.original_message_id, 200);
      const inner = m?.edit?.message ?? {};
      const text = inner.type === "text" ? str(inner.text?.body) : str(inner[inner.type]?.caption, 1000);
      if (target && text !== null) out.push({ type: "edit", providerEventKey: `edit:${id}`, providerMessageId: target, text, editedAt: at });
      return;
    }
    if (!ctx.counterpart) return; // a message we cannot place in a chat is not stored
    const media = MEDIA[type];
    const body: MessageBody = type === "text" ? { type: "text", text: str(m?.text?.body) ?? "" }
      : media ? { type: "media", caption: str(m?.[type]?.caption, 1000) }
      : type === "button" ? { type: "text", text: str(m?.button?.text, 200) ?? "" }
      : type === "interactive" ? { type: "text", text: str((m?.interactive?.button_reply ?? m?.interactive?.list_reply)?.title, 200) ?? "" }
      : { type: "unsupported", providerType: type.slice(0, 40) || "unknown" };
    out.push({
      type: "message",
      providerEventKey: `msg:${id}`, // the same key live and in history, so a message seen both ways is stored once
      providerConversationId: ctx.counterpart,
      conversationKind: "direct",
      conversationTitle: ctx.names.get(ctx.counterpart) ?? null,
      providerMessageId: id,
      sender: ctx.fromBusiness ? ctx.self : this.person(ctx.counterpart, ctx.names),
      fromBusiness: ctx.fromBusiness,
      sentAt: at,
      sequence: null,
      body,
      replyToProviderMessageId: str(m?.context?.id, 200),
      counterpartPhone: ctx.counterpart,
      attachments: media && m?.[type]
        ? [{ providerRef: str(m[type].id, 200) ?? `${source}:${id}`, kind: type === "audio" && m[type].voice ? "voice_note" : media, mimeType: str(m[type].mime_type, 100) ?? "application/octet-stream", sizeBytes: 0, fileName: str(m[type].filename, 200) }]
        : [],
    });
  }

  private person(phone: string | null, names: Map<string, string>) {
    return { providerIdentityId: phone ?? "unknown", phone, displayName: (phone && names.get(phone)) || null };
  }
}

/** Meta signs the raw request body with the app secret (X-Hub-Signature-256). */
export function verifyMetaSignature(rawBody: Uint8Array, header: string | null, appSecret: string) {
  if (!appSecret || !header?.startsWith("sha256=")) return false;
  const given = Buffer.from(header.slice(7), "hex");
  const expected = createHmac("sha256", appSecret).update(rawBody).digest();
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** The phone number id a Meta webhook is addressed to: Threadflo routes on this, never on message content. */
export function metaRoutingKeys(raw: unknown): string[] {
  const body = raw as any;
  const keys = new Set<string>();
  for (const entry of Array.isArray(body?.entry) ? body.entry : []) for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
    const id = str(change?.value?.metadata?.phone_number_id, 64);
    if (id) keys.add(id);
  }
  return [...keys];
}

/** Split a webhook body by phone number id, so each account only ever sees its own changes. */
export function metaBodyFor(raw: unknown, phoneNumberId: string) {
  const body = raw as any;
  return {
    object: body?.object,
    entry: (Array.isArray(body?.entry) ? body.entry : []).map((entry: any) => ({ ...entry, changes: (Array.isArray(entry?.changes) ? entry.changes : []).filter((c: any) => c?.value?.metadata?.phone_number_id === phoneNumberId) })).filter((e: any) => e.changes.length),
  };
}

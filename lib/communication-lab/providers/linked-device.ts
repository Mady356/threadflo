import { ProviderError, type AttachmentKind, type Capabilities, type CommAccount, type CommunicationProvider, type DeliveryStatus, type HistoryPage, type NormalizedEvent } from "../types";

/**
 * HQ's own linked-device connector (hq-whatsapp-mac), read-only.
 *
 * The program on the founder's Mac drops untracked chats and sends the rest in the small format below, so this file
 * makes no network calls and has no send method. Everything is checked again here: the Mac is not trusted to be right.
 *
 * WhatsApp message ids are chosen by the sender, so an id is scoped by its chat and by who sent it. Otherwise one
 * contact could edit or delete another contact's message by reusing its id.
 */
const KINDS: AttachmentKind[] = ["image", "video", "audio", "voice_note", "document", "other"];
const STATUSES: DeliveryStatus[] = ["failed", "pending", "sent", "delivered", "read", "played"];
const support = (s: Capabilities[keyof Capabilities]["support"], note?: string) => ({ support: s, note });

/** A group's id as WhatsApp writes it. */
export const isGroup = (id: unknown): id is string => typeof id === "string" && /^[\d-]{5,40}@g\.us$/.test(id);

function fields(raw: any) {
  const chat = typeof raw?.chat === "string" && (/^[1-9]\d{6,14}$/.test(raw.chat) || isGroup(raw.chat)) ? raw.chat as string : null;
  const code = (from: unknown) => {
    if (typeof from !== "string" || !/^[0-9a-f]{20}$/.test(from)) throw Error("Malformed group member");
    return from;
  };
  const at = Number.isFinite(raw?.at) && raw.at > 0 && raw.at < 4e12 ? new Date(raw.at).toISOString() : null;
  if (!chat || !at || typeof raw.me !== "boolean") throw Error("Malformed connector event");
  const scoped = (id: unknown, me: unknown, from?: unknown) => {
    if (typeof id !== "string" || !/^[\w.:-]{1,128}$/.test(id) || typeof me !== "boolean") throw Error("Malformed message id");
    return `${chat}:${me ? "us" : isGroup(chat) ? code(from) : "them"}:${id}`;
  };
  return { chat, at, scoped, code };
}

const text = (v: unknown) => (typeof v === "string" ? v.slice(0, 4096) : null);

export class LinkedDeviceProvider implements CommunicationProvider {
  readonly kind = "linked_device" as const;
  readonly historyMode = "push" as const;

  capabilities(): Capabilities {
    return {
      existing_direct_chats: support("limited", "Only chats tracked before the phone is linked, as far back as WhatsApp shares"),
      existing_groups: support("limited", "Only groups the owner picks, one by one"),
      history_sync: support("limited", "Once, when the phone is linked"),
      realtime_inbound: support("limited", "While the Mac is awake; WhatsApp is expected to deliver the rest on reconnect"),
      outbound_echo: support("supported"),
      delivery_status: support("supported"),
      media: support("limited", "Type only"),
      voice_notes: support("limited", "Type only"),
      contact_metadata: support("limited", "Profile name on inbound messages"),
      group_metadata: support("limited", "Name and size when picked; members by name and a code, never a number"),
      replies: support("supported"),
      reactions: support("supported"),
      edits: support("supported"),
      deletions: support("supported"),
      multiple_numbers: support("unverified"),
      event_replay: support("unsupported"),
      sequence_numbers: support("unsupported"),
      connection_health: support("supported", "Reported by the Mac"),
      remote_data_deletion: support("unsupported"),
      selective_conversation_access: support("limited", "WhatsApp shares every chat with the Mac; the Mac forwards only tracked ones"),
      outbound_send: support("unsupported", "Read-only: no send code exists"),
    };
  }

  async connect() {
    return { state: "connected" as const, detail: "Waiting for the Mac" };
  }
  async health(account: CommAccount) {
    return { state: account.state, detail: account.stateReason };
  }
  async fetchHistory(): Promise<HistoryPage> {
    return { events: [], nextCursor: null }; // never called: the Mac pushes history
  }
  async fetchAttachment(): Promise<{ bytes: Uint8Array; mimeType: string }> {
    throw new ProviderError("transient", "Media is not downloaded");
  }
  async revoke() {
    throw Error("On the Mac run `npm run unlink`, or remove Threadflo HQ in WhatsApp under Linked devices.");
  }

  /** One connector event. */
  normalize(raw: any): NormalizedEvent[] {
    const { chat, at, scoped, code } = fields(raw);
    const group = isGroup(chat);
    const phone = group ? null : `+${chat}`; // international digits already: the + stops a 10-digit number being read as Indian
    const sender = raw.me ? { providerIdentityId: "business:self", phone: null, displayName: null }
      : { providerIdentityId: group ? `member:${code(raw.from)}` : chat, phone, displayName: text(raw.name)?.slice(0, 200) || null };
    if (raw.t === "reaction") {
      const target = scoped(raw.target?.id, raw.target?.me, raw.target?.from);
      return [{ type: "reaction", providerEventKey: `reaction:${target}:${raw.me ? "us" : group ? code(raw.from) : "them"}:${at}`, providerMessageId: target, sender, emoji: text(raw.emoji)?.slice(0, 16) || null, at }];
    }
    const id = scoped(raw.id, raw.me, raw.from);
    if (raw.t === "edit") {
      const edited = text(raw.text);
      if (edited === null) throw Error("Edit without text");
      return [{ type: "edit", providerEventKey: `edit:${id}:${at}`, providerMessageId: id, text: edited, editedAt: at }];
    }
    if (raw.t === "delete") return [{ type: "delete", providerEventKey: `delete:${id}`, providerMessageId: id, deletedAt: at }];
    if (raw.t === "status") {
      if (!STATUSES.includes(raw.status)) throw Error("Unknown status");
      return [{ type: "status", providerEventKey: `status:${id}:${raw.status}`, providerMessageId: id, status: raw.status, at }];
    }
    if (raw.t !== "message") throw Error("Unknown connector event");
    const media: AttachmentKind | null = raw.media === null || raw.media === undefined ? null : KINDS.includes(raw.media) ? raw.media : "other";
    const body = text(raw.text);
    return [{
      type: "message",
      providerEventKey: `msg:${id}`,
      providerConversationId: chat,
      conversationKind: group ? "group" : "direct",
      conversationTitle: null,
      providerMessageId: id,
      sender,
      fromBusiness: raw.me,
      ...(group && !raw.me && raw.asked === true && { addressedToUs: true }),
      sentAt: at,
      sequence: null,
      body: media ? { type: "media", caption: body } : body !== null ? { type: "text", text: body } : { type: "unsupported", providerType: "other" },
      // In a group the quoted person may be unknown: then it is simply not shown as a reply.
      replyToProviderMessageId: raw.reply && (!group || raw.reply.me || raw.reply.from) ? scoped(raw.reply.id, raw.reply.me, raw.reply.from) : null,
      counterpartPhone: phone,
      attachments: [],
    }];
  }
}

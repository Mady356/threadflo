import { randomUUID } from "node:crypto";
import { normalisePhone } from "@/lib/communications/phone";
import {
  ProviderError,
  type Attachment,
  type CommAccount,
  type CommunicationProvider,
  type Conversation,
  type Identity,
  type Message,
  type NormalizedEvent,
  type ProviderIdentity,
  type ProviderKind,
  type RawEvent,
} from "./types";

/**
 * Provider-independent ingestion. In-memory on purpose: the lab must be
 * removable by deleting this folder, and nothing touches merchant tables.
 * shortcut: in-memory store, move to the draft `comm_lab` schema (doc 03) only after founder approval.
 */

const STATUS_RANK = { failed: 0, pending: 1, sent: 2, delivered: 3, read: 4, played: 5 } as const;
const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
const ALLOWED_MIME = /^(image\/(jpeg|png|webp|heic)|video\/(mp4|3gpp)|audio\/(ogg|mpeg|mp4|aac|amr)|application\/pdf|text\/plain)$/;
const RISKY_NAME = /\.(exe|apk|bat|cmd|scr|js|vbs|msi|jar|ps1|sh|dll|html?)$/i;

type Deferred = { event: NormalizedEvent; rawEventId: string };

export class CommunicationEngine {
  accounts = new Map<string, CommAccount>();
  identities = new Map<string, Identity>();
  conversations = new Map<string, Conversation>();
  messages = new Map<string, Message>();
  attachments = new Map<string, Attachment>();
  rawEvents: RawEvent[] = [];
  // Provider ids are only unique within one provider, so every key is `${accountId}:${providerKind}:${id}`.
  private eventKeys = new Set<string>(); // provider event keys
  private byProviderMessage = new Map<string, string>(); // provider message id → message id
  private deferred = new Map<string, Deferred[]>(); // edits/statuses that arrived before their message
  private providers = new Map<string, CommunicationProvider>();
  private retired = new Map<string, CommunicationProvider>(); // `${accountId}:${providerKind}`: earlier providers, kept to read their replays
  private clock: () => Date;

  constructor(opts: { clock?: () => Date } = {}) {
    this.clock = opts.clock || (() => new Date());
  }

  // ── Accounts ──────────────────────────────────────────────────────────────

  async addAccount(input: Omit<CommAccount, "id" | "state" | "stateReason" | "historyCursor" | "historyComplete" | "historyIssue" | "revocation"> & { id?: string }, provider: CommunicationProvider) {
    if (input.purpose === "authorized_test_number" && !input.consent) throw Error("A test number needs recorded consent before it is connected.");
    if (provider.kind !== input.providerKind) throw Error("Provider does not match the account.");
    if (input.id && this.accounts.has(input.id)) throw Error("Account already exists.");
    const account: CommAccount = { ...input, id: input.id ?? randomUUID(), state: "disconnected", stateReason: "Not connected yet", historyCursor: null, historyComplete: false, historyIssue: null, revocation: [] };
    this.accounts.set(account.id, account);
    this.providers.set(account.id, provider);
    const result = await provider.connect(account);
    this.setState(account, result.state, result.detail);
    return account;
  }

  /** Swap the provider behind an account without touching canonical data. */
  replaceProvider(accountId: string, provider: CommunicationProvider) {
    const account = this.account(accountId);
    if (account.providerKind !== provider.kind) this.retired.set(`${accountId}:${account.providerKind}`, this.providerFor(accountId));
    this.retired.delete(`${accountId}:${provider.kind}`);
    account.providerKind = provider.kind;
    account.historyCursor = null;
    account.historyComplete = false;
    account.historyIssue = null;
    this.providers.set(accountId, provider);
  }

  async checkHealth(accountId: string) {
    const account = this.account(accountId);
    if (account.state === "revoked") return account;
    const provider = this.providerFor(accountId);
    const live = this.owns(account, provider); // a late answer from a replaced, revoked or deleted connection changes nothing
    try {
      const result = await provider.health(account);
      if (live()) this.setState(account, result.state, result.detail);
    } catch (error) {
      if (live()) this.handleProviderError(account, error);
    }
    return account;
  }

  /**
   * Close local access at once, then ask every connection (current and retained) to revoke on its side.
   * A failed cleanup stays "pending"; calling again retries only those. Local access never reopens.
   */
  async revoke(accountId: string) {
    const account = this.account(accountId);
    this.setState(account, "revoked", "Access revoked locally; provider cleanup pending");
    const kinds = [account.providerKind, ...[...this.retired.keys()].filter((k) => k.startsWith(`${accountId}:`)).map((k) => k.slice(accountId.length + 1) as ProviderKind)];
    for (const providerKind of kinds) if (!account.revocation.some((r) => r.providerKind === providerKind)) account.revocation.push({ providerKind, status: "pending", detail: null });
    await Promise.all(account.revocation.filter((r) => r.status === "pending").map(async (r) => {
      Object.assign(r, { status: "requested", detail: null });
      try {
        await this.providerOf(accountId, r.providerKind)!.revoke(account);
        r.status = "succeeded";
      } catch (error) {
        Object.assign(r, { status: "pending", detail: (error as Error).message });
      }
    }));
    account.stateReason = account.revocation.every((r) => r.status === "succeeded") ? "Access revoked; provider cleanup complete" : "Access revoked locally; provider cleanup pending";
    return account.revocation;
  }

  /** Remove every record for an account. Returns counts so the deletion can be audited. */
  deleteAccountData(merchantId: string, accountId: string) {
    const account = this.account(accountId);
    if (account.merchantId !== merchantId) throw Error("Account belongs to another merchant.");
    const counts = { messages: 0, conversations: 0, identities: 0, attachments: 0, rawEvents: 0 };
    for (const [map, key] of [[this.messages, "messages"], [this.conversations, "conversations"], [this.identities, "identities"], [this.attachments, "attachments"]] as const) {
      for (const [id, row] of map as Map<string, { accountId?: string; messageId?: string }>) {
        const owned = row.accountId === accountId || (key === "attachments" && !this.messages.has(row.messageId!));
        if (owned) { map.delete(id); counts[key]++; }
      }
    }
    const before = this.rawEvents.length;
    this.rawEvents = this.rawEvents.filter((e) => e.accountId !== accountId);
    counts.rawEvents = before - this.rawEvents.length;
    for (const key of [...this.eventKeys]) if (key.startsWith(`${accountId}:`)) this.eventKeys.delete(key);
    for (const key of [...this.byProviderMessage.keys()]) if (key.startsWith(`${accountId}:`)) this.byProviderMessage.delete(key);
    for (const key of [...this.deferred.keys()]) if (key.startsWith(`${accountId}:`)) this.deferred.delete(key);
    for (const key of [...this.retired.keys()]) if (key.startsWith(`${accountId}:`)) this.retired.delete(key);
    this.accounts.delete(accountId);
    this.providers.delete(accountId);
    return counts;
  }

  // ── Ingestion ─────────────────────────────────────────────────────────────

  /**
   * Entry point for webhook deliveries. `merchantId` comes from Threadflo's own
   * routing (which account the endpoint belongs to), never from the payload.
   * `origin` is the provider whose endpoint received it; it defaults to the account's
   * current provider. An earlier provider's replay is read by that provider and keeps its origin.
   */
  ingest(merchantId: string, accountId: string, raw: unknown, via: RawEvent["via"] = "webhook", origin?: ProviderKind) {
    const account = this.accounts.get(accountId);
    const kind = origin ?? account?.providerKind ?? "simulated_cloud_api";
    const payloadBytes = Buffer.byteLength(JSON.stringify(raw ?? null));
    const record = (outcome: RawEvent["outcome"], detail: string, key: string | null = null) => {
      const row: RawEvent = { id: randomUUID(), merchantId, accountId, providerKind: kind, providerEventKey: key, receivedAt: this.now(), via, payloadBytes, outcome, detail };
      this.rawEvents.push(row);
      return row;
    };
    if (!account || account.merchantId !== merchantId) return [record("rejected", "Unknown account for this merchant")];
    if (account.state === "revoked") return [record("rejected", "Account revoked")];

    const provider = this.providerOf(accountId, kind);
    if (!provider) return [record("rejected", `No ${kind} provider for this account`)];
    let events: NormalizedEvent[];
    try {
      events = provider.normalize(raw);
    } catch (error) {
      return [record("rejected", `Could not normalise: ${(error as Error).message}`)];
    }
    return this.applyEvents(account, kind, events, record);
  }

  /**
   * Apply events a provider has already normalised, e.g. replayed from durable storage.
   * Same idempotency, routing and revocation rules as `ingest`; the payload size is unknown (0).
   */
  ingestNormalized(merchantId: string, accountId: string, events: NormalizedEvent[], via: RawEvent["via"] = "webhook", origin?: ProviderKind) {
    const account = this.accounts.get(accountId);
    const kind = origin ?? account?.providerKind ?? "simulated_cloud_api";
    const record = (outcome: RawEvent["outcome"], detail: string, key: string | null = null) => {
      const row: RawEvent = { id: randomUUID(), merchantId, accountId, providerKind: kind, providerEventKey: key, receivedAt: this.now(), via, payloadBytes: 0, outcome, detail };
      this.rawEvents.push(row);
      return row;
    };
    if (!account || account.merchantId !== merchantId) return [record("rejected", "Unknown account for this merchant")];
    if (account.state === "revoked") return [record("rejected", "Account revoked")];
    if (!this.providerOf(accountId, kind)) return [record("rejected", `No ${kind} provider for this account`)];
    return this.applyEvents(account, kind, events, record);
  }

  private applyEvents(account: CommAccount, kind: ProviderKind, events: NormalizedEvent[], record: (outcome: RawEvent["outcome"], detail: string, key?: string | null) => RawEvent) {
    const accountId = account.id;
    return events.map((event) => {
      const dedupeKey = `${accountId}:${kind}:${event.providerEventKey}`;
      if (this.eventKeys.has(dedupeKey)) return record("duplicate", event.type, event.providerEventKey);
      this.eventKeys.add(dedupeKey);
      const row = record("applied", event.type, event.providerEventKey);
      row.outcome = this.apply(account, kind, event, row.id);
      return row;
    });
  }

  /** Pull history from the provider, resuming from the saved cursor. Safe to call repeatedly. */
  async syncHistory(accountId: string, opts: { maxPages?: number } = {}) {
    const account = this.account(accountId);
    const provider = this.providerFor(accountId);
    const kind = account.providerKind;
    // Push-style providers deliver history as events; there is nothing to fetch, and completeness comes from their progress.
    if (provider.historyMode === "push") return { pages: 0, complete: account.historyComplete, error: null };
    // Late answers (pages or errors) from a replaced, revoked or deleted connection change nothing.
    const live = this.owns(account, provider);
    const discarded = (pages: number) => ({ pages, complete: false, error: "Connection replaced or revoked during sync; response discarded" });
    let pages = 0;
    while (!account.historyComplete && live() && pages < (opts.maxPages ?? Infinity)) {
      let page;
      try {
        page = await provider.fetchHistory(account, account.historyCursor);
      } catch (error) {
        if (!live()) return discarded(pages);
        this.handleProviderError(account, error);
        return { pages, complete: false, error: (error as Error).message };
      }
      if (!live()) return discarded(pages);
      const rejected = page.events.flatMap((raw) => this.ingest(account.merchantId, accountId, raw, "history", kind)).filter((r) => r.outcome === "rejected");
      pages++;
      if (rejected.length) {
        // Keep the last safe checkpoint: a retry re-reads this page; events already applied are deduplicated.
        account.historyIssue = { atCursor: account.historyCursor, rejected: rejected.length, detail: rejected[0].detail };
        return { pages, complete: false, error: `${rejected.length} history event(s) could not be read: ${rejected[0].detail}` };
      }
      account.historyCursor = page.nextCursor; // checkpoint only after the page is applied
      account.historyComplete = page.nextCursor === null;
      account.historyIssue = null;
    }
    return { pages, complete: account.historyComplete, error: null };
  }

  async storeAttachments(accountId: string) {
    const account = this.account(accountId);
    // Re-read state on each step: revocation or deletion can land while a download is awaited.
    const stopped = () => !this.accounts.has(accountId) || account.state === "revoked";
    for (const attachment of this.attachments.values()) {
      if (stopped()) return; // no provider calls once access is revoked
      if (attachment.status !== "pending" && attachment.status !== "failed") continue;
      const message = this.messages.get(attachment.messageId);
      if (message?.accountId !== accountId) continue;
      // A media ref only means something to the provider that issued it.
      const provider = this.providerOf(accountId, message.providerKind);
      if (!provider) continue;
      try {
        const file = await provider.fetchAttachment(account, attachment.providerRef);
        // Access may have been revoked (or the data deleted) while the download was in flight.
        if (stopped()) {
          Object.assign(attachment, { status: "discarded", reason: "Access revoked during download; content not kept" });
          return;
        }
        // Trust the bytes, not the declared type: refuse a mismatched or executable payload.
        if (file.mimeType !== attachment.mimeType || looksExecutable(file.bytes)) {
          Object.assign(attachment, { status: "blocked", reason: "Content does not match the declared type" });
        } else Object.assign(attachment, { status: "stored", reason: null, sizeBytes: file.bytes.length });
      } catch (error) {
        Object.assign(attachment, { status: "failed", reason: (error as Error).message });
      }
    }
  }

  // ── Queries (always merchant-scoped) ──────────────────────────────────────

  conversationMessages(merchantId: string, conversationId: string) {
    const conversation = this.conversations.get(conversationId);
    if (!conversation || conversation.merchantId !== merchantId) return [];
    return [...this.messages.values()]
      .filter((m) => m.conversationId === conversationId)
      .sort((a, b) => (a.sequence !== null && b.sequence !== null ? a.sequence - b.sequence : a.sentAt.localeCompare(b.sentAt)));
  }

  merchantView(merchantId: string) {
    const mine = <T extends { merchantId: string }>(rows: Iterable<T>) => [...rows].filter((r) => r.merchantId === merchantId);
    return {
      accounts: mine(this.accounts.values()),
      identities: mine(this.identities.values()),
      conversations: mine(this.conversations.values()),
      messages: mine(this.messages.values()),
      attachments: mine(this.attachments.values()),
      rawEvents: this.rawEvents.filter((e) => e.merchantId === merchantId),
      pending: [...this.deferred.entries()].filter(([k]) => this.accounts.get(k.split(":")[0])?.merchantId === merchantId).reduce((n, [, v]) => n + v.length, 0),
    };
  }

  // ── Internals ─────────────────────────────────────────────────────────────

  /** The message a reply quotes, resolved within the replying message's own provider. */
  replyTarget(message: Message) {
    if (!message.replyToProviderMessageId) return null;
    const id = this.byProviderMessage.get(`${message.accountId}:${message.providerKind}:${message.replyToProviderMessageId}`);
    return id ? this.messages.get(id) ?? null : null;
  }

  private apply(account: CommAccount, kind: ProviderKind, event: NormalizedEvent, rawEventId: string): RawEvent["outcome"] {
    switch (event.type) {
      case "unsupported":
        return "unsupported";
      case "connection":
        this.setState(account, event.state, event.reason);
        return "applied";
      case "history_progress": {
        // Chunks can arrive out of order: progress only moves forward, and only a report of 100 completes history.
        const before = account.historyProgress;
        const percent = event.progress === null ? before?.percent ?? null : Math.max(before?.percent ?? 0, event.progress);
        account.historyProgress = { percent, declined: event.declined || Boolean(before?.declined), detail: event.declined ? event.detail : before?.declined ? before.detail : event.detail };
        if (account.historyProgress.declined) account.historyComplete = false;
        else if (percent === 100) account.historyComplete = true;
        return "applied";
      }
      case "message":
        this.applyMessage(account, kind, event, rawEventId);
        return "applied";
      default: {
        const key = `${account.id}:${kind}:${event.providerMessageId}`;
        const messageId = this.byProviderMessage.get(key);
        if (!messageId) {
          // Out of order: hold until the message arrives instead of dropping it. The key keeps its provider.
          this.deferred.set(key, [...(this.deferred.get(key) || []), { event, rawEventId }]);
          return "deferred";
        }
        this.applyToMessage(account, kind, this.messages.get(messageId)!, event, rawEventId);
        return "applied";
      }
    }
  }

  private applyMessage(account: CommAccount, kind: ProviderKind, event: Extract<NormalizedEvent, { type: "message" }>, rawEventId: string) {
    const key = `${account.id}:${kind}:${event.providerMessageId}`;
    if (this.byProviderMessage.has(key)) return; // same message under a different event key (e.g. webhook and history)
    const conversation = this.conversation(account, kind, event);
    const sender = this.identity(account, kind, event.sender, event.fromBusiness);
    if (!conversation.participantIds.includes(sender.id)) conversation.participantIds.push(sender.id);
    this.trackSequence(conversation, event.sequence);

    const message: Message = {
      id: randomUUID(),
      merchantId: account.merchantId,
      accountId: account.id,
      conversationId: conversation.id,
      providerKind: kind,
      providerMessageId: event.providerMessageId,
      senderId: sender.id,
      direction: event.fromBusiness ? "outbound_observed" : "inbound",
      sentAt: event.sentAt,
      ingestedAt: this.now(),
      sequence: event.sequence,
      body: event.body,
      replyToProviderMessageId: event.replyToProviderMessageId,
      state: "active",
      revisions: [],
      status: null,
      reactions: [],
      attachmentIds: [],
      rawEventId,
    };
    for (const a of event.attachments) {
      const blocked = RISKY_NAME.test(a.fileName || "") ? "Executable or script file" : !ALLOWED_MIME.test(a.mimeType) ? `Type ${a.mimeType} not allowed` : a.sizeBytes > MAX_ATTACHMENT_BYTES ? "Larger than 25 MB" : null;
      const attachment: Attachment = { id: randomUUID(), merchantId: account.merchantId, messageId: message.id, ...a, status: blocked ? "blocked" : "pending", reason: blocked };
      this.attachments.set(attachment.id, attachment);
      message.attachmentIds.push(attachment.id);
    }
    this.messages.set(message.id, message);
    this.byProviderMessage.set(key, message.id);

    for (const held of this.deferred.get(key) || []) this.applyToMessage(account, kind, message, held.event, held.rawEventId);
    this.deferred.delete(key);
  }

  private applyToMessage(account: CommAccount, kind: ProviderKind, message: Message, event: NormalizedEvent, rawEventId: string) {
    if (event.type === "edit") {
      if (message.state === "deleted") return;
      message.revisions.push({ text: event.text, at: event.editedAt, rawEventId });
      message.revisions.sort((a, b) => a.at.localeCompare(b.at));
      message.state = "edited";
    } else if (event.type === "delete") {
      // Keep the record that something was said and removed; drop the content.
      message.state = "deleted";
      message.body = { type: "text", text: "" };
      message.revisions = [];
    } else if (event.type === "status") {
      if (!message.status || STATUS_RANK[event.status] > STATUS_RANK[message.status]) message.status = event.status;
    } else if (event.type === "reaction") {
      const sender = this.identity(account, kind, event.sender, false);
      message.reactions = message.reactions.filter((r) => r.senderId !== sender.id);
      if (event.emoji) message.reactions.push({ senderId: sender.id, emoji: event.emoji, at: event.at });
    }
  }

  private trackSequence(conversation: Conversation, sequence: number | null) {
    if (sequence === null) return;
    // A late arrival fills (part of) a gap.
    for (const gap of [...conversation.gaps]) {
      if (sequence > gap.after && sequence < gap.before) {
        conversation.gaps.splice(conversation.gaps.indexOf(gap), 1);
        if (sequence - 1 > gap.after) conversation.gaps.push({ after: gap.after, before: sequence });
        if (gap.before - 1 > sequence) conversation.gaps.push({ after: sequence, before: gap.before });
      }
    }
    const last = conversation.lastSequence;
    if (last !== null && sequence > last + 1) conversation.gaps.push({ after: last, before: sequence });
    if (last === null || sequence > last) conversation.lastSequence = sequence;
  }

  private conversation(account: CommAccount, kind: ProviderKind, event: Extract<NormalizedEvent, { type: "message" }>) {
    const mine = [...this.conversations.values()].filter((c) => c.accountId === account.id && c.merchantId === account.merchantId);
    const known = mine.find((c) => (c.providerKind === kind && c.providerConversationId === event.providerConversationId) || c.aliases.some((a) => a.providerKind === kind && a.providerConversationId === event.providerConversationId));
    if (known) {
      if (event.conversationTitle) known.title = event.conversationTitle;
      return known;
    }
    // After a provider switch the same chat arrives under a new id. Match only a direct chat from an earlier
    // provider on this account whose counterpart number is the same; names are never evidence.
    const phone = normalisePhone(event.counterpartPhone);
    const candidates = event.conversationKind === "direct" && phone ? mine.filter((c) => c.kind === "direct" && c.providerKind !== kind && !c.aliases.some((a) => a.providerKind === kind) && this.counterpartPhones(c).has(phone)) : [];
    if (candidates.length === 1) {
      candidates[0].aliases.push({ providerKind: kind, providerConversationId: event.providerConversationId, basis: "Same counterpart number on the same account after a provider switch" });
      return candidates[0];
    }
    const conversation: Conversation = { id: randomUUID(), merchantId: account.merchantId, accountId: account.id, providerConversationId: event.providerConversationId, providerKind: kind, aliases: [], possibleSameAs: candidates.map((c) => c.id), kind: event.conversationKind, title: event.conversationTitle, counterpartPhone: event.conversationKind === "direct" ? phone : null, participantIds: [], access: "lab_reviewers", lastSequence: null, gaps: [] };
    this.conversations.set(conversation.id, conversation);
    return conversation;
  }

  private counterpartPhones(conversation: Conversation) {
    return new Set(conversation.participantIds.map((id) => this.identities.get(id)).filter((i) => i && !i.isBusiness && i.phone).map((i) => i!.phone!));
  }

  /** Identities are per account and per provider: provider identity ids are provider-local. */
  private identity(account: CommAccount, kind: ProviderKind, who: ProviderIdentity, isBusiness: boolean) {
    for (const i of this.identities.values()) if (i.accountId === account.id && i.providerKind === kind && i.providerIdentityId === who.providerIdentityId) {
      if (who.displayName) i.displayName = who.displayName;
      return i;
    }
    const identity: Identity = { id: randomUUID(), merchantId: account.merchantId, accountId: account.id, providerKind: kind, providerIdentityId: who.providerIdentityId, phone: normalisePhone(who.phone), displayName: who.displayName, isBusiness };
    this.identities.set(identity.id, identity);
    return identity;
  }

  private handleProviderError(account: CommAccount, error: unknown) {
    if (error instanceof ProviderError && error.kind === "revoked") this.setState(account, "revoked", error.message);
    else if (error instanceof ProviderError && error.kind === "auth") this.setState(account, "disconnected", error.message);
    else this.setState(account, "degraded", (error as Error).message);
  }

  private setState(account: CommAccount, state: CommAccount["state"], reason: string) {
    if (account.state === "revoked") return; // revocation is final; reconnecting means a new account
    account.state = state;
    account.stateReason = reason;
  }

  /** True while `provider` is still the account's live connection: not replaced, revoked or deleted. */
  private owns(account: CommAccount, provider: CommunicationProvider) {
    return () => this.accounts.get(account.id) === account && this.providers.get(account.id) === provider && account.state !== "revoked";
  }

  private account(id: string) {
    const account = this.accounts.get(id);
    if (!account) throw Error("Unknown account");
    return account;
  }

  private providerOf(accountId: string, kind: ProviderKind) {
    return this.accounts.get(accountId)?.providerKind === kind ? this.providers.get(accountId) : this.retired.get(`${accountId}:${kind}`);
  }

  private providerFor(id: string) {
    const provider = this.providers.get(id);
    if (!provider) throw Error("No provider for account");
    return provider;
  }

  private now() {
    return this.clock().toISOString();
  }
}

/** Windows PE ("MZ") or ELF headers. */
function looksExecutable(bytes: Uint8Array) {
  const head = Buffer.from(bytes.subarray(0, 4)).toString("hex");
  return head.startsWith("4d5a") || head === "7f454c46";
}

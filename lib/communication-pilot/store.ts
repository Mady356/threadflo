import type { CommsDB } from "@/lib/communications/db";
import type { NormalizedEvent } from "@/lib/communication-lab/types";
import { parsePolicy, type ChatPolicy } from "./policy";

/**
 * Durable storage for the pilot: accounts, and the events each account was
 * allowed to keep. The engine is rebuilt from these events on read, so the
 * well-tested in-memory engine stays the single place where messages,
 * edits, deletions and statuses are interpreted.
 */

export type PilotProviderKind = "meta_cloud_api" | "periskope";

export type PilotAccount = {
  id: string;
  label: string;
  providerKind: PilotProviderKind;
  routingKey: string;
  ownerUserId: string;
  viewerUserIds: string[];
  chatPolicy: ChatPolicy;
  consent: { grantedBy: string; grantedAt: string; scope: string };
  retentionDays: number;
  state: "active" | "revoked";
  createdAt: string;
};

export type StoredEvent = { seq: number; accountId: string; providerKind: PilotProviderKind; via: "webhook" | "history"; event: NormalizedEvent };
export type IngestCounts = { kept: number; duplicate: number; skippedChat: number; skippedGroup: number; skippedUnknown: number; rejected: number };

export interface PilotStore {
  accounts(): Promise<PilotAccount[]>;
  accountByRoute(providerKind: PilotProviderKind, routingKey: string): Promise<PilotAccount | null>;
  /** Provider message ids already stored for the account, so updates to them can be kept. */
  knownMessageIds(accountId: string, ids: string[]): Promise<Set<string>>;
  /** Insert events, skipping ones already stored (same account, provider, event key). Returns how many were new. */
  append(account: PilotAccount, via: StoredEvent["via"], events: NormalizedEvent[]): Promise<number>;
  events(accountId: string): Promise<StoredEvent[]>;
  log(accountId: string | null, providerKind: string, via: StoredEvent["via"], counts: IngestCounts, detail?: string | null): Promise<void>;
  recentLog(accountId: string, limit: number): Promise<(IngestCounts & { via: string; receivedAt: string; detail: string | null })[]>;
  setPolicy(accountId: string, policy: ChatPolicy): Promise<void>;
  /** Delete everything stored for one chat. Returns events deleted. */
  forgetChat(accountId: string, conversationKey: string): Promise<number>;
}

const occurredAt = (e: NormalizedEvent) => (e.type === "message" ? e.sentAt : e.type === "edit" ? e.editedAt : e.type === "delete" ? e.deletedAt : e.at);

const toAccount = (r: Record<string, any>): PilotAccount => ({
  id: r.id,
  label: r.label,
  providerKind: r.provider_kind,
  routingKey: r.routing_key,
  ownerUserId: r.owner_user_id,
  viewerUserIds: Array.isArray(r.viewer_user_ids) ? r.viewer_user_ids.map(String) : [],
  chatPolicy: parsePolicy(r.chat_policy),
  consent: r.consent,
  retentionDays: Number(r.retention_days),
  state: r.state,
  createdAt: new Date(r.created_at).toISOString(),
});

export class DbPilotStore implements PilotStore {
  constructor(private db: CommsDB) {}

  async accounts() {
    return (await this.db.select("comms_pilot_accounts", {}, { order: [["created_at", "asc"]] })).map(toAccount);
  }

  async accountByRoute(providerKind: PilotProviderKind, routingKey: string) {
    const [row] = await this.db.select("comms_pilot_accounts", { provider_kind: providerKind, routing_key: routingKey }, { limit: 1 });
    return row ? toAccount(row) : null;
  }

  async knownMessageIds(accountId: string, ids: string[]) {
    const found = new Set<string>();
    for (let i = 0; i < ids.length; i += 200) {
      const rows = await this.db.select<{ provider_message_id: string }>("comms_pilot_events", { account_id: accountId, provider_message_id: { in: ids.slice(i, i + 200) } }, { columns: "provider_message_id" });
      for (const r of rows) found.add(r.provider_message_id);
    }
    return found;
  }

  async append(account: PilotAccount, via: StoredEvent["via"], events: NormalizedEvent[]) {
    let inserted = 0;
    for (let i = 0; i < events.length; i += 200) {
      const rows = events.slice(i, i + 200).map((event) => ({
        account_id: account.id,
        provider_kind: account.providerKind,
        provider_event_key: event.providerEventKey,
        provider_message_id: "providerMessageId" in event ? event.providerMessageId : null,
        conversation_key: event.type === "message" ? event.providerConversationId : null,
        event_type: event.type,
        event,
        via,
        occurred_at: occurredAt(event),
      }));
      inserted += (await this.db.insert("comms_pilot_events", rows, { onConflict: ["account_id", "provider_kind", "provider_event_key"], ignoreDuplicates: true })).length;
    }
    return inserted;
  }

  /** Every stored event in arrival order, read in pages (the Supabase API caps a single read). */
  async events(accountId: string) {
    const out: StoredEvent[] = [];
    let after = 0;
    for (;;) {
      const rows = await this.db.select("comms_pilot_events", { account_id: accountId, seq: { gt: after } }, { order: [["seq", "asc"]], limit: 1000, columns: "seq,account_id,provider_kind,via,event" });
      for (const r of rows) out.push({ seq: Number(r.seq), accountId: r.account_id, providerKind: r.provider_kind, via: r.via, event: typeof r.event === "string" ? JSON.parse(r.event) : r.event });
      if (rows.length < 1000) return out;
      after = Number(rows.at(-1)!.seq);
    }
  }

  async log(accountId: string | null, providerKind: string, via: StoredEvent["via"], c: IngestCounts, detail: string | null = null) {
    await this.db.insert("comms_pilot_ingest_log", { account_id: accountId, provider_kind: providerKind, via, kept: c.kept, duplicate: c.duplicate, skipped_chat: c.skippedChat, skipped_group: c.skippedGroup, skipped_unknown: c.skippedUnknown, rejected: c.rejected, detail: detail?.slice(0, 300) ?? null });
  }

  async recentLog(accountId: string, limit: number) {
    const rows = await this.db.select("comms_pilot_ingest_log", { account_id: accountId }, { order: [["received_at", "desc"]], limit });
    return rows.map((r) => ({ via: r.via, receivedAt: new Date(r.received_at).toISOString(), detail: r.detail, kept: r.kept, duplicate: r.duplicate, skippedChat: r.skipped_chat, skippedGroup: r.skipped_group, skippedUnknown: r.skipped_unknown, rejected: r.rejected }));
  }

  async setPolicy(accountId: string, policy: ChatPolicy) {
    await this.db.update("comms_pilot_accounts", { id: accountId }, { chat_policy: policy });
  }

  async forgetChat(accountId: string, conversationKey: string) {
    return Number(await this.db.rpcValue<number>("comms_pilot_forget_chat", { p_account: accountId, p_conversation_key: conversationKey }));
  }
}

/** Same contract in memory, for tests and local runs without a database. */
export class MemoryPilotStore implements PilotStore {
  rows: (StoredEvent & { key: string })[] = [];
  logs: (IngestCounts & { accountId: string | null; via: string; receivedAt: string; detail: string | null })[] = [];
  constructor(public list: PilotAccount[] = []) {}

  async accounts() {
    return this.list;
  }
  async accountByRoute(providerKind: PilotProviderKind, routingKey: string) {
    return this.list.find((a) => a.providerKind === providerKind && a.routingKey === routingKey) ?? null;
  }
  async knownMessageIds(accountId: string, ids: string[]) {
    const want = new Set(ids);
    return new Set(this.rows.filter((r) => r.accountId === accountId && "providerMessageId" in r.event && want.has(r.event.providerMessageId)).map((r) => (r.event as { providerMessageId: string }).providerMessageId));
  }
  async append(account: PilotAccount, via: StoredEvent["via"], events: NormalizedEvent[]) {
    let n = 0;
    for (const event of events) {
      const key = `${account.id}:${account.providerKind}:${event.providerEventKey}`;
      if (this.rows.some((r) => r.key === key)) continue;
      this.rows.push({ key, seq: this.rows.length + 1, accountId: account.id, providerKind: account.providerKind, via, event: structuredClone(event) });
      n++;
    }
    return n;
  }
  async events(accountId: string) {
    return this.rows.filter((r) => r.accountId === accountId).map(({ key: _key, ...r }) => r);
  }
  async log(accountId: string | null, _kind: string, via: StoredEvent["via"], c: IngestCounts, detail: string | null = null) {
    this.logs.push({ ...c, accountId, via, receivedAt: new Date().toISOString(), detail });
  }
  async recentLog(accountId: string, limit: number) {
    return this.logs.filter((l) => l.accountId === accountId).slice(-limit).reverse();
  }
  async setPolicy(accountId: string, policy: ChatPolicy) {
    const a = this.list.find((x) => x.id === accountId);
    if (a) a.chatPolicy = policy;
  }
  async forgetChat(accountId: string, conversationKey: string) {
    const ids = new Set(this.rows.filter((r) => r.accountId === accountId && r.event.type === "message" && r.event.providerConversationId === conversationKey).map((r) => (r.event as { providerMessageId: string }).providerMessageId));
    const before = this.rows.length;
    this.rows = this.rows.filter((r) => !(r.accountId === accountId && ((r.event.type === "message" && r.event.providerConversationId === conversationKey) || ("providerMessageId" in r.event && ids.has(r.event.providerMessageId)))));
    return before - this.rows.length;
  }
}

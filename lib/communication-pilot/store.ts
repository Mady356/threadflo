import type { NormalizedEvent } from "@/lib/communication-lab/types";
import { parsePolicy, type ChatPolicy } from "./policy";

/**
 * Durable storage for the pilot: accounts, and the events each account was
 * allowed to keep. The engine is rebuilt from these events on read, so the
 * well-tested in-memory engine stays the single place where messages,
 * edits, deletions and statuses are interpreted.
 */

export type PilotProviderKind = "meta_cloud_api" | "periskope" | "linked_device";

/** What the Mac says about its WhatsApp connection. Everything after "connected" has stopped and needs its owner. */
export const connectorStates = ["connecting", "connected", "logged_out", "restricted", "replaced", "outdated", "wrong_number"] as const;
export type ConnectorState = (typeof connectorStates)[number];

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
  /** Linked-device accounts only. */
  connector?: { hasKey: boolean; state: ConnectorState | null; seenAt: string | null; connectedAt: string | null };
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
  accountByConnectorKey(hash: string): Promise<PilotAccount | null>;
  /** Replaces any earlier key, and clears what the earlier connection reported. */
  setConnectorKey(accountId: string, hash: string): Promise<void>;
  connectorSeen(accountId: string, state: ConnectorState): Promise<void>;
  /** One line per stored 1:1 chat: who wrote when. Enough for the outreach status without reading message text. */
  chatSummaries(accountIds: string[]): Promise<ChatSummary[]>;
  /** One line per stored group: who wrote last, and the first time someone asked us since we last wrote. No text or names. */
  groupSummaries(accountIds: string[]): Promise<GroupSummary[]>;
  /** The hash HQ keeps of the Mac's key, to make the link to the page on that Mac. Never sent to a browser. */
  connectorKeyHash(accountId: string): Promise<string | null>;
}

export type GroupSummary = { accountId: string; conversationKey: string; lastOurs: string | null; lastTheirs: string | null; askedAt: string | null };

export type ChatSummary = {
  accountId: string; conversationKey: string; phone: string | null; firstAt: string; startedByUs: boolean;
  lastOurs: string | null; lastTheirs: string | null; ours: number; theirs: number; firstOursAt: string | null;
};

const occurredAt = (e: NormalizedEvent) => (e.type === "message" ? e.sentAt : e.type === "edit" ? e.editedAt : e.type === "delete" ? e.deletedAt : e.at);

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

const toAccount = (r: Record<string, any>): PilotAccount => ({
  id: r.id,
  label: r.label,
  providerKind: r.provider_kind,
  routingKey: r.routing_key,
  ownerUserId: String(r.owner_user_id).toLowerCase(),
  viewerUserIds: Array.isArray(r.viewer_user_ids) ? r.viewer_user_ids.map((v: unknown) => String(v).toLowerCase()) : [],
  chatPolicy: parsePolicy(r.chat_policy, { stored: true }),
  consent: r.consent,
  retentionDays: Number(r.retention_days),
  state: r.state,
  createdAt: new Date(r.created_at).toISOString(),
  ...(r.provider_kind === "linked_device" && { connector: { hasKey: Boolean(r.connector_key_hash), state: r.connector_state ?? null, seenAt: iso(r.connector_seen_at), connectedAt: iso(r.connector_connected_at) } }),
});

type Sql = { query: <R = Record<string, any>>(text: string, params?: unknown[]) => Promise<{ rows: R[] }> };

/** HQ's own database (schema threadflo_hq, supabase/hq/009_whatsapp.sql), through the HQ runtime login. */
export class SqlPilotStore implements PilotStore {
  constructor(private db: Sql, private schema = "threadflo_hq") {
    if (!/^[a-z_][a-z0-9_]*$/.test(schema)) throw Error("Invalid schema");
  }
  private t(name: "accounts" | "events" | "ingest_log") {
    return `${this.schema}.whatsapp_${name}`;
  }

  async accounts() {
    return (await this.db.query(`select * from ${this.t("accounts")} order by created_at`)).rows.map(toAccount);
  }

  async accountByRoute(providerKind: PilotProviderKind, routingKey: string) {
    const { rows: [row] } = await this.db.query(`select * from ${this.t("accounts")} where provider_kind = $1 and routing_key = $2`, [providerKind, routingKey]);
    return row ? toAccount(row) : null;
  }

  async knownMessageIds(accountId: string, ids: string[]) {
    if (!ids.length) return new Set<string>();
    const { rows } = await this.db.query<{ provider_message_id: string }>(
      `select distinct provider_message_id from ${this.t("events")} where account_id = $1 and provider_message_id = any($2::text[])`, [accountId, ids]);
    return new Set(rows.map((r) => r.provider_message_id));
  }

  async append(account: PilotAccount, via: StoredEvent["via"], events: NormalizedEvent[]) {
    let inserted = 0;
    for (let i = 0; i < events.length; i += 200) {
      const batch = events.slice(i, i + 200);
      const { rows } = await this.db.query(
        `insert into ${this.t("events")} (account_id, provider_kind, provider_event_key, provider_message_id, conversation_key, event_type, event, via, occurred_at)
         select $1, $2, x.key, x.message, x.conversation, x.type, x.event, $3, x.at
         from jsonb_to_recordset($4::jsonb) as x(key text, message text, conversation text, type text, event jsonb, at timestamptz)
         on conflict (account_id, provider_kind, provider_event_key) do nothing returning seq`,
        [account.id, account.providerKind, via, JSON.stringify(batch.map((event) => ({
          key: event.providerEventKey,
          message: "providerMessageId" in event ? event.providerMessageId : null,
          conversation: event.type === "message" ? event.providerConversationId : null,
          type: event.type,
          event,
          at: occurredAt(event),
        })))]);
      inserted += rows.length;
    }
    return inserted;
  }

  async events(accountId: string) {
    const out: StoredEvent[] = [];
    let after = 0;
    for (;;) {
      const { rows } = await this.db.query(`select seq, account_id, provider_kind, via, event from ${this.t("events")} where account_id = $1 and seq > $2 order by seq limit 1000`, [accountId, after]);
      for (const r of rows) out.push({ seq: Number(r.seq), accountId: r.account_id, providerKind: r.provider_kind, via: r.via, event: typeof r.event === "string" ? JSON.parse(r.event) : r.event });
      if (rows.length < 1000) return out;
      after = Number(rows.at(-1)!.seq);
    }
  }

  async log(accountId: string | null, providerKind: string, via: StoredEvent["via"], c: IngestCounts, detail: string | null = null) {
    await this.db.query(`insert into ${this.t("ingest_log")} (account_id, provider_kind, via, kept, duplicate, skipped_chat, skipped_group, skipped_unknown, rejected, detail)
      values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`, [accountId, providerKind, via, c.kept, c.duplicate, c.skippedChat, c.skippedGroup, c.skippedUnknown, c.rejected, detail?.slice(0, 300) ?? null]);
  }

  async recentLog(accountId: string, limit: number) {
    const { rows } = await this.db.query(`select * from ${this.t("ingest_log")} where account_id = $1 order by received_at desc, id desc limit $2`, [accountId, limit]);
    return rows.map((r) => ({ via: r.via, receivedAt: new Date(r.received_at).toISOString(), detail: r.detail, kept: r.kept, duplicate: r.duplicate, skippedChat: r.skipped_chat, skippedGroup: r.skipped_group, skippedUnknown: r.skipped_unknown, rejected: r.rejected }));
  }

  async setPolicy(accountId: string, policy: ChatPolicy) {
    await this.db.query(`update ${this.t("accounts")} set chat_policy = $2::jsonb where id = $1`, [accountId, JSON.stringify(policy)]);
  }

  async forgetChat(accountId: string, conversationKey: string) {
    const { rows: [r] } = await this.db.query<{ n: number }>(`select ${this.schema}.whatsapp_forget_chat($1, $2) as n`, [accountId, conversationKey]);
    return Number(r?.n ?? 0);
  }

  async accountByConnectorKey(hash: string) {
    const { rows: [row] } = await this.db.query(`select * from ${this.t("accounts")} where connector_key_hash = $1`, [hash]);
    return row ? toAccount(row) : null;
  }

  async connectorKeyHash(accountId: string) {
    const { rows: [row] } = await this.db.query<{ connector_key_hash: string | null }>(`select connector_key_hash from ${this.t("accounts")} where id = $1`, [accountId]);
    return row?.connector_key_hash ?? null;
  }

  async groupSummaries(accountIds: string[]) {
    if (!accountIds.length) return [];
    const { rows } = await this.db.query(
      `with m as (
         select account_id, conversation_key, occurred_at, event->>'fromBusiness' = 'true' as ours, coalesce(event->>'addressedToUs', 'false') = 'true' as asked
         from ${this.t("events")} where account_id = any($1::uuid[]) and event_type = 'message' and event->>'conversationKind' = 'group'
       ), g as (
         select account_id, conversation_key, max(occurred_at) filter (where ours) as last_ours, max(occurred_at) filter (where not ours) as last_theirs from m group by 1, 2
       )
       select g.*, (select min(m.occurred_at) from m where m.account_id = g.account_id and m.conversation_key = g.conversation_key and m.asked and not m.ours
         and (g.last_ours is null or m.occurred_at > g.last_ours)) as asked_at from g`, [accountIds]);
    return rows.map((r): GroupSummary => ({ accountId: r.account_id, conversationKey: r.conversation_key, lastOurs: iso(r.last_ours), lastTheirs: iso(r.last_theirs), askedAt: iso(r.asked_at) }));
  }

  async setConnectorKey(accountId: string, hash: string) {
    await this.db.query(`update ${this.t("accounts")} set connector_key_hash = $2, connector_state = null, connector_seen_at = null, connector_connected_at = null where id = $1`, [accountId, hash]);
  }

  async connectorSeen(accountId: string, state: ConnectorState) {
    await this.db.query(`update ${this.t("accounts")} set connector_state = $2, connector_seen_at = clock_timestamp(),
      connector_connected_at = case when $2 = 'connected' then clock_timestamp() else connector_connected_at end where id = $1`, [accountId, state]);
  }

  async chatSummaries(accountIds: string[]) {
    if (!accountIds.length) return [];
    const { rows } = await this.db.query(
      `select account_id, conversation_key,
         min(occurred_at) as first_at,
         (array_agg(event->>'fromBusiness' order by occurred_at, seq))[1] = 'true' as first_ours,
         max(occurred_at) filter (where event->>'fromBusiness' = 'true') as last_ours,
         max(occurred_at) filter (where event->>'fromBusiness' = 'false') as last_theirs,
         count(*) filter (where event->>'fromBusiness' = 'true')::int as ours,
         count(*) filter (where event->>'fromBusiness' = 'false')::int as theirs,
         min(occurred_at) filter (where event->>'fromBusiness' = 'true') as first_ours_at,
         (array_agg(event->>'counterpartPhone') filter (where event->>'counterpartPhone' is not null))[1] as phone
       from ${this.t("events")}
       where account_id = any($1::uuid[]) and event_type = 'message' and event->>'conversationKind' = 'direct'
       group by account_id, conversation_key`, [accountIds]);
    return rows.map(toSummary);
  }
}

const toSummary = (r: Record<string, any>): ChatSummary => ({
  accountId: r.account_id, conversationKey: r.conversation_key, phone: r.phone ?? null, firstAt: iso(r.first_at)!, startedByUs: Boolean(r.first_ours),
  lastOurs: iso(r.last_ours), lastTheirs: iso(r.last_theirs), ours: Number(r.ours), theirs: Number(r.theirs), firstOursAt: iso(r.first_ours_at),
});

/** Same contract in memory, for tests and local runs without a database. */
export class MemoryPilotStore implements PilotStore {
  rows: (StoredEvent & { key: string })[] = [];
  logs: (IngestCounts & { accountId: string | null; via: string; receivedAt: string; detail: string | null })[] = [];
  keys = new Map<string, string>(); // account id → connector key hash
  constructor(public list: PilotAccount[] = [], private clock: () => Date = () => new Date()) {}

  async accountByConnectorKey(hash: string) {
    return this.list.find((a) => this.keys.get(a.id) === hash) ?? null;
  }
  async setConnectorKey(accountId: string, hash: string) {
    this.keys.set(accountId, hash);
    const a = this.list.find((x) => x.id === accountId);
    if (a) a.connector = { hasKey: true, state: null, seenAt: null, connectedAt: null };
  }
  async connectorKeyHash(accountId: string) {
    return this.keys.get(accountId) ?? null;
  }
  async groupSummaries(accountIds: string[]) {
    const out = new Map<string, GroupSummary>();
    const rows = this.rows.flatMap((r) => (accountIds.includes(r.accountId) && r.event.type === "message" && r.event.conversationKind === "group" ? [{ accountId: r.accountId, e: r.event }] : []));
    for (const { accountId, e } of rows.sort((a, b) => a.e.sentAt.localeCompare(b.e.sentAt))) {
      const key = `${accountId}:${e.providerConversationId}`;
      const s = out.get(key) ?? { accountId, conversationKey: e.providerConversationId, lastOurs: null, lastTheirs: null, askedAt: null };
      if (e.fromBusiness) { s.lastOurs = e.sentAt; s.askedAt = null; } else { s.lastTheirs = e.sentAt; if (e.addressedToUs) s.askedAt ??= e.sentAt; }
      out.set(key, s);
    }
    return [...out.values()];
  }
  async connectorSeen(accountId: string, state: ConnectorState) {
    const a = this.list.find((x) => x.id === accountId);
    const now = this.clock().toISOString();
    if (a) a.connector = { hasKey: true, state, seenAt: now, connectedAt: state === "connected" ? now : a.connector?.connectedAt ?? null };
  }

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
  async chatSummaries(accountIds: string[]) {
    const out = new Map<string, ChatSummary>();
    for (const r of [...this.rows].sort((a, b) => occurredAt(a.event).localeCompare(occurredAt(b.event)) || a.seq - b.seq)) {
      if (!accountIds.includes(r.accountId) || r.event.type !== "message" || r.event.conversationKind !== "direct") continue;
      const e = r.event;
      const key = `${r.accountId}:${e.providerConversationId}`;
      const s = out.get(key) ?? { accountId: r.accountId, conversationKey: e.providerConversationId, phone: e.counterpartPhone, firstAt: e.sentAt, startedByUs: e.fromBusiness, lastOurs: null, lastTheirs: null, ours: 0, theirs: 0, firstOursAt: null };
      if (e.fromBusiness) { s.ours++; s.lastOurs = e.sentAt; s.firstOursAt ??= e.sentAt; } else { s.theirs++; s.lastTheirs = e.sentAt; }
      s.phone ??= e.counterpartPhone;
      out.set(key, s);
    }
    return [...out.values()];
  }
  async forgetChat(accountId: string, conversationKey: string) {
    const ids = new Set(this.rows.filter((r) => r.accountId === accountId && r.event.type === "message" && r.event.providerConversationId === conversationKey).map((r) => (r.event as { providerMessageId: string }).providerMessageId));
    const before = this.rows.length;
    this.rows = this.rows.filter((r) => !(r.accountId === accountId && ((r.event.type === "message" && r.event.providerConversationId === conversationKey) || ("providerMessageId" in r.event && ids.has(r.event.providerMessageId)))));
    return before - this.rows.length;
  }
}

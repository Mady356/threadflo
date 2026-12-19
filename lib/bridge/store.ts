import { randomUUID } from "crypto";
import { createSupabaseAdminClient, hasSupabaseAdminClient } from "@/lib/supabase/admin";
import type { LocationRow, PrintJobRow, SyncJobRow } from "./types";

/**
 * Minimal data access used by the Bridge service.
 *
 * Tenant isolation is enforced here, not left to each caller: any read, update
 * or delete on a scoped table must filter on business_id, and any insert must
 * carry one. The only exceptions are explicit `unscoped` lookups used to
 * authenticate a device or redeem a pairing code, where the business is what
 * we're trying to discover.
 */

export type Primitive = string | number | boolean;
export type Cond = { eq?: Primitive | null; neq?: Primitive; in?: Primitive[]; gte?: string | number; lt?: string | number; isNull?: boolean };
export type Filter = Record<string, Primitive | null | Primitive[] | Cond>;
export type SelectOptions = { columns?: string; order?: { column: string; ascending?: boolean }[]; limit?: number; unscoped?: string };

export type BridgeTable =
  | "bridge_automation"
  | "bridge_sale_outbox"
  | "bridge_purchase_outbox"
  | "bridge_financial_outbox"
  | "bridge_receipt_links"
  | "bridge_source_records"
  | "bridge_current_source_records"
  | "bridge_source_snapshots"
  | "bridge_reconciliation_baselines"
  | "bridge_receipt_evidence"
  | "bridge_settings"
  | "bridge_devices"
  | "bridge_capabilities"
  | "bridge_connections"
  | "bridge_pairing_codes"
  | "printer_profiles"
  | "printers"
  | "label_templates"
  | "print_jobs"
  | "print_job_attempts"
  | "erp_connections"
  | "erp_capabilities"
  | "erp_mappings"
  | "sync_jobs"
  | "sync_attempts"
  | "sync_cursors"
  | "connector_logs"
  | "bridge_events";

const UNSCOPED_TABLES = new Set<BridgeTable>(["printer_profiles"]);

export class BridgeStoreError extends Error {
  constructor(message: string, readonly code?: string) {
    super(message);
  }
}

export class TenantScopeError extends Error {}

export interface BridgeStore {
  readonly kind: "supabase" | "memory";
  select<T>(table: BridgeTable, filter: Filter, options?: SelectOptions): Promise<T[]>;
  count(table: BridgeTable, filter: Filter): Promise<number>;
  insert<T>(table: BridgeTable, rows: Record<string, unknown> | Record<string, unknown>[]): Promise<T[]>;
  update<T>(table: BridgeTable, filter: Filter, patch: Record<string, unknown>, options?: { unscoped?: string }): Promise<T[]>;
  upsert<T>(table: BridgeTable, row: Record<string, unknown>, onConflict: string[]): Promise<T>;
  remove(table: BridgeTable, filter: Filter): Promise<void>;
  claimPrintJobs(businessId: string, deviceId: string, limit: number, leaseSeconds: number): Promise<PrintJobRow[]>;
  claimSyncJobs(businessId: string, deviceId: string, limit: number, leaseSeconds: number): Promise<SyncJobRow[]>;
  listLocations(businessId: string): Promise<LocationRow[]>;
}

function assertScoped(table: BridgeTable, filter: Filter, unscoped?: string) {
  if (UNSCOPED_TABLES.has(table) || unscoped) return;
  const scope = filter.business_id;
  const ok = typeof scope === "string" ? scope.length > 0 : Boolean(scope && typeof scope === "object" && !Array.isArray(scope) && (scope as Cond).eq);
  if (!ok) throw new TenantScopeError(`Query on ${table} is missing business_id scope.`);
}

function assertRowsScoped(table: BridgeTable, rows: Record<string, unknown>[]) {
  if (UNSCOPED_TABLES.has(table)) return;
  for (const row of rows) {
    if (typeof row.business_id !== "string" || !row.business_id) throw new TenantScopeError(`Insert into ${table} is missing business_id.`);
  }
}

const asCond = (value: Filter[string]): Cond => {
  if (value === null) return { isNull: true };
  if (Array.isArray(value)) return { in: value };
  if (typeof value === "object") return value as Cond;
  return { eq: value };
};

// ---------------------------------------------------------------------------
// Memory store — local development and tests only.
// ---------------------------------------------------------------------------

type Row = Record<string, unknown>;

const TABLE_DEFAULTS: Partial<Record<BridgeTable, Row>> = {
  bridge_settings: { settings: {}, onboarding_selection: [], onboarding_completed_at: null, updated_by: null },
  bridge_devices: { location_id: null, os: "windows", os_version: null, bridge_version: null, token_version: 1, paired_by: null, last_seen_at: null, last_ip: null, health: {}, discovered_printers: [], discovered_at: null, discovery_requested_at: null, revoked_at: null, revoked_by: null },
  bridge_pairing_codes: { location_id: null, redeemed_at: null, device_id: null, failed_attempts: 0 },
  printers: { location_id: null, profile_id: null, dpi: 203, status: "unknown", status_detail: null, last_status_at: null, archived_at: null, created_by: null },
  label_templates: { kind: "custom", gap_mm: 3, elements: [], version: 1, archived_at: null, created_by: null },
  print_jobs: { operator_outcome: null, location_id: null, kind: "labels", requested_by: null, requested_by_name: null, requested_from: "threadflo_web", template_id: null, template_snapshot: null, entity_type: null, entity_id: null, payload: [], labels_printed: 0, status: "queued", held_reason: null, idempotency_key: null, claimed_by_device_id: null, claimed_at: null, lease_expires_at: null, attempt_count: 0, started_at: null, completed_at: null, error_code: null, error_message: null },
  print_job_attempts: { labels_from: 0, labels_printed: 0, status: "claimed", finished_at: null, error_code: null, error_detail: null },
  erp_connections: { is_primary: false, status: "pending_setup", device_id: null, config: {}, secret_ciphertext: null, last_sync_at: null, last_health_at: null, last_error_code: null, last_error_message: null, created_by: null, disconnected_at: null },
  sync_jobs: { connection_id: null, device_id: null, entity_type: null, entity_id: null, request: {}, result: null, is_idempotent: false, status: "queued", idempotency_key: null, attempt_count: 0, max_attempts: 3, claimed_by_device_id: null, claimed_at: null, lease_expires_at: null, started_at: null, completed_at: null, error_code: null, error_message: null, error_detail: null, requested_by: null },
  sync_attempts: { status: "running", finished_at: null, error_code: null, error_detail: null },
  connector_logs: { connection_id: null, device_id: null, level: "info", detail: null },
  bridge_events: { tone: "neutral", audit: false, actor_user_id: null, device_id: null, ref_type: null, ref_id: null, detail: null },
};

const NO_ID_TABLES = new Set<BridgeTable>(["bridge_settings", "erp_capabilities", "sync_cursors", "printer_profiles"]);
const TIMESTAMP_COLUMNS = ["created_at", "updated_at"] as const;

function matches(row: Row, filter: Filter) {
  return Object.entries(filter).every(([column, raw]) => {
    const cond = asCond(raw);
    const value = row[column];
    if (cond.isNull === true && value != null) return false;
    if (cond.isNull === false && value == null) return false;
    if ("eq" in cond && cond.eq !== undefined) {
      if (cond.eq === null ? value != null : value !== cond.eq) return false;
    }
    if (cond.neq !== undefined && value === cond.neq) return false;
    if (cond.in && !cond.in.includes(value as Primitive)) return false;
    if (cond.gte !== undefined && !(value != null && (value as string | number) >= cond.gte)) return false;
    if (cond.lt !== undefined && !(value != null && (value as string | number) < cond.lt)) return false;
    return true;
  });
}

const clone = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

export class MemoryBridgeStore implements BridgeStore {
  readonly kind = "memory" as const;
  readonly tables = new Map<BridgeTable, Row[]>();
  readonly locations = new Map<string, LocationRow[]>();
  readonly seeded = new Set<string>();

  private rows(table: BridgeTable) {
    let list = this.tables.get(table);
    if (!list) {
      list = [];
      this.tables.set(table, list);
    }
    return list;
  }

  async select<T>(table: BridgeTable, filter: Filter, options: SelectOptions = {}): Promise<T[]> {
    assertScoped(table, filter, options.unscoped);
    let out = this.rows(table).filter((r) => matches(r, filter));
    for (const o of [...(options.order ?? [])].reverse()) {
      out = [...out].sort((a, b) => {
        const av = a[o.column] as string | number | null;
        const bv = b[o.column] as string | number | null;
        if (av === bv) return 0;
        if (av == null) return 1;
        if (bv == null) return -1;
        return (av < bv ? -1 : 1) * (o.ascending === false ? -1 : 1);
      });
    }
    if (options.limit) out = out.slice(0, options.limit);
    return clone(out) as T[];
  }

  async count(table: BridgeTable, filter: Filter) {
    assertScoped(table, filter);
    return this.rows(table).filter((r) => matches(r, filter)).length;
  }

  async insert<T>(table: BridgeTable, input: Row | Row[]): Promise<T[]> {
    const list = Array.isArray(input) ? input : [input];
    assertRowsScoped(table, list);
    const now = new Date().toISOString();
    const created = list.map((row) => {
      const full: Row = { ...(TABLE_DEFAULTS[table] ?? {}), ...clone(row) };
      if (!NO_ID_TABLES.has(table) && !full.id) full.id = randomUUID();
      for (const c of TIMESTAMP_COLUMNS) if (full[c] === undefined) full[c] = now;
      if (table === "print_job_attempts" && !full.started_at) full.started_at = now;
      if (table === "sync_attempts" && !full.started_at) full.started_at = now;
      if (table === "sync_jobs" && !full.next_attempt_at) full.next_attempt_at = now;
      if (table === "bridge_devices" && !full.paired_at) full.paired_at = now;
      if (table === "bridge_connections") {
        full.connected_at ??= now;
        full.last_seen_at ??= now;
      }
      this.checkUnique(table, full);
      return full;
    });
    this.rows(table).push(...created);
    return clone(created) as T[];
  }

  /** Mirrors the unique indexes the service relies on. */
  private checkUnique(table: BridgeTable, row: Row) {
    const existing = this.rows(table);
    const clash = (pred: (r: Row) => boolean) => {
      if (existing.some(pred)) throw new BridgeStoreError(`duplicate key in ${table}`, "23505");
    };
    if ((table === "print_jobs" || table === "sync_jobs") && row.idempotency_key) {
      clash((r) => r.business_id === row.business_id && r.idempotency_key === row.idempotency_key);
    }
    if (table === "erp_connections" && row.is_primary && !row.disconnected_at) {
      clash((r) => r.business_id === row.business_id && r.is_primary === true && !r.disconnected_at);
    }
    if (table === "printers" && !row.archived_at) {
      clash((r) => r.device_id === row.device_id && r.system_name === row.system_name && !r.archived_at);
    }
    if (table === "bridge_pairing_codes") clash((r) => r.code_hash === row.code_hash);
  }

  async update<T>(table: BridgeTable, filter: Filter, patch: Row, options: { unscoped?: string } = {}): Promise<T[]> {
    assertScoped(table, filter, options.unscoped);
    const now = new Date().toISOString();
    const updated: Row[] = [];
    for (const row of this.rows(table)) {
      if (!matches(row, filter)) continue;
      Object.assign(row, clone(patch));
      if ("updated_at" in row) row.updated_at = now;
      updated.push(row);
    }
    return clone(updated) as T[];
  }

  async upsert<T>(table: BridgeTable, row: Row, onConflict: string[]): Promise<T> {
    assertRowsScoped(table, [row]);
    const filter: Filter = Object.fromEntries(onConflict.map((c) => [c, row[c] as Primitive]));
    if (!filter.business_id && row.business_id) filter.business_id = row.business_id as string;
    const existing = this.rows(table).find((r) => matches(r, filter));
    if (existing) {
      Object.assign(existing, clone(row));
      if ("updated_at" in existing) existing.updated_at = new Date().toISOString();
      return clone(existing) as T;
    }
    return (await this.insert<T>(table, row))[0];
  }

  async remove(table: BridgeTable, filter: Filter) {
    assertScoped(table, filter);
    this.tables.set(table, this.rows(table).filter((r) => !matches(r, filter)));
  }

  /** Same semantics as bridge_claim_print_jobs() in the migration. */
  async claimPrintJobs(businessId: string, deviceId: string, limit: number, leaseSeconds: number): Promise<PrintJobRow[]> {
    const now = new Date();
    const nowIso = now.toISOString();
    const jobs = this.rows("print_jobs") as unknown as PrintJobRow[];
    const attempts = this.rows("print_job_attempts") as unknown as PrintJobAttemptLike[];
    for (const job of jobs) {
      if (job.business_id !== businessId || !["claimed", "printing"].includes(job.status) || !job.lease_expires_at || job.lease_expires_at >= nowIso) continue;
      const safe = job.status === "claimed" && job.labels_printed === 0;
      const attempt = attempts.find((a) => a.job_id === job.id && a.attempt_no === job.attempt_count);
      if (attempt) Object.assign(attempt, { status: "abandoned", finished_at: nowIso });
      Object.assign(job, safe
        ? { status: "queued", claimed_by_device_id: null, lease_expires_at: null, error_code: null, error_message: null }
        : { status: "failed", lease_expires_at: null, error_code: "interrupted", error_message: "Printing stopped before every label was printed." });
    }
    const device = (this.rows("bridge_devices") as Row[]).find((d) => d.id === deviceId && d.business_id === businessId && !d.revoked_at);
    if (!device) return [];
    const printers = new Set((this.rows("printers") as Row[]).filter((p) => p.business_id === businessId && p.device_id === deviceId && !p.archived_at).map((p) => p.id));
    const candidates = jobs
      .filter((j) => j.business_id === businessId && j.status === "queued" && printers.has(j.printer_id))
      .sort((a, b) => (a.kind === "test" ? 0 : 1) - (b.kind === "test" ? 0 : 1) || a.created_at.localeCompare(b.created_at))
      .slice(0, Math.max(1, Math.min(limit, 25)));
    const lease = new Date(now.getTime() + leaseSeconds * 1000).toISOString();
    for (const job of candidates) {
      Object.assign(job, { status: "claimed", claimed_by_device_id: deviceId, claimed_at: nowIso, lease_expires_at: lease, attempt_count: job.attempt_count + 1, error_code: null, error_message: null, updated_at: nowIso });
      await this.insert("print_job_attempts", { business_id: businessId, job_id: job.id, device_id: deviceId, attempt_no: job.attempt_count, labels_from: job.labels_printed });
    }
    return clone(candidates);
  }

  async claimSyncJobs(businessId: string, deviceId: string, limit: number, leaseSeconds: number): Promise<SyncJobRow[]> {
    const now = new Date();
    const nowIso = now.toISOString();
    const jobs = this.rows("sync_jobs") as unknown as SyncJobRow[];
    for (const job of jobs) {
      if (job.business_id !== businessId || job.status !== "running" || !job.lease_expires_at || job.lease_expires_at >= nowIso) continue;
      Object.assign(job, job.is_idempotent
        ? { status: "queued", lease_expires_at: null, error_code: null, error_message: null }
        : { status: "failed", lease_expires_at: null, error_code: "interrupted", error_message: "The connection dropped while this was being sent. Check the ERP before retrying." });
    }
    const device = (this.rows("bridge_devices") as Row[]).find((d) => d.id === deviceId && d.business_id === businessId && !d.revoked_at);
    if (!device) return [];
    const candidates = jobs
      .filter((j) => j.business_id === businessId && j.device_id === deviceId && j.status === "queued" && j.next_attempt_at <= nowIso)
      .sort((a, b) => (a.direction === "check" ? 0 : 1) - (b.direction === "check" ? 0 : 1) || a.next_attempt_at.localeCompare(b.next_attempt_at))
      .slice(0, Math.max(1, Math.min(limit, 25)));
    const lease = new Date(now.getTime() + leaseSeconds * 1000).toISOString();
    for (const job of candidates) {
      Object.assign(job, { status: "running", claimed_by_device_id: deviceId, claimed_at: nowIso, started_at: job.started_at ?? nowIso, lease_expires_at: lease, attempt_count: job.attempt_count + 1, updated_at: nowIso });
      await this.insert("sync_attempts", { business_id: businessId, job_id: job.id, device_id: deviceId, attempt_no: job.attempt_count });
    }
    return clone(candidates);
  }

  async listLocations(businessId: string) {
    return clone(this.locations.get(businessId) ?? []);
  }
}

type PrintJobAttemptLike = { job_id: string; attempt_no: number; status: string; finished_at: string | null };

// ---------------------------------------------------------------------------
// Supabase store — production. Uses the service role; scoping is enforced above.
// ---------------------------------------------------------------------------

type QueryBuilder = {
  eq(c: string, v: unknown): QueryBuilder;
  neq(c: string, v: unknown): QueryBuilder;
  in(c: string, v: unknown[]): QueryBuilder;
  is(c: string, v: null): QueryBuilder;
  not(c: string, op: string, v: null): QueryBuilder;
  gte(c: string, v: unknown): QueryBuilder;
  lt(c: string, v: unknown): QueryBuilder;
  order(c: string, o: { ascending: boolean }): QueryBuilder;
  limit(n: number): QueryBuilder;
};

function applyFilter<Q>(query: Q, filter: Filter): Q {
  let q = query as unknown as QueryBuilder;
  for (const [column, raw] of Object.entries(filter)) {
    const cond = asCond(raw);
    if (cond.isNull === true || cond.eq === null) q = q.is(column, null);
    if (cond.isNull === false) q = q.not(column, "is", null);
    if (cond.eq !== undefined && cond.eq !== null) q = q.eq(column, cond.eq);
    if (cond.neq !== undefined) q = q.neq(column, cond.neq);
    if (cond.in) q = q.in(column, cond.in);
    if (cond.gte !== undefined) q = q.gte(column, cond.gte);
    if (cond.lt !== undefined) q = q.lt(column, cond.lt);
  }
  return q as unknown as Q;
}

export class SupabaseBridgeStore implements BridgeStore {
  readonly kind = "supabase" as const;
  private client = createSupabaseAdminClient();

  private fail(error: { message: string; code?: string } | null, table: string): void {
    if (error) throw new BridgeStoreError(`${table}: ${error.message}`, error.code);
  }

  async select<T>(table: BridgeTable, filter: Filter, options: SelectOptions = {}): Promise<T[]> {
    assertScoped(table, filter, options.unscoped);
    let query = applyFilter(this.client.from(table).select(options.columns ?? "*"), filter);
    for (const o of options.order ?? []) query = query.order(o.column, { ascending: o.ascending !== false });
    if (options.limit) query = query.limit(options.limit);
    const { data, error } = await query;
    this.fail(error, table);
    return (data ?? []) as unknown as T[];
  }

  async count(table: BridgeTable, filter: Filter) {
    assertScoped(table, filter);
    const { count, error } = await applyFilter(this.client.from(table).select(table === "print_jobs" || table === "sync_jobs" ? "id" : "*", { count: "exact", head: true }), filter);
    this.fail(error, table);
    return count ?? 0;
  }

  async insert<T>(table: BridgeTable, rows: Row | Row[]): Promise<T[]> {
    const list = Array.isArray(rows) ? rows : [rows];
    assertRowsScoped(table, list);
    const { data, error } = await this.client.from(table).insert(list).select("*");
    this.fail(error, table);
    return (data ?? []) as T[];
  }

  async update<T>(table: BridgeTable, filter: Filter, patch: Row, options: { unscoped?: string } = {}): Promise<T[]> {
    assertScoped(table, filter, options.unscoped);
    const { data, error } = await applyFilter(this.client.from(table).update(patch), filter).select("*");
    this.fail(error, table);
    return (data ?? []) as T[];
  }

  async upsert<T>(table: BridgeTable, row: Row, onConflict: string[]): Promise<T> {
    assertRowsScoped(table, [row]);
    const { data, error } = await this.client.from(table).upsert(row, { onConflict: onConflict.join(",") }).select("*").single();
    this.fail(error, table);
    return data as T;
  }

  async remove(table: BridgeTable, filter: Filter) {
    assertScoped(table, filter);
    const { error } = await applyFilter(this.client.from(table).delete(), filter);
    this.fail(error, table);
  }

  async claimPrintJobs(businessId: string, deviceId: string, limit: number, leaseSeconds: number) {
    const { data, error } = await this.client.rpc("bridge_claim_print_jobs", { p_business_id: businessId, p_device_id: deviceId, p_limit: limit, p_lease_seconds: leaseSeconds });
    this.fail(error, "bridge_claim_print_jobs");
    return (data ?? []) as PrintJobRow[];
  }

  async claimSyncJobs(businessId: string, deviceId: string, limit: number, leaseSeconds: number) {
    const { data, error } = await this.client.rpc("bridge_claim_sync_jobs", { p_business_id: businessId, p_device_id: deviceId, p_limit: limit, p_lease_seconds: leaseSeconds });
    this.fail(error, "bridge_claim_sync_jobs");
    return (data ?? []) as SyncJobRow[];
  }

  async listLocations(businessId: string): Promise<LocationRow[]> {
    const groups = await this.client.from("business_groups").select("id").eq("auth_business_id", businessId);
    const ids = (groups.data ?? []).map((g: { id: string }) => g.id);
    if (!ids.length) return [];
    const { data } = await this.client
      .from("inventory_locations")
      .select("id,name")
      .in("business_group_id", ids)
      .eq("is_active", true)
      .order("name", { ascending: true });
    return ((data ?? []) as { id: string; name: string | null }[]).map((l) => ({ id: l.id, name: l.name || "Location" }));
  }
}

// ---------------------------------------------------------------------------

const globalStore = globalThis as unknown as { __threadfloBridgeStore?: BridgeStore };

export function getBridgeStore(): BridgeStore {
  if (globalStore.__threadfloBridgeStore) return globalStore.__threadfloBridgeStore;
  if (hasSupabaseAdminClient() && process.env.BRIDGE_USE_MEMORY !== "1") {
    globalStore.__threadfloBridgeStore = new SupabaseBridgeStore();
  } else {
    if (process.env.NODE_ENV === "production" && process.env.BRIDGE_USE_MEMORY !== "1") {
      throw new Error("Threadflo Bridge needs SUPABASE_SERVICE_ROLE_KEY in production.");
    }
    globalStore.__threadfloBridgeStore = new MemoryBridgeStore();
  }
  return globalStore.__threadfloBridgeStore;
}

/** Tests only. */
export function setBridgeStore(store: BridgeStore | undefined) {
  globalStore.__threadfloBridgeStore = store;
}

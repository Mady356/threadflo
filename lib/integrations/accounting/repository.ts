import { randomUUID } from "crypto";
import { createSupabaseAdminClient, hasSupabaseAdminClient } from "@/lib/supabase/admin";
import { PROCESSING_STALE_MS } from "./idempotency";
import type {
  AccountingConnection,
  AccountingConnectionStatus,
  AccountingEntityLink,
  AccountingEventType,
  AccountingFieldMapping,
  AccountingLocalEntityType,
  AccountingMappingKind,
  AccountingProvider,
  AccountingRemoteEntityType,
  AccountingSyncEvent,
  AccountingSyncStatus,
} from "./types";

/** In-memory fallback when Supabase admin is unavailable (tests / local without DB). */
type SyncAttempt = {
  id: string;
  event_id: string;
  business_id: string;
  attempt_number: number;
  status: string;
  error: string | null;
  remote_entity_id: string | null;
  uncertain: boolean;
  started_at: string;
  finished_at: string | null;
};

type MemoryDb = {
  connections: AccountingConnection[];
  links: AccountingEntityLink[];
  events: AccountingSyncEvent[];
  mappings: AccountingFieldMapping[];
  webhooks: Array<Record<string, unknown>>;
  attempts: SyncAttempt[];
};

const memory: MemoryDb = {
  connections: [],
  links: [],
  events: [],
  mappings: [],
  webhooks: [],
  attempts: [],
};

function nowIso() {
  return new Date().toISOString();
}

export function resetAccountingMemoryForTests() {
  memory.connections = [];
  memory.links = [];
  memory.events = [];
  memory.mappings = [];
  memory.webhooks = [];
  memory.attempts = [];
}

/** Unit tests must never touch live Supabase even when staging env is loaded. */
function isMemoryBackend() {
  if (process.env.ACCOUNTING_USE_MEMORY === "1" || process.env.ACCOUNTING_USE_MEMORY === "true") {
    return true;
  }
  return !hasSupabaseAdminClient();
}

export async function getAccountingConnection(
  businessId: string,
  provider: AccountingProvider = "zoho_books",
): Promise<AccountingConnection | null> {
  if (isMemoryBackend()) {
    return memory.connections.find((c) => c.business_id === businessId && c.provider === provider) || null;
  }
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin
    .from("accounting_connections")
    .select("*")
    .eq("business_id", businessId)
    .eq("provider", provider)
    .maybeSingle();
  if (error) throw error;
  return (data as AccountingConnection | null) || null;
}

export async function upsertAccountingConnection(
  input: Partial<AccountingConnection> & { business_id: string; provider: AccountingProvider },
): Promise<AccountingConnection> {
  if (isMemoryBackend()) {
    const existing = memory.connections.find((c) => c.business_id === input.business_id && c.provider === input.provider);
    if (existing) {
      Object.assign(existing, input, { updated_at: nowIso() });
      return existing;
    }
    const row: AccountingConnection = {
      id: randomUUID(),
      business_id: input.business_id,
      provider: input.provider,
      status: input.status || "disconnected",
      provider_account_id: input.provider_account_id ?? null,
      provider_organization_id: input.provider_organization_id ?? null,
      provider_organization_name: input.provider_organization_name ?? null,
      api_domain: input.api_domain ?? null,
      accounts_server: input.accounts_server ?? null,
      data_center: input.data_center ?? null,
      encrypted_refresh_token: input.encrypted_refresh_token ?? null,
      access_token_ciphertext: input.access_token_ciphertext ?? null,
      access_token_expires_at: input.access_token_expires_at ?? null,
      granted_scopes: input.granted_scopes ?? null,
      connected_by: input.connected_by ?? null,
      connected_at: input.connected_at ?? null,
      last_successful_sync_at: input.last_successful_sync_at ?? null,
      last_error_at: input.last_error_at ?? null,
      last_error_message: input.last_error_message ?? null,
      created_at: nowIso(),
      updated_at: nowIso(),
    };
    memory.connections.push(row);
    return row;
  }

  const admin = createSupabaseAdminClient();
  const { data, error } = await admin
    .from("accounting_connections")
    .upsert(
      {
        ...input,
        updated_at: nowIso(),
      },
      { onConflict: "business_id,provider" },
    )
    .select("*")
    .single();
  if (error) throw error;
  return data as AccountingConnection;
}

export async function updateAccountingConnection(
  connectionId: string,
  patch: Partial<AccountingConnection>,
  expected?: Pick<AccountingConnection,"business_id"|"provider_organization_id"|"connected_at"|"status">,
): Promise<AccountingConnection | null> {
  if (isMemoryBackend()) {
    const row = memory.connections.find((c) => c.id === connectionId);
    if (!row || (expected && (row.business_id!==expected.business_id || row.provider_organization_id!==expected.provider_organization_id ||
      row.connected_at!==expected.connected_at || row.status!==expected.status))) return null;
    Object.assign(row, patch, { updated_at: nowIso() });
    return row;
  }
  const admin = createSupabaseAdminClient();
  let query = admin
    .from("accounting_connections")
    .update({ ...patch, updated_at: nowIso() })
    .eq("id", connectionId);
  if(expected){
    query=query.eq("business_id",expected.business_id).eq("status",expected.status);
    query=expected.connected_at?query.eq("connected_at",expected.connected_at):query.is("connected_at",null);
    query=expected.provider_organization_id?query.eq("provider_organization_id",expected.provider_organization_id):query.is("provider_organization_id",null);
  }
  const {data,error}=await query.select("*").maybeSingle();
  if (error) throw error;
  return (data as AccountingConnection | null) || null;
}

export async function getEntityLink(
  connectionId: string,
  localType: AccountingLocalEntityType,
  localId: string,
): Promise<AccountingEntityLink | null> {
  if (isMemoryBackend()) {
    return memory.links.find(
      (l) => l.connection_id === connectionId && l.local_entity_type === localType && l.local_entity_id === localId,
    ) || null;
  }
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin
    .from("accounting_entity_links")
    .select("*")
    .eq("connection_id", connectionId)
    .eq("local_entity_type", localType)
    .eq("local_entity_id", localId)
    .maybeSingle();
  if (error) throw error;
  return (data as AccountingEntityLink | null) || null;
}

export async function upsertEntityLink(input: {
  business_id: string;
  connection_id: string;
  local_entity_type: AccountingLocalEntityType;
  local_entity_id: string;
  remote_entity_type: AccountingRemoteEntityType;
  remote_entity_id: string;
  remote_reference?: string | null;
  sync_status?: AccountingSyncStatus;
}): Promise<AccountingEntityLink> {
  if (isMemoryBackend()) {
    const existing = memory.links.find(
      (l) =>
        l.connection_id === input.connection_id
        && l.local_entity_type === input.local_entity_type
        && l.local_entity_id === input.local_entity_id,
    );
    if (existing) {
      Object.assign(existing, input, {
        last_synced_at: nowIso(),
        sync_status: input.sync_status || "synced",
        updated_at: nowIso(),
      });
      return existing;
    }
    const row: AccountingEntityLink = {
      id: randomUUID(),
      business_id: input.business_id,
      connection_id: input.connection_id,
      local_entity_type: input.local_entity_type,
      local_entity_id: input.local_entity_id,
      remote_entity_type: input.remote_entity_type,
      remote_entity_id: input.remote_entity_id,
      remote_reference: input.remote_reference ?? null,
      last_synced_at: nowIso(),
      last_local_version: null,
      last_remote_version: null,
      sync_status: input.sync_status || "synced",
      created_at: nowIso(),
      updated_at: nowIso(),
    };
    memory.links.push(row);
    return row;
  }

  const admin = createSupabaseAdminClient();
  const { data, error } = await admin
    .from("accounting_entity_links")
    .upsert(
      {
        ...input,
        last_synced_at: nowIso(),
        sync_status: input.sync_status || "synced",
        updated_at: nowIso(),
      },
      { onConflict: "connection_id,local_entity_type,local_entity_id" },
    )
    .select("*")
    .single();
  if (error) throw error;
  return data as AccountingEntityLink;
}

const OPEN_EVENT_STATUSES: AccountingSyncStatus[] = [
  "pending",
  "processing",
  "failed",
  "requires_review",
  "awaiting_connection",
];

function findOpenEvent(input: {
  business_id: string;
  event_type: AccountingEventType;
  entity_id: string;
}) {
  return memory.events.find(
    (event) =>
      event.business_id === input.business_id &&
      event.event_type === input.event_type &&
      event.entity_id === input.entity_id &&
      OPEN_EVENT_STATUSES.includes(event.status),
  );
}

export async function enqueueSyncEvent(input: {
  business_id: string;
  connection_id: string | null;
  event_type: AccountingEventType;
  entity_type: AccountingLocalEntityType;
  entity_id: string;
  status?: AccountingSyncStatus;
  payload_snapshot?: Record<string, unknown> | null;
  metadata?: Record<string, unknown> | null;
}): Promise<AccountingSyncEvent> {
  const status = input.status || "pending";
  if (isMemoryBackend()) {
    const existing = findOpenEvent(input);
    if (existing) return existing;
    const row: AccountingSyncEvent = {
      id: randomUUID(),
      business_id: input.business_id,
      connection_id: input.connection_id,
      event_type: input.event_type,
      entity_type: input.entity_type,
      entity_id: input.entity_id,
      status,
      attempt_count: 0,
      next_attempt_at: nowIso(),
      payload_snapshot: input.payload_snapshot ?? null,
      metadata: input.metadata ?? null,
      last_error: null,
      remote_entity_id: null,
      created_at: nowIso(),
      started_at: null,
      completed_at: null,
    };
    memory.events.push(row);
    return row;
  }

  const admin = createSupabaseAdminClient();
  const { data: existing, error: existingError } = await admin
    .from("accounting_sync_events")
    .select("*")
    .eq("business_id", input.business_id)
    .eq("event_type", input.event_type)
    .eq("entity_id", input.entity_id)
    .in("status", OPEN_EVENT_STATUSES)
    .limit(1)
    .maybeSingle();
  if (existingError) throw existingError;
  if (existing) return existing as AccountingSyncEvent;

  const { data, error } = await admin
    .from("accounting_sync_events")
    .insert({
      business_id: input.business_id,
      connection_id: input.connection_id,
      event_type: input.event_type,
      entity_type: input.entity_type,
      entity_id: input.entity_id,
      status,
      payload_snapshot: input.payload_snapshot ?? null,
      metadata: input.metadata ?? null,
    })
    .select("*")
    .single();
  if (error && error.code === "23505") {
    const { data: raced } = await admin
      .from("accounting_sync_events")
      .select("*")
      .eq("business_id", input.business_id)
      .eq("event_type", input.event_type)
      .eq("entity_id", input.entity_id)
      .in("status", OPEN_EVENT_STATUSES)
      .limit(1)
      .maybeSingle();
    if (raced) return raced as AccountingSyncEvent;
  }
  if (error) throw error;
  return data as AccountingSyncEvent;
}

export async function recordSyncAttempt(input: {
  eventId: string;
  businessId: string;
  attemptNumber: number;
  status: string;
  error?: string | null;
  remoteEntityId?: string | null;
  uncertain?: boolean;
}) {
  const row: SyncAttempt = {
    id: randomUUID(),
    event_id: input.eventId,
    business_id: input.businessId,
    attempt_number: input.attemptNumber,
    status: input.status,
    error: input.error ?? null,
    remote_entity_id: input.remoteEntityId ?? null,
    uncertain: Boolean(input.uncertain),
    started_at: nowIso(),
    finished_at: nowIso(),
  };
  if (isMemoryBackend()) {
    memory.attempts.push(row);
    return;
  }
  const admin = createSupabaseAdminClient();
  const { error } = await admin.from("accounting_sync_attempts").insert({
    event_id: input.eventId,
    business_id: input.businessId,
    attempt_number: input.attemptNumber,
    status: input.status,
    error: input.error ?? null,
    remote_entity_id: input.remoteEntityId ?? null,
    uncertain: Boolean(input.uncertain),
    finished_at: nowIso(),
  });
  if (error) throw error;
}

export function listSyncAttemptsForTests(eventId: string) {
  return memory.attempts.filter((attempt) => attempt.event_id === eventId);
}

const financialWriteEvents: AccountingEventType[] = [
  "SALES_INVOICE_POST", "PURCHASE_BILL_POST", "SALES_RETURN_POST", "PURCHASE_RETURN_POST",
];
const masterDataEvents: AccountingEventType[] = ["CUSTOMER_UPSERT", "SUPPLIER_UPSERT", "ITEM_UPSERT"];
const lostWorkerMessage = "Worker stopped before acknowledgement. Reconcile the remote document before creating another.";

function recoverStaleProcessing(businessId?: string) {
  const cutoff = Date.now() - PROCESSING_STALE_MS;
  for (const event of memory.events) {
    if (businessId && event.business_id !== businessId) continue;
    if (event.status !== "processing" || !event.started_at) continue;
    if (Date.parse(event.started_at) > cutoff) continue;
    if (financialWriteEvents.includes(event.event_type)) {
      event.status = "requires_review";
      event.completed_at = nowIso();
    } else {
      event.status = "failed";
      event.next_attempt_at = nowIso();
    }
    event.last_error = lostWorkerMessage;
  }
}

export async function claimPendingSyncEvents(limit = 10, businessId?: string): Promise<AccountingSyncEvent[]> {
  if (isMemoryBackend()) {
    recoverStaleProcessing(businessId);
    const now = Date.now();
    const claimed = memory.events
      .filter((e) => (e.status === "pending" || e.status === "failed") && Date.parse(e.next_attempt_at) <= now)
      .filter((e) => !businessId || e.business_id === businessId)
      .slice(0, limit);
    for (const event of claimed) {
      event.status = "processing";
      event.started_at = nowIso();
      event.attempt_count += 1;
    }
    return claimed.map(event => ({ ...event }));
  }

  const admin = createSupabaseAdminClient();
  const staleBefore = new Date(Date.now() - PROCESSING_STALE_MS).toISOString();
  // An expired financial lease cannot establish whether the provider accepted a write.
  const recover = (eventTypes: AccountingEventType[], update: Record<string, string>) => {
    const query = admin
      .from("accounting_sync_events")
      .update({ ...update, last_error: lostWorkerMessage })
      .eq("status", "processing")
      .in("event_type", eventTypes)
      .lt("started_at", staleBefore);
    return businessId ? query.eq("business_id", businessId) : query;
  };
  const { error: reviewError } = await recover(financialWriteEvents, {
    status: "requires_review", completed_at: nowIso(),
  });
  if (reviewError) throw reviewError;
  const { error: recoveryError } = await recover(masterDataEvents, {
    status: "failed", next_attempt_at: nowIso(),
  });
  if (recoveryError) throw recoveryError;

  let query = admin
    .from("accounting_sync_events")
    .select("*")
    .in("status", ["pending", "failed"])
    .lte("next_attempt_at", nowIso())
    .order("created_at", { ascending: true })
    .limit(limit);
  if (businessId) query = query.eq("business_id", businessId);
  const { data, error } = await query;
  if (error) throw error;
  const rows = (data || []) as AccountingSyncEvent[];
  const claimed: AccountingSyncEvent[] = [];
  for (const row of rows) {
    const { data: updated } = await admin
      .from("accounting_sync_events")
      .update({
        status: "processing",
        started_at: nowIso(),
        attempt_count: row.attempt_count + 1,
      })
      .eq("id", row.id)
      .eq("business_id", row.business_id)
      .eq("attempt_count", row.attempt_count)
      .in("status", ["pending", "failed"])
      .select("*")
      .maybeSingle();
    if (updated) claimed.push(updated as AccountingSyncEvent);
  }
  return claimed;
}

export async function completeSyncEvent(
  claim: Pick<AccountingSyncEvent, "id" | "business_id" | "attempt_count">,
  result: {
    status: AccountingSyncStatus;
    remote_entity_id?: string | null;
    last_error?: string | null;
    next_attempt_at?: string | null;
    uncertain?: boolean;
  },
): Promise<boolean> {
  if (isMemoryBackend()) {
    const row = memory.events.find(event => event.id === claim.id && event.business_id === claim.business_id
      && event.attempt_count === claim.attempt_count && event.status === "processing");
    if (!row) return false;
    row.status = result.status;
    row.remote_entity_id = result.remote_entity_id ?? row.remote_entity_id;
    row.last_error = result.last_error ?? null;
    row.completed_at = result.status === "synced" || result.status === "requires_review" || result.status === "dead_letter"
      ? nowIso()
      : row.completed_at;
    if (result.next_attempt_at) row.next_attempt_at = result.next_attempt_at;
    memory.attempts.push({
      id: randomUUID(),
      event_id: claim.id,
      business_id: row.business_id,
      attempt_number: row.attempt_count,
      status: result.status,
      error: result.last_error ?? null,
      remote_entity_id: result.remote_entity_id ?? null,
      uncertain: Boolean(result.uncertain),
      started_at: row.started_at || nowIso(),
      finished_at: nowIso(),
    });
    return true;
  }
  const admin = createSupabaseAdminClient();
  // Reject late results atomically. A separate read can race the next claim.
  const { data: completed, error } = await admin
    .from("accounting_sync_events")
    .update({
      status: result.status,
      remote_entity_id: result.remote_entity_id ?? null,
      last_error: result.last_error ?? null,
      next_attempt_at: result.next_attempt_at ?? nowIso(),
      completed_at: result.status === "synced" || result.status === "requires_review" || result.status === "dead_letter"
        ? nowIso()
        : null,
    })
    .eq("id", claim.id)
    .eq("business_id", claim.business_id)
    .eq("attempt_count", claim.attempt_count)
    .eq("status", "processing")
    .select("id")
    .maybeSingle();
  if (error) throw error;
  if (!completed) return false;

  try {
    await recordSyncAttempt({
      eventId: claim.id,
      businessId: claim.business_id,
      attemptNumber: claim.attempt_count,
      status: result.status,
      error: result.last_error,
      remoteEntityId: result.remote_entity_id,
      uncertain: result.uncertain,
    });
  } catch {
    // History is supplemental. The winning event outcome and its identity are already durable.
    console.warn("[accounting-sync] Attempt history write failed", {
      sync_event_id: claim.id,
      attempt: claim.attempt_count,
      result: result.status,
    });
  }
  return true;
}

export async function releaseAwaitingEvents(businessId: string, connectionId: string) {
  if (isMemoryBackend()) {
    for (const event of memory.events) {
      if (event.business_id === businessId && event.status === "awaiting_connection") {
        event.status = "pending";
        event.connection_id = connectionId;
        event.next_attempt_at = nowIso();
      }
    }
    return;
  }
  const admin = createSupabaseAdminClient();
  await admin
    .from("accounting_sync_events")
    .update({ status: "pending", connection_id: connectionId, next_attempt_at: nowIso() })
    .eq("business_id", businessId)
    .eq("status", "awaiting_connection");
}

export async function getFieldMapping(
  connectionId: string,
  kind: AccountingMappingKind,
  localKey: string,
): Promise<AccountingFieldMapping | null> {
  if (isMemoryBackend()) {
    return memory.mappings.find(
      (m) => m.connection_id === connectionId && m.mapping_kind === kind && m.local_key === localKey,
    ) || null;
  }
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin
    .from("accounting_field_mappings")
    .select("*")
    .eq("connection_id", connectionId)
    .eq("mapping_kind", kind)
    .eq("local_key", localKey)
    .maybeSingle();
  if (error) throw error;
  return (data as AccountingFieldMapping | null) || null;
}

export async function upsertFieldMapping(input: {
  business_id: string;
  connection_id: string;
  mapping_kind: AccountingMappingKind;
  local_key: string;
  remote_id: string;
  remote_label?: string | null;
}): Promise<AccountingFieldMapping> {
  if (isMemoryBackend()) {
    const existing = memory.mappings.find(
      (m) =>
        m.connection_id === input.connection_id
        && m.mapping_kind === input.mapping_kind
        && m.local_key === input.local_key,
    );
    if (existing) {
      existing.remote_id = input.remote_id;
      existing.remote_label = input.remote_label ?? null;
      return existing;
    }
    const row: AccountingFieldMapping = {
      id: randomUUID(),
      business_id: input.business_id,
      connection_id: input.connection_id,
      mapping_kind: input.mapping_kind,
      local_key: input.local_key,
      remote_id: input.remote_id,
      remote_label: input.remote_label ?? null,
    };
    memory.mappings.push(row);
    return row;
  }
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin
    .from("accounting_field_mappings")
    .upsert(
      {
        ...input,
        remote_label: input.remote_label ?? null,
        updated_at: nowIso(),
      },
      { onConflict: "connection_id,mapping_kind,local_key" },
    )
    .select("*")
    .single();
  if (error) throw error;
  return data as AccountingFieldMapping;
}

export async function countSyncEventsByStatus(businessId: string, connectionId: string) {
  if (isMemoryBackend()) {
    const rows = memory.events.filter((e) => e.business_id === businessId && e.connection_id === connectionId);
    return {
      pending: rows.filter((e) => e.status === "pending" || e.status === "processing" || e.status === "awaiting_connection").length,
      failed: rows.filter((e) => e.status === "failed" || e.status === "dead_letter").length,
      requires_review: rows.filter((e) => e.status === "requires_review").length,
      synced: rows.filter((e) => e.status === "synced").length,
    };
  }
  const admin = createSupabaseAdminClient();
  const statuses = ["pending", "processing", "failed", "requires_review", "synced", "awaiting_connection", "dead_letter"] as const;
  const counts: Record<string, number> = {};
  for (const status of statuses) {
    const { count } = await admin
      .from("accounting_sync_events")
      .select("*", { count: "exact", head: true })
      .eq("business_id", businessId)
      .eq("connection_id", connectionId)
      .eq("status", status);
    counts[status] = count || 0;
  }
  return {
    pending: (counts.pending || 0) + (counts.processing || 0) + (counts.awaiting_connection || 0),
    failed: (counts.failed || 0) + (counts.dead_letter || 0),
    requires_review: counts.requires_review || 0,
    synced: counts.synced || 0,
  };
}

export async function insertWebhookEvent(input: {
  provider: string;
  business_id?: string | null;
  connection_id?: string | null;
  event_id?: string | null;
  entity_type?: string | null;
  event_type?: string | null;
  payload: Record<string, unknown>;
  status: string;
  error?: string | null;
}) {
  if (isMemoryBackend()) {
    memory.webhooks.push({ id: randomUUID(), ...input, received_at: nowIso() });
    return;
  }
  const admin = createSupabaseAdminClient();
  await admin.from("accounting_webhook_events").insert({
    provider: input.provider,
    business_id: input.business_id ?? null,
    connection_id: input.connection_id ?? null,
    event_id: input.event_id ?? null,
    entity_type: input.entity_type ?? null,
    event_type: input.event_type ?? null,
    payload: input.payload,
    status: input.status,
    error: input.error ?? null,
  });
}

export async function listRecentSyncEvents(businessId: string, limit = 20) {
  if (isMemoryBackend()) {
    return memory.events
      .filter((e) => e.business_id === businessId)
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
      .slice(0, limit);
  }
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin
    .from("accounting_sync_events")
    .select("*")
    .eq("business_id", businessId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw error;
  return (data || []) as AccountingSyncEvent[];
}

export type { AccountingConnectionStatus };

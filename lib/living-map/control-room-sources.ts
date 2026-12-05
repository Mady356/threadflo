import type { Window } from "./metrics";
import { systemOverview } from "./sources";
import { createSupabaseAdminClient, hasSupabaseAdminClient } from "@/lib/supabase/admin";
import { OPS_EVENT_NAMES, workflowFor } from "@/lib/observability/model";

type Database = ReturnType<typeof createSupabaseAdminClient>;
type LiveState = "available" | "unavailable" | "insufficient" | "stale";
type CountResult = { count: number | null; error: unknown };
const SIGNAL_LIMIT = 20;
const WORKER_MAX_AGE_MS = 90_000; // Matches product-capture-readiness.
const ACTIVE_INCIDENT_STATUSES = ["open", "investigating"] as const;
const INTEGRATION_FAILURE_EVENT = "system.integration_failed";
const WORKFLOWS = new Set(OPS_EVENT_NAMES.map(workflowFor));
// These are fixed diagnostic categories from observability/model, not arbitrary error codes.
const CLASSIFICATIONS = new Set([
  "insufficient_stock", "timeout", "duplicate", "forbidden", "not_configured",
  "sources_changed", "validation_failed", "unexpected",
]);

function observation<T>(source: string, observedAt: string, state: LiveState, value: T, reason: string | null = null) {
  return { source, scope: "global_operator" as const, observedAt, state, reason, value };
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

async function readCount(query: () => PromiseLike<CountResult>) {
  try {
    const result = await query();
    return result.error || !isCount(result.count) ? null : result.count;
  } catch {
    return null;
  }
}

function isTimestamp(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
    && Number.isFinite(Date.parse(value));
}

async function incidentCounts(db: Database | null, observedAt: string, signal: AbortSignal) {
  const unavailable = (reason: string) => observation("support_issues", observedAt, "unavailable", null, reason);
  if (!db) return unavailable("source_unconfigured");

  // One exact HEAD count covers both statuses without transferring merchant records.
  const total = await readCount(() => db.from("support_issues").select("id", { head: true, count: "exact" })
    .in("status", ACTIVE_INCIDENT_STATUSES).abortSignal(signal).retry(false));
  if (total === null) return unavailable("count_unavailable");
  return observation("support_issues", observedAt, "available", { total, statuses: ACTIVE_INCIDENT_STATUSES });
}

async function knownSignals(db: Database | null, window: Window, signal: AbortSignal) {
  const unavailable = (reason: string) => observation("ops_issue_signals", window.to, "unavailable", null, reason);
  if (!db) return unavailable("source_unconfigured");
  try {
    const { data, count, error } = await db.from("ops_issue_signals")
      .select("fingerprint, workflow, classification, occurrence_count, updated_at", { count: "exact" })
      .gte("updated_at", window.from).lte("updated_at", window.to)
      .order("updated_at", { ascending: false }).order("fingerprint").limit(SIGNAL_LIMIT)
      .abortSignal(signal).retry(false);
    if (error || !Array.isArray(data) || data.length > SIGNAL_LIMIT) return unavailable("read_failed");
    // The selected fields are still untrusted. Only publish reviewed categorical values.
    const preview = data.flatMap(row => typeof row.fingerprint === "string" && /^[a-f0-9]{20}$/.test(row.fingerprint)
      && isCount(row.occurrence_count) && isTimestamp(row.updated_at)
      ? [{
        fingerprint: row.fingerprint,
        workflow: typeof row.workflow === "string" && WORKFLOWS.has(row.workflow) ? row.workflow : "other",
        classification: typeof row.classification === "string" && CLASSIFICATIONS.has(row.classification) ? row.classification : "other",
        totalRecordedOccurrences: row.occurrence_count,
        lastObservedAt: row.updated_at,
      }] : []);
    const matchingSignals = isCount(count) && count >= data.length ? count : null;
    const complete = matchingSignals !== null && matchingSignals === data.length && preview.length === data.length;
    return observation("ops_issue_signals", window.to, complete ? "available" : "insufficient",
      { matchingSignals, preview, limit: SIGNAL_LIMIT, window }, complete ? null : "preview_or_missing_coverage");
  } catch {
    return unavailable("read_failed");
  }
}

async function workerObservation(db: Database | null, observedAt: string, signal: AbortSignal) {
  const source = "product_worker_heartbeats";
  const unavailable = (reason: string) => observation(source, observedAt, "unavailable", null, reason);
  if (!db) return unavailable("source_unconfigured");

  try {
    const { data, error } = await db.from(source).select("last_seen")
      .lte("last_seen", observedAt).order("last_seen", { ascending: false }).limit(1)
      .abortSignal(signal).retry(false);
    if (error || !Array.isArray(data) || data.length > 1) return unavailable("read_failed");
    const lastSeen = data[0]?.last_seen;
    if (!isTimestamp(lastSeen) || Date.parse(lastSeen) > Date.parse(observedAt)) {
      return observation(source, observedAt, "insufficient", null, "no_confirmed_heartbeat");
    }
    const ageMs = Date.parse(observedAt) - Date.parse(lastSeen);
    const stale = ageMs >= WORKER_MAX_AGE_MS;
    return observation(source, observedAt, stale ? "stale" : "available",
      { lastSeenAt: lastSeen, ageMs, staleAfterMs: WORKER_MAX_AGE_MS }, stale ? "heartbeat_expired" : null);
  } catch {
    return unavailable("read_failed");
  }
}

async function integrationFailures(db: Database | null, window: Window, signal: AbortSignal) {
  if (!db) return observation("ops_events", window.to, "unavailable", null, "source_unconfigured");
  const recordedFailures = await readCount(() => db.from("ops_events").select("id", { head: true, count: "exact" })
    .eq("name", INTEGRATION_FAILURE_EVENT).gte("occurred_at", window.from).lte("occurred_at", window.to)
    .abortSignal(signal).retry(false));
  if (recordedFailures === null) return observation("ops_events", window.to, "unavailable", null, "count_unavailable");
  return observation("ops_events", window.to, "available", { eventName: INTEGRATION_FAILURE_EVENT, recordedFailures, window });
}

async function workflowMetrics(db: Database | null, window: Window) {
  const unavailable = (reason: string) => observation("Living Map workflow metrics", window.to, "unavailable", null, reason);
  if (!db) return unavailable("source_unconfigured");

  try {
    const overview = await systemOverview({ days: window.days }, db);
    const results = overview.modules.flatMap(module => module.failureRates.map(metric => ({
      moduleId: module.id, nodeId: metric.nodeId, state: metric.state, reason: metric.reason,
      value: metric.value, numerator: metric.numerator, denominator: metric.denominator, sampleSize: metric.sampleSize,
    })));
    // The overview already applies the metric coverage contract. Keep each source's
    // available/truncated flags and each metric's state, including withheld values.
    const inputs = Object.values(overview.sources).filter(source => source !== undefined).map(source => ({
      source: source.table, recordsRead: source.rowsLoaded, rowLimit: source.rowLimit,
      available: source.available, truncated: source.truncated, reason: source.reason ?? null,
      consistency: source.consistency ?? null,
    }));
    if (!inputs.length || inputs.every(source => !source.available)) return unavailable("source_unavailable");
    const partial = !results.length || results.some(metric => metric.state !== "ok");
    return observation("Living Map workflow metrics", overview.window.to, partial ? "insufficient" : "available",
      { window: overview.window, results, inputs }, partial ? "one_or_more_rates_withheld" : null);
  } catch {
    return unavailable("read_failed");
  }
}

function controlRoomDatabase(): Database | null {
  try {
    return hasSupabaseAdminClient() ? createSupabaseAdminClient() : null;
  } catch {
    return null;
  }
}

/** Public callers must pass the operator check before calling any live source. */
export async function readControlRoomSources(window: Window, db: Database | null = controlRoomDatabase()) {
  const signal = AbortSignal.timeout(4_000);
  const [activeIncidents, failureSignals, workerHeartbeat, failures, metrics] = await Promise.all([
    incidentCounts(db, window.to, signal),
    knownSignals(db, window, signal),
    workerObservation(db, window.to, signal),
    integrationFailures(db, window, signal),
    workflowMetrics(db, window),
  ]);
  return {
    activeIncidents,
    failureSignals,
    workers: {
      productCaptureHeartbeat: workerHeartbeat,
      queueAndExecutionHealth: observation("product_worker_heartbeats", window.to, "unavailable", null,
        "heartbeat_does_not_measure_queue_or_execution_health"),
    },
    integrations: {
      failureObservations: failures,
      providerHealth: observation("ops_events", window.to, "unavailable", null, "no_provider_health_evidence"),
    },
    metrics,
  };
}

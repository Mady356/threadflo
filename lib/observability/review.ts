import { createSupabaseAdminClient, hasSupabaseAdminClient } from "@/lib/supabase/admin";
import { buildAgentRecord } from "@/lib/observability/agents";
import { summarizeFriction, type FrictionEvent, type FrictionSignal } from "@/lib/observability/friction";
import { buildIssueUpdate, isUuid, sanitizeDescription } from "@/lib/observability/model";

const REVIEW_COLUMNS = "id, business_id, description, module, route, status, severity, error_fingerprint, operation_id, resolution, app_version, device_category, created_at, updated_at";
const REVIEW_EVENT_LIMIT = 1000;
const REVIEW_ISSUE_LIMIT = 100;

export async function loadOpsReview(filter: { module?: string | null; status?: string | null }) {
  if (!hasSupabaseAdminClient()) return { configured: false as const };
  const admin = createSupabaseAdminClient();
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  let issues = admin.from("support_issues").select(REVIEW_COLUMNS).order("created_at", { ascending: false }).limit(REVIEW_ISSUE_LIMIT);
  if (filter.module) issues = issues.eq("module", filter.module);
  if (filter.status) issues = issues.eq("status", filter.status);
  const [issueResult, eventResult, signalResult] = await Promise.all([
    issues,
    admin.from("ops_events").select("name, workflow, status, business_id, operation_id, correlation_id, occurred_at").gte("occurred_at", since).order("occurred_at", { ascending: false }).limit(REVIEW_EVENT_LIMIT),
    admin.from("ops_issue_signals").select("fingerprint, workflow, business_count, sharing, occurrence_count, sanitized_message").order("occurrence_count", { ascending: false }).limit(50),
  ]);
  const events: FrictionEvent[] = (eventResult.data || []).map((row) => ({
    name: String(row.name),
    workflow: String(row.workflow),
    status: row.status as FrictionEvent["status"],
    businessId: String(row.business_id),
    operationId: row.operation_id ? String(row.operation_id) : null,
    correlationId: row.correlation_id ? String(row.correlation_id) : null,
    occurredAt: String(row.occurred_at),
  }));
  const signals = (signalResult.data || []).map((row) => ({
    fingerprint: String(row.fingerprint),
    workflow: row.workflow ? String(row.workflow) : null,
    businessCount: Number(row.business_count || 0),
    sharing: String(row.sharing),
    occurrenceCount: Number(row.occurrence_count || 0),
    sanitizedMessage: row.sanitized_message ? String(row.sanitized_message) : null,
  }));
  return {
    configured: true as const,
    issues: issueResult.data || [],
    signals,
    friction: summarizeFriction(events, (issueResult.data || []).map((issue) => ({
      route: issue.route ? String(issue.route) : null,
      module: String(issue.module),
    })), signals satisfies FrictionSignal[]),
  };
}

export async function updateIssueForOperator(id: string, input: { status: unknown; resolution?: unknown }) {
  if (!isUuid(id)) return { ok: false as const, error: "Unknown report." };
  const built = buildIssueUpdate(input);
  if (!built.ok) return built;
  if (!hasSupabaseAdminClient()) return { ok: false as const, error: "Reports are unavailable right now." };
  const { data, error } = await createSupabaseAdminClient().from("support_issues").update(built.patch).eq("id", id).select(REVIEW_COLUMNS).maybeSingle();
  if (error || !data) return { ok: false as const, error: "The report could not be updated." };
  return { ok: true as const, issue: data };
}

export async function setSignalSharing(fingerprint: string, sharing: unknown, note: unknown) {
  if (sharing !== "individual" && sharing !== "suspected_shared" && sharing !== "confirmed_shared") {
    return { ok: false as const, error: "Choose how this error should be grouped." };
  }
  if (!/^[a-f0-9]{20}$/.test(fingerprint)) return { ok: false as const, error: "Unknown error group." };
  if (!hasSupabaseAdminClient()) return { ok: false as const, error: "Reports are unavailable right now." };
  const { data, error } = await createSupabaseAdminClient().from("ops_issue_signals").update({
    sharing,
    sharing_lock: true,
    resolution_note: note == null || note === "" ? null : sanitizeDescription(note).slice(0, 500),
    updated_at: new Date().toISOString(),
  }).eq("fingerprint", fingerprint).select("fingerprint").maybeSingle();
  if (error || !data) return { ok: false as const, error: "The error group could not be updated." };
  return { ok: true as const };
}

export async function saveAgentRecord(input: Parameters<typeof buildAgentRecord>[0]) {
  const built = buildAgentRecord(input);
  if (!built.ok) return built;
  if (!hasSupabaseAdminClient()) return { ok: false as const, error: "Records are unavailable right now." };
  const { error } = await createSupabaseAdminClient().from("ops_agent_records").insert(built.row);
  if (error) return { ok: false as const, error: "The record could not be saved." };
  return { ok: true as const };
}

export async function pruneTelemetry() {
  if (!hasSupabaseAdminClient()) return { ok: false as const, error: "Cleanup is unavailable." };
  const { data, error } = await createSupabaseAdminClient().rpc("ops_prune_telemetry", { p_event_days: 90, p_error_days: 45 });
  if (error || (data && typeof data === "object" && "ok" in data && data.ok === false)) return { ok: false as const, error: "Cleanup could not run." };
  return { ok: true as const, result: data };
}

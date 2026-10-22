import { createSupabaseAdminClient, hasSupabaseAdminClient } from "@/lib/supabase/admin";
import { recordOpsEvent } from "@/lib/observability/record";
import {
  appVersionFromEnv,
  buildIssueInsert,
  CLIENT_ERROR_RATE_LIMIT_PER_HOUR,
  deviceCategory,
  idempotentIssueAccess,
  isUuid,
  ISSUE_RATE_LIMIT_PER_HOUR,
  rateLimitAllows,
  sanitizeErrorMessage,
  sanitizeRoute,
  type IssueDraft,
} from "@/lib/observability/model";

const ISSUE_COLUMNS = "id, description, module, route, status, severity, resolution, created_at, updated_at";

function publicIssue<T extends { reporter_user_id?: string }>(row: T) {
  const { reporter_user_id: _reporter, ...issue } = row;
  return issue;
}

export async function createSupportIssue(
  actor: { businessId: string; userId: string },
  draft: IssueDraft,
  context?: { appVersion?: string; deviceCategory?: "desktop" | "mobile" | "unknown" },
) {
  const built = buildIssueInsert(actor, draft, context);
  if (!built.ok) return built;
  if (!hasSupabaseAdminClient()) return { ok: false as const, error: "Reports are unavailable right now.", status: 503 };
  const admin = createSupabaseAdminClient();
  const { data: existing } = await admin
    .from("support_issues")
    .select(`${ISSUE_COLUMNS}, reporter_user_id`)
    .eq("business_id", actor.businessId)
    .eq("client_submission_id", built.row.client_submission_id)
    .maybeSingle();
  const access = idempotentIssueAccess(existing?.reporter_user_id ?? null, actor.userId);
  if (access === "replay" && existing) return { ok: true as const, duplicate: true, issue: publicIssue(existing) };
  if (access === "conflict") return { ok: false as const, error: "This report was already sent.", status: 409 };

  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const { count } = await admin
    .from("support_issues")
    .select("id", { count: "exact", head: true })
    .eq("business_id", actor.businessId)
    .eq("reporter_user_id", actor.userId)
    .gte("created_at", since);
  if (!rateLimitAllows(count || 0, ISSUE_RATE_LIMIT_PER_HOUR)) {
    return { ok: false as const, error: "Please wait a little while before sending another report.", status: 429 };
  }

  const { data, error } = await admin.from("support_issues").insert(built.row).select(ISSUE_COLUMNS).single();
  if (error?.code === "23505") {
    const { data: raced } = await admin.from("support_issues").select(`${ISSUE_COLUMNS}, reporter_user_id`).eq("business_id", actor.businessId).eq("client_submission_id", built.row.client_submission_id).maybeSingle();
    const racedAccess = idempotentIssueAccess(raced?.reporter_user_id ?? null, actor.userId);
    if (racedAccess === "replay" && raced) return { ok: true as const, duplicate: true, issue: publicIssue(raced) };
    if (racedAccess === "conflict") return { ok: false as const, error: "This report was already sent.", status: 409 };
  }
  if (error || !data) return { ok: false as const, error: "We couldn't send that. Please try again.", status: 503 };

  const recorded = await recordOpsEvent({
    name: "support.report_submitted",
    businessId: actor.businessId,
    actorUserId: actor.userId,
    status: "success",
    workflow: built.row.module,
    operationId: data.id,
    correlationId: built.row.client_submission_id,
    metadata: { module: built.row.module },
    idempotencyKey: `support.report_submitted:${actor.businessId}:${built.row.client_submission_id}`,
  });
  await admin.from("support_issue_occurrences").insert({
    issue_id: data.id,
    business_id: actor.businessId,
    kind: "user_report",
    route: built.row.route,
    app_version: built.row.app_version,
    device_category: built.row.device_category,
    correlation_id: built.row.correlation_id,
    error_fingerprint: built.row.error_fingerprint,
    event_id: recorded.eventId,
  }).then(() => undefined, () => undefined);
  return { ok: true as const, duplicate: false, issue: data };
}

export async function listOwnIssues(businessId: string) {
  if (!hasSupabaseAdminClient()) return [];
  const { data } = await createSupabaseAdminClient()
    .from("support_issues")
    .select(ISSUE_COLUMNS)
    .eq("business_id", businessId)
    .order("created_at", { ascending: false })
    .limit(50);
  return data || [];
}

export async function recordClientError(
  actor: { businessId: string; userId: string },
  input: { message: unknown; route: unknown; submissionId: unknown },
  userAgent: string | null,
) {
  if (!hasSupabaseAdminClient()) return { ok: true as const, dropped: true };
  const submissionId = typeof input.submissionId === "string" ? input.submissionId : "";
  if (!isUuid(submissionId)) return { ok: false as const, status: 400 };
  const admin = createSupabaseAdminClient();
  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const { count } = await admin
    .from("ops_events")
    .select("id", { count: "exact", head: true })
    .eq("business_id", actor.businessId)
    .eq("actor_user_id", actor.userId)
    .eq("name", "system.api_error")
    .gte("occurred_at", since);
  if (!rateLimitAllows(count || 0, CLIENT_ERROR_RATE_LIMIT_PER_HOUR)) return { ok: true as const, dropped: true };
  await recordOpsEvent({
    name: "system.api_error",
    businessId: actor.businessId,
    actorUserId: actor.userId,
    status: "failure",
    workflow: "system",
    operationId: submissionId,
    correlationId: submissionId,
    errorCode: "client_error",
    error: { message: sanitizeErrorMessage(input.message), classification: "client_error", source: "frontend" },
    deviceCategory: deviceCategory(userAgent),
    appVersion: appVersionFromEnv(),
    metadata: { route: sanitizeRoute(input.route) || "unknown" },
    idempotencyKey: `system.api_error:${actor.businessId}:${submissionId}`,
  });
  return { ok: true as const, dropped: false };
}

import { createHash } from "node:crypto";

/** Diagnostics names. Business audit actions stay on activity_log. */
export const OPS_EVENT_NAMES = [
  "purchase.created",
  "purchase.updated",
  "purchase.return_created",
  "purchase.failed",
  "invoice.upload_started",
  "invoice.upload_completed",
  "invoice.upload_failed",
  "invoice.processing_started",
  "invoice.processing_completed",
  "invoice.processing_failed",
  "invoice.processing_retried",
  "sale.started",
  "sale.completed",
  "sale.failed",
  "sale.return_created",
  "production.job_created",
  "production.job_updated",
  "production.job_completed",
  "production.job_failed",
  "production.receipt_created",
  "production.receipt_failed",
  "inventory.movement_created",
  "inventory.adjustment_created",
  "inventory.operation_failed",
  "inventory.search_completed",
  "system.api_error",
  "system.background_job_failed",
  "system.background_job_recovered",
  "system.integration_failed",
  "support.report_submitted",
  "intelligence.insight_displayed",
  "intelligence.insight_opened",
  "intelligence.insight_decided",
] as const;

export type OpsEventName = (typeof OPS_EVENT_NAMES)[number];
export type OpsStatus = "started" | "success" | "failure" | "recovered";
export type DeviceCategory = "desktop" | "mobile" | "unknown";
export type ErrorSource = "frontend" | "api" | "worker" | "integration";
export type IssueModule = "purchase" | "sales" | "production" | "inventory" | "invoice" | "search" | "other";
export type IssueStatus = "open" | "investigating" | "resolved" | "closed";
export type IssueSeverity = "low" | "normal" | "high";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EVENT_SET = new Set<string>(OPS_EVENT_NAMES);
const MODULES = new Set<IssueModule>(["purchase", "sales", "production", "inventory", "invoice", "search", "other"]);
const METADATA_FIELDS = new Set([
  "attempts", "resultcount", "querylength", "offset", "quantity", "filecount", "module", "occurrence",
]);
const METADATA_TOKENS = new Set(["kind", "phase", "source", "rule", "decision", "surface"]);
const VERSION_TOKEN = /^[a-z0-9][a-z0-9._-]{0,47}$/;

const SUCCESS_EVENTS: Record<string, OpsEventName> = {
  purchase_inward: "purchase.created",
  purchase_return: "purchase.return_created",
  sale: "sale.completed",
  sales_return: "sale.return_created",
  job_issue: "production.job_created",
  job_receive: "production.receipt_created",
  godown_transfer: "inventory.movement_created",
};

const FAILURE_EVENTS: Record<string, OpsEventName> = {
  purchase_inward: "purchase.failed",
  purchase_return: "purchase.failed",
  sale: "sale.failed",
  sales_return: "sale.failed",
  job_issue: "production.job_failed",
  job_receive: "production.receipt_failed",
  godown_transfer: "inventory.operation_failed",
};

const ID_KEYS = ["purchaseId", "saleId", "returnId", "jobId", "slipId", "receiveId", "movementId", "productId"] as const;
const ISSUE_STATUSES = new Set<IssueStatus>(["open", "investigating", "resolved", "closed"]);

export const ISSUE_RATE_LIMIT_PER_HOUR = 8;
export const CLIENT_ERROR_RATE_LIMIT_PER_HOUR = 20;

export function isUuid(value: string) {
  return UUID.test(value);
}

export function isOpsEventName(value: string): value is OpsEventName {
  return EVENT_SET.has(value);
}

export function workflowFor(name: string) {
  const prefix = name.split(".")[0];
  if (prefix === "sale") return "sales";
  if (prefix === "support") return "support";
  return prefix || "system";
}

export function appVersionFromEnv(env: NodeJS.ProcessEnv = process.env) {
  return env.NEXT_PUBLIC_THREADFLO_APP_VERSION || env.THREADFLO_APP_VERSION || "0.1.0";
}

export function deviceCategory(userAgent: string | null | undefined): DeviceCategory {
  if (!userAgent) return "unknown";
  return /Mobile|Android|iPhone|iPad/i.test(userAgent) ? "mobile" : "desktop";
}

export function sanitizeRoute(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const path = input.split("?")[0]?.split("#")[0] ?? "";
  if (!path.startsWith("/") || path.startsWith("//") || path.length > 180) return null;
  const parts = path.split("/").map((segment) => (UUID.test(segment) ? ":id" : segment.replace(/[^a-zA-Z0-9_-]/g, "")));
  return parts.filter((segment, index) => index === 0 || segment.length > 0).join("/").slice(0, 160) || "/";
}

export function moduleFromRoute(route: string | null): IssueModule {
  if (!route) return "other";
  if (route.startsWith("/purchase")) return "purchase";
  if (route.startsWith("/sales")) return "sales";
  if (route.startsWith("/production")) return "production";
  if (route.startsWith("/search")) return "search";
  if (route.startsWith("/capture") || route.includes("invoice")) return "invoice";
  return "other";
}

export function sanitizeDescription(input: unknown) {
  if (typeof input !== "string") return "";
  return input.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").replace(/[<>]/g, "").replace(/\s+/g, " ").trim().slice(0, 2000);
}

export function sanitizeErrorMessage(input: unknown) {
  if (typeof input !== "string") return "unexpected_error";
  return input
    .replace(/[\u0000-\u001F]/g, " ")
    .replace(/\/Users\/\S+/g, ":path")
    .replace(/[A-Za-z]:\\[^\s]+/g, ":path")
    .replace(/postgres:\/\/\S+/gi, ":db")
    .replace(/Bearer\s+\S+/gi, ":token")
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/g, ":token")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, ":email")
    .replace(/\b\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]\b/gi, ":tax")
    .replace(/[₹$€£]\s?\d[\d,]*(?:\.\d+)?/g, ":amount")
    .replace(/\b\d{8,}\b/g, ":n")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300) || "unexpected_error";
}

export function sanitizeStack(input: unknown) {
  if (typeof input !== "string" || !input.trim()) return null;
  const text = input
    .split("\n")
    .filter((line) => !/KEY|SECRET|TOKEN|PASSWORD|postgres:\/\//i.test(line))
    .map((line) => sanitizeErrorMessage(line))
    .slice(0, 12)
    .join("\n")
    .slice(0, 1500)
    .trim();
  return text || null;
}

/** Explicit allowlist. Unknown keys, nested objects, and free text are dropped. */
export function sanitizeMetadata(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) return {};
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input).slice(0, 12)) {
    const normalised = key.toLowerCase();
    if (normalised === "route") {
      const route = sanitizeRoute(value);
      if (route) out.route = route;
      continue;
    }
    if (normalised.endsWith("id")) {
      if (typeof value === "string" && UUID.test(value)) out[key] = value;
      continue;
    }
    if (normalised === "ruleversion") {
      if (typeof value === "string" && VERSION_TOKEN.test(value)) out[key] = value;
      continue;
    }
    if (METADATA_TOKENS.has(normalised)) {
      if (typeof value === "string" && /^[a-z0-9_-]{1,24}$/.test(value)) out[key] = value;
      continue;
    }
    if (!METADATA_FIELDS.has(normalised)) continue;
    if (normalised === "module") {
      if (typeof value === "string" && MODULES.has(value as IssueModule)) out[key] = value;
      continue;
    }
    if (typeof value === "number" && Number.isFinite(value) && Math.abs(value) < 1_000_000_000) out[key] = value;
  }
  return out;
}

export function nextSignalSharing(current: { sharing: string; sharingLock: boolean }, tenantCount: number) {
  if (current.sharingLock) return current.sharing;
  if (tenantCount >= 2) return "suspected_shared";
  return "individual";
}

export function idempotentIssueAccess(existingUserId: string | null, actorUserId: string) {
  if (!existingUserId) return "create" as const;
  return existingUserId === actorUserId ? "replay" as const : "conflict" as const;
}

export const EVENT_RETENTION_DAYS = 90;
export const ERROR_RETENTION_DAYS = 45;
export const MIN_RETENTION_DAYS = 7;

export function retentionAllowed(eventDays: number, errorDays: number) {
  return eventDays >= MIN_RETENTION_DAYS && errorDays >= MIN_RETENTION_DAYS;
}

/** Unresolved reports keep their linked diagnostic rows. Resolved reports do not. */
export function keepAgedDiagnostic(input: { ageDays: number; retentionDays: number; unresolvedEvidence: boolean }) {
  if (!Number.isFinite(input.ageDays) || input.ageDays < input.retentionDays) return true;
  return input.unresolvedEvidence;
}

export function classifyOperationalError(message: string) {
  const text = message.toLowerCase();
  if (text.includes("insufficient")) return "insufficient_stock";
  if (text.includes("timeout") || text.includes("timed out")) return "timeout";
  if (text.includes("duplicate")) return "duplicate";
  if (text.includes("permission") || text.includes("forbidden") || text.includes("cannot post")) return "forbidden";
  if (text.includes("not configured") || text.includes("missing_provider")) return "not_configured";
  if (text.includes("sources_changed")) return "sources_changed";
  if (text.includes("validation")) return "validation_failed";
  return "unexpected";
}

export function errorFingerprint(input: { classification: string; message: string; workflow: string }) {
  const normalised = sanitizeErrorMessage(input.message)
    .toLowerCase()
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ":id")
    .replace(/\d+/g, ":n")
    .slice(0, 180);
  return createHash("sha256").update(`${input.classification}|${input.workflow}|${normalised}`).digest("hex").slice(0, 20);
}

export function mutationEventName(operation: string, outcome: "success" | "failure"): OpsEventName | null {
  return (outcome === "success" ? SUCCESS_EVENTS : FAILURE_EVENTS)[operation] ?? null;
}

export function publicMutationFacts(result: Record<string, unknown> | null | undefined) {
  const facts: Record<string, string | number> = {};
  if (!result) return facts;
  for (const key of ID_KEYS) {
    const value = result[key];
    if (typeof value === "string" && UUID.test(value)) facts[key] = value;
  }
  if (typeof result.quantity === "number" && Number.isFinite(result.quantity)) facts.quantity = result.quantity;
  return facts;
}

export function entityFromFacts(facts: Record<string, string | number>) {
  for (const key of ID_KEYS) {
    const value = facts[key];
    if (typeof value === "string") return { entityType: key.replace(/Id$/, ""), entityId: value };
  }
  return { entityType: null as string | null, entityId: null as string | null };
}

export type OpsEventInput = {
  name: OpsEventName;
  businessId: string;
  actorUserId?: string | null;
  workflow?: string;
  requestId?: string | null;
  correlationId?: string | null;
  operationId?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  status: OpsStatus;
  errorCode?: string | null;
  error?: {
    message?: string;
    stack?: string;
    classification?: string;
    source?: ErrorSource;
    retryCount?: number;
    retryExhausted?: boolean;
  } | null;
  appVersion?: string | null;
  deviceCategory?: DeviceCategory | null;
  metadata?: Record<string, unknown> | null;
  idempotencyKey?: string | null;
  occurredAt?: string;
};

export type BuiltOpsRecord = {
  event: Record<string, unknown>;
  error: Record<string, unknown> | null;
  signal: { fingerprint: string; classification: string; message: string; workflow: string; businessId: string } | null;
};

export function buildOpsRecord(input: OpsEventInput, now = new Date().toISOString()): BuiltOpsRecord | null {
  if (!isOpsEventName(input.name) || !UUID.test(input.businessId)) return null;
  const workflow = input.workflow || workflowFor(input.name);
  const failed = input.status === "failure";
  const message = failed ? sanitizeErrorMessage(input.error?.message || input.errorCode || input.name) : null;
  const classification = failed ? (input.error?.classification || input.errorCode || classifyOperationalError(message || "")) : null;
  const fingerprint = failed && message && classification ? errorFingerprint({ classification, message, workflow }) : null;
  return {
    event: {
      business_id: input.businessId,
      name: input.name,
      actor_user_id: input.actorUserId && UUID.test(input.actorUserId) ? input.actorUserId : null,
      occurred_at: input.occurredAt || now,
      workflow,
      request_id: clip(input.requestId, 80),
      correlation_id: clip(input.correlationId, 120),
      operation_id: clip(input.operationId, 80),
      entity_type: clip(input.entityType, 40),
      entity_id: input.entityId && UUID.test(input.entityId) ? input.entityId : clip(input.entityId, 80),
      status: input.status,
      error_code: failed ? clip(input.errorCode || classification, 80) : null,
      error_fingerprint: fingerprint,
      app_version: clip(input.appVersion || appVersionFromEnv(), 40),
      device_category: input.deviceCategory || null,
      metadata: sanitizeMetadata(input.metadata),
      idempotency_key: idempotencyKey(input.idempotencyKey),
    },
    error: failed ? {
      business_id: input.businessId,
      fingerprint,
      classification,
      message,
      stack: sanitizeStack(input.error?.stack),
      request_id: clip(input.requestId, 80),
      correlation_id: clip(input.correlationId, 120),
      operation_id: clip(input.operationId, 80),
      workflow,
      app_version: clip(input.appVersion || appVersionFromEnv(), 40),
      source: input.error?.source || "api",
      retry_count: Number.isInteger(input.error?.retryCount) ? input.error?.retryCount : null,
      retry_exhausted: typeof input.error?.retryExhausted === "boolean" ? input.error.retryExhausted : null,
      occurred_at: input.occurredAt || now,
      metadata: sanitizeMetadata(input.metadata),
    } : null,
    signal: failed && fingerprint && classification && message ? {
      fingerprint,
      classification,
      message: message.slice(0, 180),
      workflow,
      businessId: input.businessId,
    } : null,
  };
}

function clip(value: string | null | undefined, max: number) {
  if (!value) return null;
  const text = value.replace(/[\u0000-\u001F]/g, "").trim();
  return text ? text.slice(0, max) : null;
}

function idempotencyKey(value: string | null | undefined) {
  if (!value) return null;
  const text = value.replace(/[\u0000-\u001F\s]/g, "").slice(0, 180);
  return text || null;
}

export function interpretInsertError(code: string | undefined) {
  if (!code) return "ok" as const;
  if (code === "23505") return "duplicate" as const;
  return "failed" as const;
}

export type IssueDraft = {
  description: unknown;
  route?: unknown;
  module?: unknown;
  submissionId: unknown;
  severity?: unknown;
  operationId?: unknown;
  errorFingerprint?: unknown;
};

export function buildIssueInsert(
  actor: { businessId: string; userId: string },
  draft: IssueDraft,
  context?: { appVersion?: string; deviceCategory?: DeviceCategory },
) {
  if (!UUID.test(actor.businessId) || !UUID.test(actor.userId)) {
    return { ok: false as const, error: "Sign in again before sending a report.", status: 401 };
  }
  if (typeof draft.submissionId !== "string" || !UUID.test(draft.submissionId)) {
    return { ok: false as const, error: "The report could not be identified. Please try again.", status: 400 };
  }
  const description = sanitizeDescription(draft.description);
  if (description.length < 8) {
    return { ok: false as const, error: "Tell us a little more about what happened.", status: 400 };
  }
  const route = sanitizeRoute(draft.route);
  return {
    ok: true as const,
    row: {
      business_id: actor.businessId,
      reporter_user_id: actor.userId,
      description,
      // Route is the only client hint. Module, severity, fingerprint, and operation id are not taken from the body.
      module: moduleFromRoute(route),
      route,
      app_version: clip(context?.appVersion || appVersionFromEnv(), 40),
      device_category: context?.deviceCategory || null,
      status: "open" as const,
      severity: "normal" as const,
      operation_id: null,
      error_fingerprint: null,
      correlation_id: draft.submissionId,
      client_submission_id: draft.submissionId,
    },
  };
}

export function isIssueStatus(value: string): value is IssueStatus {
  return ISSUE_STATUSES.has(value as IssueStatus);
}

export function buildIssueUpdate(input: { status: unknown; resolution?: unknown }) {
  if (typeof input.status !== "string" || !isIssueStatus(input.status)) {
    return { ok: false as const, error: "Choose a valid status." };
  }
  const resolution = input.resolution == null || input.resolution === "" ? null : sanitizeDescription(input.resolution);
  if (typeof input.resolution === "string" && input.resolution.trim() && !resolution) {
    return { ok: false as const, error: "Resolution note could not be saved." };
  }
  return { ok: true as const, patch: { status: input.status, resolution, updated_at: new Date().toISOString() } };
}

export function tenantIssues<T extends { business_id: string }>(rows: T[], businessId: string) {
  return rows.filter((row) => row.business_id === businessId);
}

export function rateLimitAllows(recentCount: number, limit: number) {
  return recentCount < limit;
}

export function allowSearchSample(state: Map<string, number>, businessId: string, now: number, limit = 20) {
  const key = `${businessId}:${Math.floor(now / 60_000)}`;
  const count = state.get(key) || 0;
  if (count >= limit) return false;
  state.set(key, count + 1);
  if (state.size > 500) {
    state.clear();
    state.set(key, 1);
  }
  return true;
}

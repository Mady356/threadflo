import { ResearchError } from "./contract";
import { SHOPIFY_TRIAL_SCOPES } from "./trial-rules";
import type { Tx } from "./db";

/** shortcut: Shiprocket has no documented read-only credential, so it cannot reach allow. Upgrade when the provider grants one. */

export const PILOT_PROVIDERS = ["shopify.research", "razorpay.research", "shiprocket", "file.upload"] as const;
export type PilotProvider = (typeof PILOT_PROVIDERS)[number];
export type PilotStage = "requested" | "verified_account" | "approved_collection" | "active_access";

export interface PilotFacts {
  gate: string;
  environment: string;
  stage: PilotStage;
  businessId: string;
  accountId: string;
  provider: string;
  datasets: string[];
  capabilities: string[];
  permissions: string[];
  historyStart: string | null;
  historyEnd: string | null;
  purpose: string | null;
  retentionUntil: string | null;
  subprocessors: string[];
  sensitiveRestricted: boolean;
  transportOrigin: string | null;
  boundHost: string | null;
  sessionSeconds: number | null;
  operatorRef: string | null;
  ownerEnabled: boolean;
  privacyHold: boolean;
  credentialStatus: "active" | "missing" | "expired" | "revoked";
  consent: "allow" | "expired" | "revoked" | "absent";
  revoked: boolean;
  today: string;
}

export interface PilotRequest {
  businessId: string;
  accountId: string;
  provider: string;
  dataset: string;
  operation: string;
  since: string | null;
  until: string | null;
  host: string;
}

const REQUIRED: Record<string, readonly string[]> = {
  "shopify.research": SHOPIFY_TRIAL_SCOPES,
  "razorpay.research": ["read_only"],
  shiprocket: [],
  "file.upload": ["documents.files"],
};

const day = (value: string) => Date.parse(`${value.slice(0, 10)}T00:00:00.000Z`);

/** Returns allow, or a refusal that a web request cannot override. */
export function pilotDecision(facts: PilotFacts, request: PilotRequest): "allow" | string {
  if (facts.environment !== "connect") return "wrong_environment";
  if (facts.gate === "stopped" || facts.revoked) return facts.gate === "stopped" ? "emergency_stop" : "revoked";
  if (facts.gate !== "owner-enabled" || !facts.ownerEnabled) return "gate_closed";
  if (!facts.operatorRef) return "operator_missing";
  if (!request.businessId || facts.businessId !== request.businessId) return "unauthorized_business";
  if (!request.accountId || facts.accountId !== request.accountId) return "wrong_account";
  if (!PILOT_PROVIDERS.includes(facts.provider as PilotProvider) || facts.provider !== request.provider) return "unapproved_provider";
  if (facts.stage !== "active_access") return "stage_not_active";
  if (!facts.datasets.length || !facts.capabilities.length || !facts.permissions.length) return "empty_scope";
  if (!facts.datasets.includes(request.dataset)) return "dataset_refused";
  if (!facts.capabilities.some((capability) => capability.length > 0)) return "empty_scope";
  const required = REQUIRED[facts.provider] ?? [];
  if (required.some((scope) => !facts.permissions.includes(scope))) return "missing_permission";
  if (facts.permissions.some((scope) => scope === "read_write" || scope.startsWith("write_"))) return "forbidden_permission";
  if (facts.consent === "revoked" || facts.credentialStatus === "revoked") return "revoked";
  if (facts.consent === "expired") return "expired_consent";
  if (facts.consent !== "allow") return "consent_absent";
  if (facts.privacyHold) return "privacy_hold";
  if (!facts.historyStart || !facts.historyEnd || !request.since || !request.until || request.since < facts.historyStart || request.until > facts.historyEnd) return "excessive_history";
  if (facts.provider === "shopify.research" && day(facts.today) - day(request.since) > 60 * 86_400_000 && !facts.permissions.includes("read_all_orders")) return "excessive_history";
  if (!facts.transportOrigin || facts.transportOrigin !== request.host) return "forbidden_host";
  if (facts.boundHost && !facts.transportOrigin.includes(facts.boundHost)) return "forbidden_host";
  if (request.operation !== "read") return "forbidden_operation";
  if (!facts.purpose || !facts.retentionUntil || facts.sessionSeconds == null || facts.sessionSeconds < 60 || facts.sessionSeconds > 900) return "session_unbounded";
  if (facts.credentialStatus !== "active") return "credential_invalid";
  if (facts.provider === "shiprocket") return "read_only_unproven";
  return "allow";
}

const dateText = (value: unknown) => {
  if (value == null) return null;
  if (value instanceof Date) {
    const month = String(value.getMonth() + 1).padStart(2, "0");
    const dayOfMonth = String(value.getDate()).padStart(2, "0");
    return `${value.getFullYear()}-${month}-${dayOfMonth}`;
  }
  const match = String(value).match(/\d{4}-\d{2}-\d{2}/);
  return match ? match[0] : String(value).slice(0, 10);
};

export async function decideFromStore(tx: Tx, enrollmentId: string, request: PilotRequest, today: string): Promise<"allow" | string> {
  const { rows } = await tx.query(
    `select e.business_id, e.provider, e.account_id, e.stage, e.datasets, e.capabilities, e.permissions,
            e.history_start, e.history_end, e.purpose, e.retention_until, e.subprocessors, e.sensitive_restricted,
            e.transport_origin, e.session_seconds, e.operator_ref, e.owner_enabled, e.privacy_hold, e.revoked_at,
            e.connection_id, e.tenant_id,
            (select value from research.store_meta where key = 'connect_pilot_gate') as gate,
            (select value from research.store_meta where key = 'integration_environment') as environment,
            c.status as connection_status, c.account_host, c.credential_expires_at, c.revoke_state
       from research.merchant_enrollments e
       left join research.connections c on c.id = e.connection_id
      where e.id = $1`,
    [enrollmentId]);
  const row = rows[0];
  if (!row) return "unauthorized_business";
  let consent: PilotFacts["consent"] = "absent";
  if (row.connection_id && row.environment === "connect") {
    const consentRow = (await tx.query(
      `select revoked_at, expires_at, retention_until from research.merchant_consents
        where tenant_id = $1 and provider = $2 and (account_id is null or account_id = $3)
        order by granted_at desc limit 1`,
      [row.tenant_id, row.provider, row.account_id])).rows[0];
    if (!consentRow) consent = "absent";
    else if (consentRow.revoked_at) consent = "revoked";
    else if ((consentRow.expires_at && new Date(consentRow.expires_at).getTime() <= Date.now()) || (dateText(consentRow.retention_until) ?? "") < today) consent = "expired";
    else {
      const ok = (await tx.query("select research.collection_consent_ok($1,$2,$3,$4,$5,true) as ok", [row.tenant_id, row.connection_id, request.dataset, request.since, request.until])).rows[0].ok;
      consent = ok ? "allow" : "absent";
    }
  }
  const credentialStatus: PilotFacts["credentialStatus"] = !row.connection_id ? "missing"
    : row.revoke_state === "pending" || row.connection_status === "revoked" ? "revoked"
    : row.credential_expires_at && new Date(row.credential_expires_at).getTime() <= Date.now() ? "expired"
    : row.connection_status === "active" ? "active" : "missing";
  return pilotDecision({
    gate: row.gate ?? "closed", environment: row.environment ?? "research", stage: row.stage,
    businessId: row.business_id, accountId: row.account_id, provider: row.provider,
    datasets: row.datasets, capabilities: row.capabilities, permissions: row.permissions,
    historyStart: dateText(row.history_start), historyEnd: dateText(row.history_end),
    purpose: row.purpose, retentionUntil: dateText(row.retention_until), subprocessors: row.subprocessors,
    sensitiveRestricted: row.sensitive_restricted, transportOrigin: row.transport_origin, boundHost: row.account_host,
    sessionSeconds: row.session_seconds, operatorRef: row.operator_ref, ownerEnabled: row.owner_enabled,
    privacyHold: row.privacy_hold, credentialStatus, consent, revoked: row.revoked_at != null, today,
  }, request);
}

export interface AdmissionTicket {
  enrollmentId: string;
  sessionId: string;
  provider: string;
  accountId: string;
  dataset: string;
  host: string;
}

/** A ticket names one stored admission. It does not change assertProviderPermitted. */
export function assertAdmittedCall(ticket: AdmissionTicket | null, call: { provider: string; accountId: string; dataset: string; host: string; operation: string }) {
  if (!ticket || ticket.provider !== call.provider || ticket.accountId !== call.accountId || ticket.dataset !== call.dataset || ticket.host !== call.host || call.operation !== "read") {
    throw new ResearchError("Real provider access is disabled: Connect live provider access is disabled.", "fixture_only", 403);
  }
}

export async function runAdmitted(tx: Tx, enrollmentId: string, request: PilotRequest, today: string): Promise<AdmissionTicket> {
  const decision = await decideFromStore(tx, enrollmentId, request, today);
  if (decision !== "allow") throw new ResearchError(`Real provider access is disabled: ${decision}.`, "fixture_only", 403);
  const inserted = await tx.query(
    `insert into research.pilot_sessions(enrollment_id, status, dataset_key, ends_at)
     select $1, 'running', $2, now() + make_interval(secs => e.session_seconds)
       from research.merchant_enrollments e where e.id = $1
         and not exists (select 1 from research.pilot_sessions s where s.enrollment_id = e.id and s.status = 'running')
     returning id`,
    [enrollmentId, request.dataset]);
  if (!inserted.rows[0]) throw new ResearchError("Real provider access is disabled: session_already_running.", "fixture_only", 403);
  return { enrollmentId, sessionId: inserted.rows[0].id, provider: request.provider, accountId: request.accountId, dataset: request.dataset, host: request.host };
}

export async function pausePilotSession(tx: Tx, sessionId: string) {
  await tx.query("update research.pilot_sessions set status = 'paused', cancel_requested = true where id = $1 and status = 'running'", [sessionId]);
}

export async function cancelPilotSession(tx: Tx, sessionId: string) {
  await tx.query("update research.pilot_sessions set status = 'cancelled', cancel_requested = true where id = $1 and status in ('running', 'paused')", [sessionId]);
}

/**
 * Connection Health agent: snapshot (input) and result (output) types.
 *
 * Status vocabularies are copied as string unions from the code that owns them.
 * They are copies, not imports, so this engine never pulls in server or database
 * modules. If a source changes, update the copy and its citation together.
 */
import type { Actor, AuthorizedActions, InputIssue } from "../shared";

export const CONNECTION_PROVIDERS = [
  "meta_ads",
  "zoho_books",
  "tally",
  "shopify",
  "razorpay",
  "shiprocket",
  "delhivery",
  "other",
] as const;
export type ConnectionProvider = (typeof CONNECTION_PROVIDERS)[number];

/** Where `status` comes from, and the statuses that source can hold. */
export const STATUS_VOCABULARY = {
  /** lib/research/migrations/001_research_foundation.sql (connections.status check). */
  research_connection: [
    "active",
    "authorization_required",
    "disconnected",
    "revoked",
  ],
  /** lib/integrations/accounting/types.ts AccountingConnectionStatus. */
  accounting_connection: [
    "disconnected",
    "connected",
    "error",
    "reconnect_required",
  ],
  /** lib/bridge/types.ts ErpConnectionStatus. */
  erp_connection: [
    "pending_setup",
    "checking",
    "connected",
    "needs_attention",
    "disconnected",
  ],
  /** lib/integrations/meta-ads/meta.ts: a stored row means connected; no status column. */
  meta_ads_connection: ["connected", "disconnected"],
} as const;
export type StatusSource = keyof typeof STATUS_VOCABULARY;
export type ConnectionStatus = (typeof STATUS_VOCABULARY)[StatusSource][number];

/**
 * Job outcomes: union of lib/research/engine.ts RunStatus and
 * lib/bridge/types.ts SyncStatus.
 */
export const JOB_OUTCOMES = [
  "queued",
  "running",
  "completed",
  "partially_completed",
  "failed",
  "interrupted",
  "cancelled",
  "authorization_required",
  "paused",
] as const;
export type JobOutcome = (typeof JOB_OUTCOMES)[number];

/** Research credential sealing state (docs/integrations/research/16-credential-operations-runbook.md). */
export const CREDENTIAL_STATES = [
  "current",
  "sealed_with_retired_key",
  "unreadable",
] as const;
export type CredentialState = (typeof CREDENTIAL_STATES)[number];

export type BridgeHeartbeatInput = {
  deviceId: string | null;
  /** bridge_devices.last_seen_at. null = never recorded (unknown, not offline). */
  lastHeartbeatAt: string | null;
  revoked: boolean | null;
  /** DeviceHealth.connections[...] from the heartbeat: the separate Tally reachability probe. */
  tallyProbe: {
    ok: boolean | null;
    code: string | null;
    checkedAt: string | null;
  } | null;
};

export type WebhookInput = {
  topic: string;
  registered: boolean | null;
  lastReceivedAt: string | null;
};

export type ConnectionInput = {
  id: string;
  provider: ConnectionProvider;
  statusSource: StatusSource;
  status: string | null;
  accountScope: { kind: string | null; ref: string | null };
  tokenExpiresAt: string | null;
  lastSuccessfulSyncAt: string | null;
  expectedCadenceMinutes: number | null;
  lastErrorCode: string | null;
  lastErrorAt: string | null;
  credentialState: CredentialState | null;
  bridge: BridgeHeartbeatInput | null;
  webhooks: WebhookInput[];
};

export type JobResultInput = {
  id: string;
  connectionId: string;
  operation: string | null;
  outcome: JobOutcome | null;
  errorCode: string | null;
  finishedAt: string | null;
};

export type ConnectionHealthSnapshot = {
  schemaVersion: 1;
  businessId: string;
  observedAt: string;
  connections: ConnectionInput[];
  jobResults: JobResultInput[];
};

export type HealthVerdict =
  "healthy" | "degrading" | "action_required" | "unknown";

export const REASON_CODES = [
  "fresh",
  "insufficient_evidence",
  "never_synced",
  "stale_two_cadences",
  "status_unrecognised",
  "disconnected_not_monitored",
  "reauthorization_required",
  "reconnect_required",
  "meta_token_expired",
  "meta_token_expiring_soon",
  "credential_rekey_pending",
  "credential_unreadable",
  "bridge_heartbeat_never_seen",
  "bridge_heartbeat_stale",
  "bridge_offline",
  "bridge_device_revoked",
  "tally_not_running",
  "tally_not_running_burst",
  "tally_not_running_intermittent",
  "tally_company_unavailable",
  "tally_company_review",
  "zoho_oauth_refresh_failed",
  "rate_limit_interrupted",
  "unrecognised_recent_error",
] as const;
export type HealthReasonCode = (typeof REASON_CODES)[number];

export type Evidence = {
  kind: "connection_field" | "job_result" | "bridge_heartbeat" | "derived";
  /** Connection id, job id or device id. */
  ref: string;
  field: string;
  value: string | number | boolean | null;
};

export type FixStep = { actor: Actor; where: string; step: string };

export type HealthFinding = {
  fingerprint: string;
  connectionId: string;
  provider: ConnectionProvider;
  reasonCode: HealthReasonCode;
  verdict: HealthVerdict;
  evidence: Evidence[];
  /** Repository paths the rule is derived from. */
  ruleSources: string[];
  fix: FixStep | null;
};

export type BlindSpot = {
  connectionId: string;
  provider: ConnectionProvider;
  topic: string;
  /** What the snapshot reports about the webhook, if anything. Reported only; never used to change a verdict. */
  reported: {
    registered: boolean | null;
    lastReceivedAt: string | null;
  } | null;
  note: string;
  ruleSources: string[];
};

export type ConnectionAssessment = {
  connectionId: string;
  provider: ConnectionProvider;
  accountScope: { kind: string | null; ref: string | null };
  verdict: HealthVerdict;
  primaryReason: HealthReasonCode;
  fix: FixStep | null;
  findings: HealthFinding[];
  caveats: string[];
};

export type HealthCase = {
  fingerprint: string;
  /** Changes whenever the evidence behind any member finding changes. */
  revision: string;
  provider: ConnectionProvider;
  reasonCode: HealthReasonCode;
  verdict: HealthVerdict;
  connectionIds: string[];
  findingFingerprints: string[];
};

export type ConnectionHealthResult = {
  agent: "connection-health";
  engineVersion: string;
  inputStatus: "ok" | "invalid";
  issues: InputIssue[];
  businessId: string | null;
  observedAt: string | null;
  connections: ConnectionAssessment[];
  cases: HealthCase[];
  blindSpots: BlindSpot[];
  summary: Record<HealthVerdict, number>;
  authorizedActions: AuthorizedActions;
};

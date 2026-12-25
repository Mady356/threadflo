/**
 * Handoff Worker, phase 1 of docs/architecture/hq-shared-worker.md.
 *
 * Types only. The engine is storage-agnostic and performs no I/O, no network
 * calls and no model calls. It never executes a handoff's work.
 */

/** Goal lifecycle from "What lives where", plus `stalled` from "Leases and recovery". */
export const JOB_STATES = [
  "queued",
  "claimed",
  "discovery",
  "awaiting_plan_approval",
  "running",
  "candidate_ready",
  "awaiting_delivery",
  "delivered",
  "paused",
  "stalled",
  "failed",
  "cancelled",
] as const;
export type JobState = (typeof JOB_STATES)[number];

/** States in which a worker holds the job under a lease. */
export const LEASED_STATES: readonly JobState[] = [
  "claimed",
  "discovery",
  "awaiting_plan_approval",
  "running",
  "candidate_ready",
];
export const TERMINAL_STATES: readonly JobState[] = [
  "delivered",
  "failed",
  "cancelled",
];

/** Timings fixed by the design. Milliseconds. */
export const LEASE_MS = 90_000;
export const HEARTBEAT_MS = 20_000;
export const RECLAIM_WINDOW_MS = 10 * 60_000;
export const ENROLMENT_CODE_TTL_MS = 10 * 60_000;

/**
 * Shape of a paused engineering handoff as stored today
 * (`workspace_knowledge_handoffs.context`, written by
 * scripts/engineering-control-plane/phase4/state.mjs `dispatch`, read by
 * lib/living-map/engineering-transition.ts). Only fields the worker needs.
 */
export type HandoffContext = {
  session: string;
  version: number;
  pinned: {
    repository: string | null;
    components: string[];
    verification: string[];
  };
  notes: { id: string; version: number; component: string; text: string }[];
};

/**
 * Where the handoff came from. Hosted pickup is not approved yet, so the engine
 * policy below only admits `local_fixture` jobs.
 */
export type JobSource = "local_fixture" | "hosted";

export type Claim = {
  deviceId: string;
  fence: number;
  leaseExpiresAt: number;
  claimedAt: number;
};

export type Job = {
  id: string;
  source: JobSource;
  title: string;
  handoff: HandoffContext;
  /** Hosted session status when the snapshot was taken; null when unknown. */
  sessionStatus: "active" | "paused" | "archived" | null;
  requiredChecks: string[];
  state: JobState;
  /** Increments on every claim, including reclaim. Never decreases. */
  fence: number;
  claim: Claim | null;
  /** Founder control waiting for the worker's next checkpoint. */
  control: "pause" | "cancel" | null;
  planDigest: string | null;
  approvedPlanDigest: string | null;
  candidate: {
    digest: string;
    verifierReceipt: string;
    review: "pass" | "needs_human";
  } | null;
  deliveryAuthorization: {
    founder: string;
    candidateDigest: string;
    at: number;
  } | null;
  delivery: { branch: string; commit: string; receipt: string } | null;
  stalled: {
    deviceId: string;
    at: number;
    reason: "lease_lapsed" | "device_revoked";
  } | null;
  reason: string | null;
};

export type Device = {
  id: string;
  label: string;
  enrolledBy: string;
  enrolledAt: number;
  secretHash: string;
  tokenVersion: number;
  revokedAt: number | null;
  /** Baselines (commit SHAs) this Mac reports it can fetch. */
  baselines: string[];
  maxActiveClaims: number;
};

export type EnrolmentCode = {
  codeHash: string;
  founder: string;
  expiresAt: number;
  usedAt: number | null;
};

export type Actor =
  | { kind: "founder"; id: string }
  | { kind: "device"; id: string; tokenVersion: number }
  | { kind: "system" };

export type WorkerEvent = {
  seq: number;
  at: number;
  jobId: string | null;
  kind: string;
  actor: string;
  fence: number | null;
  detail: Record<string, string | number | boolean | null>;
};

export type Receipt = {
  actor: string;
  key: string;
  fingerprint: string;
  result: CommandResult;
};

export type WorkerState = {
  revision: number;
  devices: Record<string, Device>;
  codes: Record<string, EnrolmentCode>;
  jobs: Record<string, Job>;
  events: WorkerEvent[];
  receipts: Record<string, Receipt>;
};

export type Command =
  | { type: "create_enrolment_code"; codeHash: string }
  | {
      type: "redeem_enrolment_code";
      code: string;
      deviceId: string;
      label: string;
      secret: string;
      baselines: string[];
    }
  | { type: "revoke_device"; deviceId: string }
  | {
      type: "add_job";
      job: Pick<
        Job,
        | "id"
        | "source"
        | "title"
        | "handoff"
        | "sessionStatus"
        | "requiredChecks"
      >;
    }
  | { type: "claim" }
  | { type: "heartbeat"; jobId: string; fence: number }
  | {
      type: "report";
      jobId: string;
      fence: number;
      to: "discovery" | "paused" | "cancelled" | "failed";
      reason?: string;
    }
  | { type: "propose_plan"; jobId: string; fence: number; planDigest: string }
  | {
      type: "record_candidate";
      jobId: string;
      fence: number;
      digest: string;
      verifierReceipt: string;
      review: "pass" | "needs_human";
    }
  | { type: "submit_result"; jobId: string; fence: number }
  | {
      type: "record_delivery";
      jobId: string;
      fence: number;
      branch: string;
      commit: string;
      receipt: string;
    }
  | {
      type: "event";
      jobId: string;
      fence: number;
      kind: string;
      detail: Record<string, string | number | boolean | null>;
    }
  | { type: "approve_plan"; jobId: string; planDigest: string }
  | { type: "request_changes"; jobId: string }
  | { type: "pause"; jobId: string }
  | { type: "resume"; jobId: string }
  | { type: "cancel"; jobId: string }
  | { type: "release"; jobId: string }
  | { type: "authorize_delivery"; jobId: string; candidateDigest: string }
  | { type: "expire_leases" };

export type CommandResult =
  | {
      ok: true;
      jobId?: string | null;
      fence?: number;
      state?: JobState;
      control?: "pause" | "cancel" | null;
      deviceId?: string;
      replayed?: boolean;
    }
  | { ok: false; code: RejectCode };

export type RejectCode =
  | "worker_disabled"
  | "invalid_command"
  | "founder_required"
  | "device_required"
  | "unknown_device"
  | "device_revoked"
  | "token_stale"
  | "unknown_job"
  | "stale_fence"
  | "lease_expired"
  | "invalid_transition"
  | "plan_digest_mismatch"
  | "candidate_digest_mismatch"
  | "enrolment_code_invalid"
  | "duplicate"
  | "idempotency_conflict"
  | "store_conflict"
  | "no_eligible_job";

export type IneligibleReason =
  | "hosted_pickup_disabled"
  | "state_not_claimable"
  | "reclaim_reserved_for_stalled_device"
  | "reclaim_window_elapsed"
  | "baseline_unknown"
  | "baseline_not_fetchable"
  | "session_not_active"
  | "session_status_unknown"
  | "device_at_capacity"
  | "device_revoked";

export type Eligibility = {
  jobId: string;
  eligible: boolean;
  reasons: IneligibleReason[];
};

/** Engine policy. Hosted pickup is a literal `false` until founders approve activation. */
export type WorkerPolicy = { enabled: boolean; hostedPickup: false };

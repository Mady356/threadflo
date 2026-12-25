import { createHash } from "node:crypto";
import {
  ENROLMENT_CODE_TTL_MS,
  LEASED_STATES,
  LEASE_MS,
  RECLAIM_WINDOW_MS,
  type Actor,
  type Command,
  type CommandResult,
  type Device,
  type Eligibility,
  type IneligibleReason,
  type Job,
  type RejectCode,
  type WorkerEvent,
  type WorkerPolicy,
  type WorkerState,
} from "./types";

/**
 * Pure state machine for the shared HQ worker queue (phase 1). Every function
 * takes the current state and returns a new one. No I/O, clocks or randomness:
 * the caller passes `now` and any secret material.
 *
 * Handoff titles and notes are data. Nothing here reads them to decide anything.
 */

export const DEFAULT_POLICY: WorkerPolicy = {
  enabled: false,
  hostedPickup: false,
};

/** Off unless the flag is exactly "1". Hosted pickup stays off regardless. */
export function workerPolicyFromEnv(
  env: Record<string, string | undefined>,
): WorkerPolicy {
  return {
    enabled: env.THREADFLO_HQ_HANDOFF_WORKER === "1",
    hostedPickup: false,
  };
}

const ID = /^[a-z0-9][a-z0-9-]{2,62}$/;
const DIGEST = /^[0-9a-f]{64}$/;
const COMMIT = /^[0-9a-f]{40}$/;
const EVENT_KIND = /^[a-z][a-z0-9_.]{1,48}$/;

export const sha256 = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const fingerprint = (command: Command) => sha256(JSON.stringify(command));
export const deliveryBranch = (jobId: string) =>
  `codex/engineering-review/${jobId}`;

export function emptyState(): WorkerState {
  return {
    revision: 0,
    devices: {},
    codes: {},
    jobs: {},
    events: [],
    receipts: {},
  };
}

export function actorLabel(actor: Actor) {
  return actor.kind === "system" ? "system" : `${actor.kind}:${actor.id}`;
}

export type Applied = {
  state: WorkerState;
  result: CommandResult;
  changed: boolean;
};

class Reject extends Error {
  constructor(readonly code: RejectCode) {
    super(code);
  }
}
const fail = (code: RejectCode): never => {
  throw new Reject(code);
};

/**
 * Apply one command. `key` is the caller's idempotency key: a repeated key with
 * the same command returns the first result without changing anything; with a
 * different command it is rejected.
 */
export function apply(
  current: WorkerState,
  actor: Actor,
  key: string,
  command: Command,
  now: number,
  policy: WorkerPolicy = DEFAULT_POLICY,
): Applied {
  if (!policy.enabled)
    return {
      state: current,
      result: { ok: false, code: "worker_disabled" },
      changed: false,
    };
  const receiptKey = `${actorLabel(actor)}|${key}`;
  const prior = current.receipts[receiptKey];
  if (prior) {
    if (prior.fingerprint !== fingerprint(command)) {
      return {
        state: current,
        result: { ok: false, code: "idempotency_conflict" },
        changed: false,
      };
    }
    return {
      state: current,
      result: { ...prior.result, ...(prior.result.ok && { replayed: true }) },
      changed: false,
    };
  }
  const state = structuredClone(current);
  try {
    if (!/^[A-Za-z0-9_.:-]{8,120}$/.test(key)) fail("invalid_command");
    const result = run(state, actor, command, now, policy);
    state.revision += 1;
    state.receipts[receiptKey] = {
      actor: actorLabel(actor),
      key,
      fingerprint: fingerprint(command),
      result,
    };
    return { state, result, changed: true };
  } catch (error) {
    if (error instanceof Reject)
      return {
        state: current,
        result: { ok: false, code: error.code },
        changed: false,
      };
    throw error;
  }
}

function emit(
  state: WorkerState,
  now: number,
  actor: Actor,
  job: Job | null,
  kind: string,
  detail: WorkerEvent["detail"] = {},
) {
  state.events.push({
    seq: state.events.length + 1,
    at: now,
    jobId: job?.id ?? null,
    kind,
    actor: actorLabel(actor),
    fence: job?.fence ?? null,
    detail,
  });
}

function founder(actor: Actor) {
  if (actor.kind !== "founder" || !ID.test(actor.id)) fail("founder_required");
}

function device(state: WorkerState, actor: Actor): Device {
  if (actor.kind !== "device") return fail("device_required");
  const found = state.devices[actor.id];
  if (!found) return fail("unknown_device");
  if (found.revokedAt !== null) return fail("device_revoked");
  if (found.tokenVersion !== actor.tokenVersion) return fail("token_stale");
  return found;
}

function job(state: WorkerState, id: string): Job {
  return state.jobs[id] ?? fail("unknown_job");
}

/** A fenced call must come from the current lease holder, quote the current fence, and arrive before expiry. */
function held(
  state: WorkerState,
  actor: Actor,
  id: string,
  fence: number,
  now: number,
): Job {
  const owner = device(state, actor);
  const target = job(state, id);
  if (
    !target.claim ||
    target.claim.deviceId !== owner.id ||
    target.fence !== fence ||
    target.claim.fence !== fence
  ) {
    return fail("stale_fence");
  }
  if (now > target.claim.leaseExpiresAt) return fail("lease_expired");
  return target;
}

const leased = (target: Job) => LEASED_STATES.includes(target.state);

/** A lease ended without a clean report: lapse or revocation. Never hands the job to another Mac automatically. */
function endLease(
  state: WorkerState,
  target: Job,
  now: number,
  reason: "lease_lapsed" | "device_revoked",
) {
  const deviceId = target.claim!.deviceId;
  target.claim = null;
  if (target.control === "cancel") {
    target.state = "cancelled";
  } else if (target.control === "pause") {
    target.state = "paused";
  } else if (target.candidate) {
    // The candidate is already in the ledger; delivery re-verifies exact bytes on any Mac.
    target.state = "awaiting_delivery";
  } else {
    target.state = "stalled";
    target.stalled = { deviceId, at: now, reason };
  }
  target.control = null;
  target.reason = reason;
  emit(state, now, { kind: "system" }, target, `lease.${reason}`, {
    device: deviceId,
    to: target.state,
  });
}

export function expireLeases(state: WorkerState, now: number) {
  for (const target of Object.values(state.jobs).sort((a, b) =>
    a.id.localeCompare(b.id),
  )) {
    if (target.claim && leased(target) && now > target.claim.leaseExpiresAt)
      endLease(state, target, now, "lease_lapsed");
  }
}

/** Which jobs this device may claim now, and why not for the others. */
export function eligibility(
  state: WorkerState,
  deviceId: string,
  now: number,
  policy: WorkerPolicy = DEFAULT_POLICY,
): Eligibility[] {
  const owner = state.devices[deviceId];
  const active = Object.values(state.jobs).filter(
    (item) => item.claim?.deviceId === deviceId && leased(item),
  ).length;
  return Object.values(state.jobs)
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((target) => {
      const reasons: IneligibleReason[] = [];
      if (!owner || owner.revokedAt !== null) reasons.push("device_revoked");
      if (target.source === "hosted" && !policy.hostedPickup)
        reasons.push("hosted_pickup_disabled");
      if (target.state === "stalled" && target.stalled) {
        if (target.stalled.reason !== "lease_lapsed")
          reasons.push("state_not_claimable");
        else if (target.stalled.deviceId !== deviceId)
          reasons.push("reclaim_reserved_for_stalled_device");
        else if (now - target.stalled.at > RECLAIM_WINDOW_MS)
          reasons.push("reclaim_window_elapsed");
      } else if (target.state !== "queued") reasons.push("state_not_claimable");
      const baseline = target.handoff.pinned.repository;
      if (!baseline) reasons.push("baseline_unknown");
      else if (!owner?.baselines.includes(baseline))
        reasons.push("baseline_not_fetchable");
      if (target.sessionStatus === null) reasons.push("session_status_unknown");
      else if (target.sessionStatus !== "active")
        reasons.push("session_not_active");
      if (owner && active >= owner.maxActiveClaims)
        reasons.push("device_at_capacity");
      return { jobId: target.id, eligible: reasons.length === 0, reasons };
    });
}

function run(
  state: WorkerState,
  actor: Actor,
  command: Command,
  now: number,
  policy: WorkerPolicy,
): CommandResult {
  switch (command.type) {
    case "create_enrolment_code": {
      founder(actor);
      if (!DIGEST.test(command.codeHash)) fail("invalid_command");
      if (state.codes[command.codeHash]) fail("duplicate");
      state.codes[command.codeHash] = {
        codeHash: command.codeHash,
        founder: (actor as { id: string }).id,
        expiresAt: now + ENROLMENT_CODE_TTL_MS,
        usedAt: null,
      };
      emit(state, now, actor, null, "device.code_created");
      return { ok: true };
    }
    case "redeem_enrolment_code": {
      if (actor.kind !== "device" || actor.id !== command.deviceId)
        fail("device_required");
      if (
        !ID.test(command.deviceId) ||
        command.secret.length < 43 ||
        command.baselines.some((item) => !COMMIT.test(item))
      ) {
        fail("invalid_command");
      }
      const code = state.codes[sha256(command.code.trim().toUpperCase())];
      if (!code || code.usedAt !== null || now > code.expiresAt)
        fail("enrolment_code_invalid");
      if (state.devices[command.deviceId]) fail("duplicate");
      code!.usedAt = now;
      state.devices[command.deviceId] = {
        id: command.deviceId,
        label: command.label.slice(0, 80),
        enrolledBy: code!.founder,
        enrolledAt: now,
        secretHash: sha256(command.secret),
        tokenVersion: 1,
        revokedAt: null,
        baselines: [...new Set(command.baselines)].sort(),
        maxActiveClaims: 1,
      };
      emit(state, now, actor, null, "device.enrolled", {
        device: command.deviceId,
      });
      return { ok: true, deviceId: command.deviceId };
    }
    case "revoke_device": {
      founder(actor);
      const target = state.devices[command.deviceId] ?? fail("unknown_device");
      if (target.revokedAt !== null) fail("device_revoked");
      target.revokedAt = now;
      target.tokenVersion += 1;
      emit(state, now, actor, null, "device.revoked", { device: target.id });
      for (const item of Object.values(state.jobs).sort((a, b) =>
        a.id.localeCompare(b.id),
      )) {
        if (item.claim?.deviceId === target.id && leased(item))
          endLease(state, item, now, "device_revoked");
      }
      return { ok: true, deviceId: target.id };
    }
    case "add_job": {
      founder(actor);
      const input = command.job;
      if (
        !ID.test(input.id) ||
        !["local_fixture", "hosted"].includes(input.source)
      )
        fail("invalid_command");
      if (state.jobs[input.id]) fail("duplicate");
      state.jobs[input.id] = {
        ...structuredClone(input),
        state: "queued",
        fence: 0,
        claim: null,
        control: null,
        planDigest: null,
        approvedPlanDigest: null,
        candidate: null,
        deliveryAuthorization: null,
        delivery: null,
        stalled: null,
        reason: null,
      };
      emit(state, now, actor, state.jobs[input.id], "job.queued", {
        source: input.source,
      });
      return { ok: true, jobId: input.id, state: "queued" };
    }
    case "claim": {
      const owner = device(state, actor);
      expireLeases(state, now);
      const open = new Set(
        eligibility(state, owner.id, now, policy)
          .filter((item) => item.eligible)
          .map((item) => item.jobId),
      );
      // A restarted worker reclaims its own stalled goals first.
      const pick = Object.values(state.jobs)
        .filter((item) => open.has(item.id))
        .sort(
          (a, b) =>
            Number(b.state === "stalled") - Number(a.state === "stalled") ||
            a.id.localeCompare(b.id),
        )[0];
      if (!pick) return fail("no_eligible_job");
      pick.fence += 1;
      pick.claim = {
        deviceId: owner.id,
        fence: pick.fence,
        leaseExpiresAt: now + LEASE_MS,
        claimedAt: now,
      };
      pick.state = "claimed";
      pick.stalled = null;
      pick.reason = null;
      emit(state, now, actor, pick, "dispatch.claimed");
      return { ok: true, jobId: pick.id, fence: pick.fence, state: pick.state };
    }
    case "heartbeat": {
      const target = held(state, actor, command.jobId, command.fence, now);
      target.claim!.leaseExpiresAt = now + LEASE_MS;
      return {
        ok: true,
        jobId: target.id,
        fence: target.fence,
        state: target.state,
        control: target.control,
      };
    }
    case "report": {
      const target = held(state, actor, command.jobId, command.fence, now);
      const allowed =
        (command.to === "discovery" && target.state === "claimed") ||
        (command.to === "paused" && target.control === "pause") ||
        (command.to === "cancelled" && target.control === "cancel") ||
        command.to === "failed";
      if (!allowed) fail("invalid_transition");
      target.state = command.to;
      if (command.to !== "discovery") {
        target.claim = null;
        target.control = null;
        target.reason =
          command.reason && /^[a-z_]{1,40}$/.test(command.reason)
            ? command.reason
            : command.to;
      }
      emit(state, now, actor, target, `job.${command.to}`);
      return { ok: true, jobId: target.id, state: target.state };
    }
    case "propose_plan": {
      const target = held(state, actor, command.jobId, command.fence, now);
      if (target.state !== "discovery" || target.control)
        fail("invalid_transition");
      if (!DIGEST.test(command.planDigest)) fail("invalid_command");
      target.planDigest = command.planDigest;
      target.state = "awaiting_plan_approval";
      emit(state, now, actor, target, "plan.proposed", {
        planDigest: command.planDigest,
      });
      return { ok: true, jobId: target.id, state: target.state };
    }
    case "record_candidate": {
      const target = held(state, actor, command.jobId, command.fence, now);
      if (target.state !== "running" || target.control)
        fail("invalid_transition");
      if (!DIGEST.test(command.digest) || !DIGEST.test(command.verifierReceipt))
        fail("invalid_command");
      target.candidate = {
        digest: command.digest,
        verifierReceipt: command.verifierReceipt,
        review: command.review,
      };
      target.state = "candidate_ready";
      emit(state, now, actor, target, "candidate.recorded", {
        digest: command.digest,
        review: command.review,
      });
      return { ok: true, jobId: target.id, state: target.state };
    }
    case "submit_result": {
      const target = held(state, actor, command.jobId, command.fence, now);
      if (target.state !== "candidate_ready" || !target.candidate)
        fail("invalid_transition");
      target.state = "awaiting_delivery";
      target.claim = null;
      emit(state, now, actor, target, "result.submitted", {
        digest: target.candidate!.digest,
      });
      return { ok: true, jobId: target.id, state: target.state };
    }
    case "record_delivery": {
      const owner = device(state, actor);
      const target = job(state, command.jobId);
      if (command.fence !== target.fence) fail("stale_fence");
      const auth = target.deliveryAuthorization;
      if (target.state !== "awaiting_delivery" || !auth || !target.candidate)
        fail("invalid_transition");
      if (auth!.candidateDigest !== target.candidate!.digest)
        fail("candidate_digest_mismatch");
      if (
        command.branch !== deliveryBranch(target.id) ||
        !COMMIT.test(command.commit) ||
        !DIGEST.test(command.receipt)
      ) {
        fail("invalid_command");
      }
      target.delivery = {
        branch: command.branch,
        commit: command.commit,
        receipt: command.receipt,
      };
      target.state = "delivered";
      emit(state, now, actor, target, "delivery.recorded", {
        device: owner.id,
        commit: command.commit,
      });
      return { ok: true, jobId: target.id, state: target.state };
    }
    case "event": {
      const target = held(state, actor, command.jobId, command.fence, now);
      if (
        !EVENT_KIND.test(command.kind) ||
        Object.keys(command.detail).length > 12
      )
        fail("invalid_command");
      const detail: WorkerEvent["detail"] = {};
      for (const [name, value] of Object.entries(command.detail)) {
        if (!/^[a-zA-Z][a-zA-Z0-9_]{0,30}$/.test(name)) fail("invalid_command");
        detail[name] = typeof value === "string" ? value.slice(0, 200) : value;
      }
      emit(state, now, actor, target, `progress.${command.kind}`, detail);
      return { ok: true, jobId: target.id };
    }
    case "approve_plan": {
      founder(actor);
      const target = job(state, command.jobId);
      if (target.state !== "awaiting_plan_approval") fail("invalid_transition");
      if (command.planDigest !== target.planDigest)
        fail("plan_digest_mismatch");
      target.approvedPlanDigest = command.planDigest;
      target.state = "running";
      emit(state, now, actor, target, "plan.approved", {
        planDigest: command.planDigest,
      });
      return { ok: true, jobId: target.id, state: target.state };
    }
    case "request_changes": {
      founder(actor);
      const target = job(state, command.jobId);
      if (target.state !== "awaiting_plan_approval") fail("invalid_transition");
      target.planDigest = null;
      target.state = "discovery";
      emit(state, now, actor, target, "plan.changes_requested");
      return { ok: true, jobId: target.id, state: target.state };
    }
    case "pause":
    case "cancel": {
      founder(actor);
      const target = job(state, command.jobId);
      if (leased(target)) {
        if (target.control === "cancel") fail("invalid_transition");
        target.control = command.type;
      } else if (
        target.state === "queued" ||
        (command.type === "cancel" &&
          ["paused", "stalled", "awaiting_delivery"].includes(target.state))
      ) {
        target.state = command.type === "pause" ? "paused" : "cancelled";
        target.reason = command.type;
      } else fail("invalid_transition");
      emit(state, now, actor, target, `control.${command.type}`, {
        to: target.state,
      });
      return {
        ok: true,
        jobId: target.id,
        state: target.state,
        control: target.control,
      };
    }
    case "resume": {
      founder(actor);
      const target = job(state, command.jobId);
      if (target.state !== "paused") fail("invalid_transition");
      target.state = "queued";
      target.reason = null;
      emit(state, now, actor, target, "control.resume");
      return { ok: true, jobId: target.id, state: target.state };
    }
    case "release": {
      founder(actor);
      const target = job(state, command.jobId);
      const stalled = target.stalled;
      if (target.state !== "stalled" || !stalled)
        return fail("invalid_transition");
      if (
        stalled.reason === "lease_lapsed" &&
        now - stalled.at <= RECLAIM_WINDOW_MS
      )
        fail("invalid_transition");
      target.state = "queued";
      target.stalled = null;
      target.reason = "released_by_founder";
      emit(state, now, actor, target, "control.release");
      return { ok: true, jobId: target.id, state: target.state };
    }
    case "authorize_delivery": {
      founder(actor);
      const target = job(state, command.jobId);
      if (target.state !== "awaiting_delivery" || !target.candidate)
        fail("invalid_transition");
      if (command.candidateDigest !== target.candidate!.digest)
        fail("candidate_digest_mismatch");
      target.deliveryAuthorization = {
        founder: (actor as { id: string }).id,
        candidateDigest: command.candidateDigest,
        at: now,
      };
      emit(state, now, actor, target, "delivery.authorized", {
        candidateDigest: command.candidateDigest,
      });
      return { ok: true, jobId: target.id, state: target.state };
    }
    case "expire_leases": {
      if (actor.kind !== "system") fail("invalid_command");
      expireLeases(state, now);
      return { ok: true };
    }
    default:
      return fail("invalid_command");
  }
}

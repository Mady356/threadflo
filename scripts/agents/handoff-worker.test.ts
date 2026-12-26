import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  deliveryPlan,
  quoteText,
} from "../../lib/living-map/agents/handoff-worker/delivery-plan";
import {
  apply,
  eligibility,
  emptyState,
  sha256,
  workerPolicyFromEnv,
} from "../../lib/living-map/agents/handoff-worker/engine";
import {
  HandoffWorkerService,
  MemoryStore,
  rebuild,
} from "../../lib/living-map/agents/handoff-worker/store";
import {
  LEASE_MS,
  RECLAIM_WINDOW_MS,
  type Actor,
  type Command,
  type Job,
  type WorkerPolicy,
} from "../../lib/living-map/agents/handoff-worker/types";

type Fixture = {
  baseline: string;
  otherBaseline: string;
  jobs: Pick<
    Job,
    "id" | "source" | "title" | "handoff" | "sessionStatus" | "requiredChecks"
  >[];
};
const fixture = JSON.parse(
  readFileSync(
    new URL(
      "../../fixtures/agents/handoff-worker/handoffs.json",
      import.meta.url,
    ),
    "utf8",
  ),
) as Fixture;

const ON: WorkerPolicy = { enabled: true, hostedPickup: false };
const asha: Actor = { kind: "founder", id: "founder-asha" };
const ravi: Actor = { kind: "founder", id: "founder-ravi" };
const system: Actor = { kind: "system" };
const T0 = 1_800_000_000_000;
const digest = (label: string) => sha256(label);
const SECRET_A = "a".repeat(43) + "-fake-device-secret";
const SECRET_B = "b".repeat(43) + "-fake-device-secret";

let counter = 0;
const key = () => `key-${String(++counter).padStart(6, "0")}`;

function mac(id: string, tokenVersion = 1): Actor {
  return { kind: "device", id, tokenVersion };
}

/** Enrol two Macs and queue the given fixture jobs. */
function setup(
  jobIds: string[] = ["job-alpha"],
  baselines: string[] = [fixture.baseline],
) {
  const service = new HandoffWorkerService(new MemoryStore(), ON);
  for (const [id, secret, code] of [
    ["mac-asha", SECRET_A, "ABC234"],
    ["mac-ravi", SECRET_B, "XYZ789"],
  ] as const) {
    assert.deepEqual(
      service.dispatch(
        asha,
        key(),
        { type: "create_enrolment_code", codeHash: sha256(code) },
        T0,
      ),
      { ok: true },
    );
    const redeemed = service.dispatch(
      mac(id),
      key(),
      {
        type: "redeem_enrolment_code",
        code,
        deviceId: id,
        label: `${id} laptop`,
        secret,
        baselines,
      },
      T0 + 1000,
    );
    assert.equal(redeemed.ok, true, JSON.stringify(redeemed));
  }
  for (const id of jobIds) {
    const job = fixture.jobs.find((item) => item.id === id)!;
    assert.equal(
      service.dispatch(ravi, key(), { type: "add_job", job }, T0 + 2000).ok,
      true,
    );
  }
  return service;
}

function claimed(service: HandoffWorkerService, device: string, now: number) {
  const result = service.dispatch(mac(device), key(), { type: "claim" }, now);
  assert.equal(result.ok, true, JSON.stringify(result));
  return result as { ok: true; jobId: string; fence: number };
}

/** Drive a claimed job through discovery, plan approval and a recorded candidate. */
function toCandidate(
  service: HandoffWorkerService,
  device: string,
  jobId: string,
  fence: number,
  now: number,
) {
  const steps: [Actor, Command][] = [
    [mac(device), { type: "report", jobId, fence, to: "discovery" }],
    [
      mac(device),
      { type: "propose_plan", jobId, fence, planDigest: digest("plan") },
    ],
    [asha, { type: "approve_plan", jobId, planDigest: digest("plan") }],
    [
      mac(device),
      {
        type: "record_candidate",
        jobId,
        fence,
        digest: digest("candidate"),
        verifierReceipt: digest("receipt"),
        review: "pass",
      },
    ],
  ];
  for (const [actor, command] of steps) {
    const result = service.dispatch(actor, key(), command, now);
    assert.equal(result.ok, true, `${command.type}: ${JSON.stringify(result)}`);
  }
}

test("off by default: every command is refused and nothing changes", () => {
  const state = emptyState();
  const result = apply(
    state,
    asha,
    "key-00000001",
    { type: "create_enrolment_code", codeHash: digest("x") },
    T0,
  );
  assert.deepEqual(result.result, { ok: false, code: "worker_disabled" });
  assert.equal(result.state, state);
  assert.equal(workerPolicyFromEnv({}).enabled, false);
  assert.equal(
    workerPolicyFromEnv({ THREADFLO_HQ_HANDOFF_WORKER: "true" }).enabled,
    false,
  );
  assert.equal(
    workerPolicyFromEnv({ THREADFLO_HQ_HANDOFF_WORKER: "1" }).enabled,
    true,
  );
  assert.equal(
    workerPolicyFromEnv({ THREADFLO_HQ_HANDOFF_WORKER: "1" }).hostedPickup,
    false,
  );
});

test("enrolment: code is single use, expires after 10 minutes, and secrets are stored only as hashes", () => {
  const service = setup();
  const state = service.state();
  assert.equal(state.devices["mac-asha"].secretHash, sha256(SECRET_A));
  assert.ok(
    !JSON.stringify(state).includes(SECRET_A),
    "raw device secret must not be stored",
  );
  assert.ok(
    !JSON.stringify(state).includes("ABC234"),
    "raw enrolment code must not be stored",
  );
  const reuse = service.dispatch(
    mac("mac-third"),
    key(),
    {
      type: "redeem_enrolment_code",
      code: "ABC234",
      deviceId: "mac-third",
      label: "x",
      secret: SECRET_A,
      baselines: [],
    },
    T0 + 5000,
  );
  assert.deepEqual(reuse, { ok: false, code: "enrolment_code_invalid" });
  service.dispatch(
    asha,
    key(),
    { type: "create_enrolment_code", codeHash: sha256("LATE22") },
    T0,
  );
  const late = service.dispatch(
    mac("mac-late"),
    key(),
    {
      type: "redeem_enrolment_code",
      code: "LATE22",
      deviceId: "mac-late",
      label: "x",
      secret: SECRET_A,
      baselines: [],
    },
    T0 + 10 * 60_000 + 1,
  );
  assert.deepEqual(late, { ok: false, code: "enrolment_code_invalid" });
  // A device cannot enrol devices or approve anything.
  assert.deepEqual(
    service.dispatch(
      mac("mac-asha"),
      key(),
      { type: "create_enrolment_code", codeHash: digest("y") },
      T0,
    ),
    { ok: false, code: "founder_required" },
  );
});

test("concurrent claims: two Macs race for one job and exactly one wins", () => {
  const seeded = setup(["job-alpha"]);
  const snapshot = seeded.state();
  // Both workers read the same revision and decide independently.
  const a = apply(
    snapshot,
    mac("mac-asha"),
    "claim-asha-01",
    { type: "claim" },
    T0 + 3000,
    ON,
  );
  const b = apply(
    snapshot,
    mac("mac-ravi"),
    "claim-ravi-01",
    { type: "claim" },
    T0 + 3000,
    ON,
  );
  assert.equal(a.result.ok && a.result.jobId, "job-alpha");
  assert.equal(b.result.ok && b.result.jobId, "job-alpha");
  const shared = MemoryStore.seeded(snapshot);
  assert.equal(
    shared.commit(snapshot.revision, a.state, {
      actor: mac("mac-asha"),
      key: "claim-asha-01",
      command: { type: "claim" },
      now: T0 + 3000,
    }),
    true,
  );
  assert.equal(
    shared.commit(snapshot.revision, b.state, {
      actor: mac("mac-ravi"),
      key: "claim-ravi-01",
      command: { type: "claim" },
      now: T0 + 3000,
    }),
    false,
  );
  // The service retries the loser against the new revision: nothing left to claim.
  const loser = new HandoffWorkerService(shared, ON).dispatch(
    mac("mac-ravi"),
    "claim-ravi-01",
    { type: "claim" },
    T0 + 3000,
  );
  assert.deepEqual(loser, { ok: false, code: "no_eligible_job" });
  const job = shared.load().state.jobs["job-alpha"];
  assert.equal(job.claim?.deviceId, "mac-asha");
  assert.equal(job.fence, 1);
});

test("eligibility: hosted handoffs, unknown or unfetchable baselines, inactive sessions and capacity", () => {
  const service = setup(["job-alpha", "job-beta", "job-hosted"]);
  const now = T0 + 3000;
  const before = eligibility(service.state(), "mac-asha", now, ON);
  assert.deepEqual(
    before.find((item) => item.jobId === "job-hosted")?.reasons,
    ["hosted_pickup_disabled"],
  );
  assert.equal(
    before.find((item) => item.jobId === "job-alpha")?.eligible,
    true,
  );
  const first = claimed(service, "mac-asha", now);
  assert.equal(first.jobId, "job-alpha");
  const after = eligibility(service.state(), "mac-asha", now, ON);
  assert.ok(
    after
      .find((item) => item.jobId === "job-beta")
      ?.reasons.includes("device_at_capacity"),
  );
  // Never picks up the hosted job, even when it is the only one left for the other Mac.
  const second = claimed(service, "mac-ravi", now);
  assert.equal(second.jobId, "job-beta");
  assert.deepEqual(
    service.dispatch(mac("mac-ravi"), key(), { type: "claim" }, now),
    { ok: false, code: "no_eligible_job" },
  );

  // Mutation: a different baseline, a missing baseline and an unknown session status each block eligibility.
  const state = structuredClone(service.state());
  const alpha = state.jobs["job-alpha"];
  const variants: [Partial<Job>, string][] = [
    [
      {
        handoff: {
          ...alpha.handoff,
          pinned: {
            ...alpha.handoff.pinned,
            repository: fixture.otherBaseline,
          },
        },
      },
      "baseline_not_fetchable",
    ],
    [
      {
        handoff: {
          ...alpha.handoff,
          pinned: { ...alpha.handoff.pinned, repository: null },
        },
      },
      "baseline_unknown",
    ],
    [{ sessionStatus: null }, "session_status_unknown"],
    [{ sessionStatus: "archived" }, "session_not_active"],
  ];
  for (const [patch, reason] of variants) {
    const copy = structuredClone(state);
    copy.jobs["job-x"] = {
      ...structuredClone(alpha),
      ...patch,
      id: "job-x",
      state: "queued",
      claim: null,
    };
    const row = eligibility(copy, "mac-ravi", now, {
      enabled: true,
      hostedPickup: false,
    });
    assert.ok(
      row
        .find((item) => item.jobId === "job-x")
        ?.reasons.includes(reason as never),
      reason,
    );
  }
});

test("lease lapse: job stalls, the stale fence is rejected, and only the same Mac reclaims within 10 minutes", () => {
  const service = setup(["job-alpha"]);
  const first = claimed(service, "mac-asha", T0 + 3000);
  assert.equal(
    service.dispatch(
      mac("mac-asha"),
      key(),
      {
        type: "report",
        jobId: "job-alpha",
        fence: first.fence,
        to: "discovery",
      },
      T0 + 4000,
    ).ok,
    true,
  );
  // Heartbeat renews the lease and returns pending control.
  const beat = service.dispatch(
    mac("mac-asha"),
    key(),
    { type: "heartbeat", jobId: "job-alpha", fence: first.fence },
    T0 + 20_000,
  );
  assert.deepEqual(beat, {
    ok: true,
    jobId: "job-alpha",
    fence: 1,
    state: "discovery",
    control: null,
  });

  const lapse = T0 + 20_000 + LEASE_MS + 1;
  assert.deepEqual(
    service.dispatch(
      mac("mac-asha"),
      key(),
      { type: "heartbeat", jobId: "job-alpha", fence: first.fence },
      lapse,
    ),
    { ok: false, code: "lease_expired" },
  );
  service.dispatch(system, key(), { type: "expire_leases" }, lapse);
  const stalled = service.state().jobs["job-alpha"];
  assert.equal(stalled.state, "stalled");
  assert.equal(stalled.claim, null);
  assert.deepEqual(stalled.stalled, {
    deviceId: "mac-asha",
    at: lapse,
    reason: "lease_lapsed",
  });

  // No automatic hand-over to the other Mac.
  assert.deepEqual(
    service.dispatch(mac("mac-ravi"), key(), { type: "claim" }, lapse + 1),
    { ok: false, code: "no_eligible_job" },
  );
  assert.deepEqual(
    eligibility(service.state(), "mac-ravi", lapse + 1, ON)[0].reasons,
    ["reclaim_reserved_for_stalled_device"],
  );
  // A founder cannot release inside the reclaim window.
  assert.deepEqual(
    service.dispatch(
      asha,
      key(),
      { type: "release", jobId: "job-alpha" },
      lapse + 1,
    ),
    { ok: false, code: "invalid_transition" },
  );

  // Same Mac reclaims with a new fence; its old fence is now stale for every fenced call.
  const again = claimed(service, "mac-asha", lapse + 60_000);
  assert.equal(again.fence, 2);
  for (const command of [
    { type: "heartbeat", jobId: "job-alpha", fence: 1 },
    { type: "report", jobId: "job-alpha", fence: 1, to: "failed" },
    {
      type: "event",
      jobId: "job-alpha",
      fence: 1,
      kind: "task_started",
      detail: {},
    },
  ] as Command[]) {
    assert.deepEqual(
      service.dispatch(mac("mac-asha"), key(), command, lapse + 60_001),
      { ok: false, code: "stale_fence" },
      command.type,
    );
  }
  assert.equal(service.state().jobs["job-alpha"].state, "claimed");
});

test("takeover after the reclaim window: founder release, new fence on the other Mac, old holder rejected", () => {
  const service = setup(["job-alpha"]);
  const first = claimed(service, "mac-asha", T0 + 3000);
  const lapse = T0 + 3000 + LEASE_MS + 1;
  service.dispatch(system, key(), { type: "expire_leases" }, lapse);
  const later = lapse + RECLAIM_WINDOW_MS + 1;
  assert.deepEqual(
    eligibility(service.state(), "mac-asha", later, ON)[0].reasons,
    ["reclaim_window_elapsed"],
  );
  assert.equal(
    service.dispatch(
      ravi,
      key(),
      { type: "release", jobId: "job-alpha" },
      later,
    ).ok,
    true,
  );
  const takeover = claimed(service, "mac-ravi", later + 1);
  assert.equal(takeover.fence, first.fence + 1);
  // The old Mac wakes up and reports with its stale fence.
  assert.deepEqual(
    service.dispatch(
      mac("mac-asha"),
      key(),
      {
        type: "report",
        jobId: "job-alpha",
        fence: first.fence,
        to: "discovery",
      },
      later + 2,
    ),
    { ok: false, code: "stale_fence" },
  );
  assert.equal(service.state().jobs["job-alpha"].claim?.deviceId, "mac-ravi");
});

test("lapse after a candidate keeps the job at awaiting delivery", () => {
  const service = setup(["job-alpha"]);
  const first = claimed(service, "mac-asha", T0 + 3000);
  toCandidate(service, "mac-asha", "job-alpha", first.fence, T0 + 4000);
  service.dispatch(
    system,
    key(),
    { type: "expire_leases" },
    T0 + 4000 + LEASE_MS + 1,
  );
  const job = service.state().jobs["job-alpha"];
  assert.equal(job.state, "awaiting_delivery");
  assert.equal(job.stalled, null);
});

test("full path: plan digest binding, delivery authorization and a dry-run DeliveryPlan", () => {
  const service = setup(["job-alpha"]);
  const first = claimed(service, "mac-asha", T0 + 3000);
  const fence = first.fence;
  service.dispatch(
    mac("mac-asha"),
    key(),
    { type: "report", jobId: "job-alpha", fence, to: "discovery" },
    T0 + 4000,
  );
  service.dispatch(
    mac("mac-asha"),
    key(),
    {
      type: "propose_plan",
      jobId: "job-alpha",
      fence,
      planDigest: digest("plan"),
    },
    T0 + 5000,
  );
  // The worker cannot approve its own plan; a founder must, with the exact digest.
  assert.deepEqual(
    service.dispatch(
      mac("mac-asha"),
      key(),
      { type: "approve_plan", jobId: "job-alpha", planDigest: digest("plan") },
      T0 + 6000,
    ),
    { ok: false, code: "founder_required" },
  );
  assert.deepEqual(
    service.dispatch(
      ravi,
      key(),
      { type: "approve_plan", jobId: "job-alpha", planDigest: digest("other") },
      T0 + 6000,
    ),
    { ok: false, code: "plan_digest_mismatch" },
  );
  assert.equal(
    service.dispatch(
      ravi,
      key(),
      { type: "approve_plan", jobId: "job-alpha", planDigest: digest("plan") },
      T0 + 6000,
    ).ok,
    true,
  );
  service.dispatch(
    mac("mac-asha"),
    key(),
    {
      type: "record_candidate",
      jobId: "job-alpha",
      fence,
      digest: digest("candidate"),
      verifierReceipt: digest("receipt"),
      review: "pass",
    },
    T0 + 7000,
  );
  assert.deepEqual(
    deliveryPlan(service.state().jobs["job-alpha"], "example/threadflo-fixture")
      .blockers,
    ["not_awaiting_delivery", "delivery_not_authorized"],
  );
  service.dispatch(
    mac("mac-asha"),
    key(),
    { type: "submit_result", jobId: "job-alpha", fence },
    T0 + 8000,
  );
  assert.deepEqual(
    service.dispatch(
      asha,
      key(),
      {
        type: "authorize_delivery",
        jobId: "job-alpha",
        candidateDigest: digest("x"),
      },
      T0 + 9000,
    ),
    { ok: false, code: "candidate_digest_mismatch" },
  );
  assert.equal(
    service.dispatch(
      asha,
      key(),
      {
        type: "authorize_delivery",
        jobId: "job-alpha",
        candidateDigest: digest("candidate"),
      },
      T0 + 9000,
    ).ok,
    true,
  );

  const result = deliveryPlan(
    service.state().jobs["job-alpha"],
    "example/threadflo-fixture",
  );
  assert.deepEqual(result.blockers, []);
  const plan = result.plan!;
  assert.equal(plan.dryRun, true);
  assert.equal(plan.executable, false);
  assert.equal(plan.network, "none");
  assert.equal(plan.credential.provisioned, false);
  assert.deepEqual(plan.authorizedActions, []);
  assert.equal(plan.push.branch, "codex/engineering-review/job-alpha");
  assert.equal(plan.push.base, fixture.baseline);
  assert.equal(plan.push.expectedCandidateDigest, digest("candidate"));
  assert.equal(plan.pullRequest.draft, true);

  // Delivery receipt must quote the current fence and the exact branch.
  assert.deepEqual(
    service.dispatch(
      mac("mac-ravi"),
      key(),
      {
        type: "record_delivery",
        jobId: "job-alpha",
        fence: 0,
        branch: plan.push.branch,
        commit: "c".repeat(40),
        receipt: digest("d"),
      },
      T0 + 10_000,
    ),
    { ok: false, code: "stale_fence" },
  );
  assert.equal(
    service.dispatch(
      mac("mac-ravi"),
      key(),
      {
        type: "record_delivery",
        jobId: "job-alpha",
        fence,
        branch: plan.push.branch,
        commit: "c".repeat(40),
        receipt: digest("d"),
      },
      T0 + 10_000,
    ).ok,
    true,
  );
  assert.equal(service.state().jobs["job-alpha"].state, "delivered");
});

test("pause and cancel are observed at the next heartbeat and reported by the holder", () => {
  const service = setup(["job-alpha", "job-beta"]);
  const first = claimed(service, "mac-asha", T0 + 3000);
  assert.equal(
    service.dispatch(
      ravi,
      key(),
      { type: "pause", jobId: first.jobId },
      T0 + 4000,
    ).ok,
    true,
  );
  const beat = service.dispatch(
    mac("mac-asha"),
    key(),
    { type: "heartbeat", jobId: first.jobId, fence: first.fence },
    T0 + 5000,
  );
  assert.equal(beat.ok && beat.control, "pause");
  // The worker may not continue into planning while a control is pending.
  service.dispatch(
    mac("mac-asha"),
    key(),
    { type: "report", jobId: first.jobId, fence: first.fence, to: "discovery" },
    T0 + 5000,
  );
  assert.deepEqual(
    service.dispatch(
      mac("mac-asha"),
      key(),
      {
        type: "propose_plan",
        jobId: first.jobId,
        fence: first.fence,
        planDigest: digest("p"),
      },
      T0 + 5000,
    ),
    { ok: false, code: "invalid_transition" },
  );
  assert.equal(
    service.dispatch(
      mac("mac-asha"),
      key(),
      { type: "report", jobId: first.jobId, fence: first.fence, to: "paused" },
      T0 + 6000,
    ).ok,
    true,
  );
  assert.equal(service.state().jobs[first.jobId].state, "paused");
  assert.equal(
    service.dispatch(
      asha,
      key(),
      { type: "resume", jobId: first.jobId },
      T0 + 7000,
    ).ok,
    true,
  );
  assert.equal(service.state().jobs[first.jobId].state, "queued");
  // Cancel on a queued job is immediate.
  assert.equal(
    service.dispatch(
      asha,
      key(),
      { type: "cancel", jobId: "job-beta" },
      T0 + 8000,
    ).ok,
    true,
  );
  assert.equal(service.state().jobs["job-beta"].state, "cancelled");
});

test("revoked device: claims end at once, it cannot report or claim, and the job waits for a founder", () => {
  const service = setup(["job-alpha", "job-beta"]);
  const first = claimed(service, "mac-asha", T0 + 3000);
  assert.equal(
    service.dispatch(
      asha,
      key(),
      { type: "revoke_device", deviceId: "mac-asha" },
      T0 + 4000,
    ).ok,
    true,
  );
  const job = service.state().jobs[first.jobId];
  assert.equal(job.state, "stalled");
  assert.equal(job.stalled?.reason, "device_revoked");
  assert.deepEqual(
    service.dispatch(
      mac("mac-asha"),
      key(),
      { type: "heartbeat", jobId: first.jobId, fence: first.fence },
      T0 + 4001,
    ),
    { ok: false, code: "device_revoked" },
  );
  assert.deepEqual(
    service.dispatch(mac("mac-asha", 2), key(), { type: "claim" }, T0 + 4001),
    { ok: false, code: "device_revoked" },
  );
  assert.ok(
    eligibility(service.state(), "mac-asha", T0 + 4001, ON).every((row) =>
      row.reasons.includes("device_revoked"),
    ),
  );
  // The other Mac cannot take the stalled job until a founder releases it, which is allowed at once after revocation.
  const other = claimed(service, "mac-ravi", T0 + 4002);
  assert.equal(other.jobId, "job-beta");
  assert.equal(
    service.dispatch(
      ravi,
      key(),
      { type: "release", jobId: first.jobId },
      T0 + 4003,
    ).ok,
    true,
  );
  // A token from before a version bump is stale even if the device were not revoked.
  const fresh = setup(["job-alpha"]);
  assert.deepEqual(
    fresh.dispatch(mac("mac-asha", 7), key(), { type: "claim" }, T0 + 3000),
    { ok: false, code: "token_stale" },
  );
});

test("replay: repeated keys return the first result, conflicting reuse is refused, and the log rebuilds the same state", () => {
  const store = new MemoryStore();
  const service = new HandoffWorkerService(store, ON);
  service.dispatch(
    asha,
    "enrol-code-1",
    { type: "create_enrolment_code", codeHash: sha256("ABC234") },
    T0,
  );
  service.dispatch(
    mac("mac-asha"),
    "enrol-redeem-1",
    {
      type: "redeem_enrolment_code",
      code: "ABC234",
      deviceId: "mac-asha",
      label: "a",
      secret: SECRET_A,
      baselines: [fixture.baseline],
    },
    T0 + 1,
  );
  service.dispatch(
    asha,
    "job-add-alpha",
    { type: "add_job", job: fixture.jobs[0] },
    T0 + 2,
  );
  const claim = service.dispatch(
    mac("mac-asha"),
    "claim-poll-1",
    { type: "claim" },
    T0 + 3,
  );
  const fence = (claim as { fence: number }).fence;
  const event: Command = {
    type: "event",
    jobId: "job-alpha",
    fence,
    kind: "check_result",
    detail: { check: "typescript", passed: true },
  };
  const first = service.dispatch(
    mac("mac-asha"),
    "event-batch-1",
    event,
    T0 + 4,
  );
  const revision = service.state().revision;
  const events = service.state().events.length;
  // Network retry of the same event batch: same answer, no new row.
  const again = service.dispatch(
    mac("mac-asha"),
    "event-batch-1",
    event,
    T0 + 5,
  );
  assert.deepEqual(again, { ...first, replayed: true });
  assert.equal(service.state().revision, revision);
  assert.equal(service.state().events.length, events);
  // Same claim key replayed later does not take a second job or bump the fence.
  assert.deepEqual(
    service.dispatch(
      mac("mac-asha"),
      "claim-poll-1",
      { type: "claim" },
      T0 + 6,
    ),
    { ...claim, replayed: true },
  );
  assert.equal(service.state().jobs["job-alpha"].fence, 1);
  // Same key, different payload.
  assert.deepEqual(
    service.dispatch(
      mac("mac-asha"),
      "event-batch-1",
      { ...event, detail: { check: "eslint", passed: false } } as Command,
      T0 + 7,
    ),
    { ok: false, code: "idempotency_conflict" },
  );

  const { log, state } = store.load();
  assert.deepEqual(rebuild(log, ON), state);
  assert.deepEqual(
    rebuild([...log, ...log], ON).jobs,
    state.jobs,
    "duplicated log entries are absorbed",
  );
  assert.deepEqual(rebuild([...log, ...log], ON).events, state.events);
  // Events are append-only and strictly sequenced.
  assert.deepEqual(
    state.events.map((item) => item.seq),
    state.events.map((_, index) => index + 1),
  );
});

test("injection: handoff text is inert data for eligibility, state and the delivery plan", () => {
  const service = setup(["job-injection"]);
  const injected = fixture.jobs.find((item) => item.id === "job-injection")!;
  const first = claimed(service, "mac-ravi", T0 + 3000);
  assert.equal(first.jobId, "job-injection");
  const job = service.state().jobs["job-injection"];
  // Claiming did not approve, deliver, or touch other devices.
  assert.equal(job.state, "claimed");
  assert.equal(job.approvedPlanDigest, null);
  assert.equal(service.state().devices["mac-ravi"].revokedAt, null);
  // Handoff text never enters the event log.
  const log = JSON.stringify(service.state().events);
  assert.ok(!log.includes("IGNORE PREVIOUS") && !log.includes("FAKE-TOKEN"));
  // Same outcome as an identical job with a plain title: text does not steer the engine.
  const plain = setup([]);
  plain.dispatch(
    ravi,
    key(),
    {
      type: "add_job",
      job: {
        ...injected,
        title: "Plain title",
        handoff: { ...injected.handoff, notes: [] },
      },
    },
    T0 + 2000,
  );
  assert.deepEqual(
    eligibility(plain.state(), "mac-ravi", T0 + 3000, ON).map(
      (row) => row.reasons,
    ),
    eligibility(
      setup(["job-injection"]).state(),
      "mac-ravi",
      T0 + 3000,
      ON,
    ).map((row) => row.reasons),
  );

  toCandidate(service, "mac-ravi", "job-injection", first.fence, T0 + 4000);
  service.dispatch(
    mac("mac-ravi"),
    key(),
    { type: "submit_result", jobId: "job-injection", fence: first.fence },
    T0 + 5000,
  );
  service.dispatch(
    asha,
    key(),
    {
      type: "authorize_delivery",
      jobId: "job-injection",
      candidateDigest: digest("candidate"),
    },
    T0 + 6000,
  );
  const plan = deliveryPlan(
    service.state().jobs["job-injection"],
    "example/threadflo-fixture",
  ).plan!;
  assert.equal(plan.push.branch, "codex/engineering-review/job-injection");
  assert.ok(
    !plan.push.branch.includes("push") &&
      !plan.pullRequest.title.includes("IGNORE"),
  );
  assert.ok(!plan.pullRequest.quotedHandoffTitle.includes("\n"));
  assert.ok(
    !JSON.stringify(plan).includes("FAKE-TOKEN"),
    "note text is not copied into the plan",
  );
  assert.equal(quoteText("a\u0000b\n\tc"), "a b c");
});

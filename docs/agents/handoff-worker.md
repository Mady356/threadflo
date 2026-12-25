# Handoff Worker (HQ agent, first version)

**Status:** implementation of the phase 1 engine only. It is off by default, not activated, not deployed and not connected to the hosted HQ. It has run only against synthetic fixtures.

## Purpose

Today a handoff created in hosted HQ is never picked up. The only worker is `scripts/engineering-control-plane/phase4/worker.mjs`, and it claims goals from a private SQLite `WorkspaceStore` on one Mac. [`docs/architecture/hq-shared-worker.md`](../architecture/hq-shared-worker.md), decided by the founders on 18 December 2026, moves goal authority to the hosted ledger. Any enrolled Mac can then run a goal, but only one Mac at a time.

This agent is the storage-agnostic engine for phase 1 of that design. It covers:

- device enrolment and revocation
- eligibility: which handoffs a Mac may claim
- leased claims with fencing tokens, expiry and takeover
- an append-only event log with idempotent replay
- the goal state machine

The engine is a pure state machine. It does not run Codex, Docker or any of the handoff's work.

## Where it lives and why

- `lib/living-map/agents/handoff-worker/`. HQ code already lives in `lib/living-map/` (`hosted-ledger.ts`, `shared-knowledge.ts`, `engineering-transition.ts`). The engine has to serve both the hosted app (worker API) and the Mac, and is typed TypeScript, so it doesn't belong among the Mac-only `.mjs` runtime in `scripts/engineering-control-plane/`.
  - `types.ts` holds the states, jobs, devices, commands, results and timings (lease 90 s, heartbeat 20 s, reclaim window 10 min, enrolment code 10 min).
  - `engine.ts` holds `apply(state, actor, key, command, now, policy)`, `eligibility()`, `expireLeases()` and `workerPolicyFromEnv()`.
  - `store.ts` holds the `HandoffWorkerStore` interface (load, plus compare-and-set commit on `revision`), `MemoryStore`, `HandoffWorkerService` (optimistic retry) and `rebuild(log)`.
  - `delivery-plan.ts` builds the typed `DeliveryPlan` for phase 2. It is a dry run with no network access.
- SQL proposal: [`handoff-worker-schema.sql.md`](handoff-worker-schema.sql.md). It is deliberately not placed in `supabase/`.
- Tests: `scripts/agents/handoff-worker.test.ts`. Fixtures: `fixtures/agents/handoff-worker/handoffs.json`.

## Inputs

- **Job (one per handoff):** `id`, `source` (`local_fixture` | `hosted`), `title`, `sessionStatus` (`active` | `paused` | `archived` | `null` when unknown), `requiredChecks`, and `handoff`. `handoff` is the subset of the paused handoff record stored today in `workspace_knowledge_handoffs.context`: `{ session, version, pinned: { repository, components, verification }, notes[] }`. That record is written by `WorkspaceStore.dispatch` in `scripts/engineering-control-plane/phase4/state.mjs` and read by `lib/living-map/engineering-transition.ts`. `pinned.repository` is the baseline commit.
- **Actors:** `founder`, `device` (`id` and `tokenVersion`) and `system` (the lease sweep).
- **Commands:** each carries the caller's idempotency key and an explicit `now`.

## State machine

```text
queued ─claim→ claimed ─report→ discovery ─propose_plan→ awaiting_plan_approval
  ─approve_plan (founder, exact digest)→ running ─record_candidate→ candidate_ready
  ─submit_result→ awaiting_delivery ─authorize_delivery (founder, exact candidate digest)
  ─record_delivery (current fence)→ delivered
request_changes: awaiting_plan_approval → discovery
pause/cancel: queued → paused/cancelled at once. Leased → control flag; holder sees it on heartbeat and reports paused/cancelled.
resume: paused → queued        failed: any leased state, reported by the holder
lease lapse or device revoked: no candidate → stalled; candidate recorded → awaiting_delivery; pending control wins
stalled: same Mac may reclaim within 10 min (new fence); after that, or after revocation, only founder release → queued
```

The design has no automatic hand-over to another Mac, because a lapsed lease doesn't prove the old containers stopped.

## Eligibility (`eligibility(state, deviceId, now, policy)`)

A job is claimable only when every check passes. When one fails, its reason code is listed:

| Check                                                                         | Reason code if it fails                                                                |
| ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| The device is enrolled and not revoked                                        | `device_revoked`                                                                       |
| The job is not hosted (hosted pickup is a literal `false` in the policy type) | `hosted_pickup_disabled`                                                               |
| The job is `queued`, or `stalled` by this Mac within the reclaim window       | `state_not_claimable`, `reclaim_reserved_for_stalled_device`, `reclaim_window_elapsed` |
| The pinned baseline is known and in the device's fetchable baselines          | `baseline_unknown`, `baseline_not_fetchable`                                           |
| The session is known to be `active`                                           | `session_status_unknown`, `session_not_active`                                         |
| The device is under its claim limit (default 1)                               | `device_at_capacity`                                                                   |

## Outputs

- **`CommandResult`:** `{ ok: true, jobId?, fence?, state?, control? }` or `{ ok: false, code }`. Reject codes include `worker_disabled`, `stale_fence`, `lease_expired`, `device_revoked`, `token_stale`, `founder_required`, `plan_digest_mismatch`, `candidate_digest_mismatch` and `idempotency_conflict`.
- **`WorkerState.events`:** append-only and strictly sequenced. Each event holds ids, fences and digests only, never handoff text.
- **`DeliveryPlan`:** `dryRun: true`, `network: "none"`, `executable: false` and `authorizedActions: []`. It names the branch `codex/engineering-review/<job>`, the base commit, the expected candidate digest, the verifier receipt and the draft-PR fields. The handoff title appears only as a quoted single-line field. It also states the GitHub App credential the design needs (`contents:write` and `pull_requests:write`, this repository only) with `provisioned: false`.

## What it never does

- Runs the handoff's work, calls a model, Codex, Docker, git or the network.
- Picks up hosted handoffs.
- Approves a plan or authorizes delivery. Only a `founder` actor can do either, and always against the exact digest.
- Writes to `supabase/hq/` or `supabase/migrations/`, or applies any SQL.
- Interprets handoff text. Titles and notes are opaque data.

## Activation (off)

`DEFAULT_POLICY` is `{ enabled: false, hostedPickup: false }`. `workerPolicyFromEnv` enables the engine only when `THREADFLO_HQ_HANDOFF_WORKER` is exactly `"1"`. Hosted pickup can't be turned on without a code change. There is no route, worker process or CLI.

Wiring phase 1 for real would need:

1. Founder review of this engine and of the SQL proposal.
2. A manual HQ backup, then applying `supabase/hq/003_worker.sql` under separate approval.
3. The worker API routes behind device tokens (Bridge pattern).
4. A Mac launcher change.
5. An explicit decision to allow `hostedPickup`.

## Limitations and what was not verified

- The design was **not checked against the Brain**: Google Drive is unreachable from this environment. It follows `docs/architecture/hq-shared-worker.md` and its 18 Dec 2026 decisions as written in the repo.
- Device access tokens (15-minute HMAC bound to `token_version`) aren't modelled. The engine checks `tokenVersion` equality and revocation only, and stores sha256 hashes of enrolment codes and device secrets, never the raw values.
- The 25 s long-poll, the "fail closed when HQ is unreachable" behaviour and the local container recovery (`alive(pid)`) belong to the Mac runtime and aren't here.
- `MemoryStore` provides compare-and-set over the whole state. The proposed Postgres version uses `FOR UPDATE SKIP LOCKED` per job instead. The SQL is untested.
- `record_delivery` accepts any non-revoked device that quotes the current fence. Phase 1 mirrors a local review-branch receipt. Phase 2 may restrict it further.

## Reproduce

```sh
npm run test:agents:handoff-worker
# or
node --import tsx --test scripts/agents/handoff-worker.test.ts
```

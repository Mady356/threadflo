# Shared HQ engineering worker

Status: design for founder review. No code in this change.

## Problem

#133 gives both founders one hosted HQ ledger for notes, sessions, decisions, approvals and paused engineering handoffs. Execution still lives only on one Mac. `scripts/engineering-control-plane/phase4/worker.mjs` reads and writes a private SQLite `WorkspaceStore`. It claims goals there, records progress there, takes plan approval and delivery authorization from the local UI, and delivers to a local review branch. A handoff created by one founder in the hosted HQ is never picked up, and the other founder never sees progress.

## Goal

The hosted ledger is the only authority for engineering work. Either founder can approve a plan, pause or cancel a goal, and authorize delivery from any device. Any enrolled Mac can run a goal, and only one Mac runs it at a time. Execution stays on a Mac because it needs the Codex CLI, Docker and a repository checkout. Nothing about execution moves to Vercel.

## Shape

```text
Hosted HQ (Vercel + Supabase, #133)
  shared ledger snapshot     sessions, decisions, handoffs, goal state, approvals
  worker_events table        append-only progress, one row per event
  worker API                 /api/internal/hq-worker/* (device token, long-poll)
        ▲  HTTPS: claim · heartbeat · report · fetch control · post result
        │
Mac worker (either founder's Mac)
  local execution scratch    fences, attempts, PIDs, containers, checkouts (never authoritative)
  Codex CLI + Docker         unchanged runtime from phase 2–4
```

This follows the Bridge pattern already in the repo (`lib/bridge/security.ts`, `bridge_claim_print_jobs`): a thin local agent that pairs once, authenticates every call with a short-lived device token, long-polls for work, and must quote its claim fence on every report so stale reports cannot overwrite newer state.

## What lives where

| State | Authority | Notes |
| --- | --- | --- |
| Handoff, pinned context, governed paths, required checks | Hosted ledger | Already stored by #133. |
| Goal lifecycle: queued, claimed, discovery, awaiting plan approval, running, candidate ready, awaiting delivery, delivered, paused, failed, cancelled | Hosted ledger | One transition per state change, under the existing ledger lock. |
| Founder controls: approve exact plan digest, pause, resume, cancel, request changes, authorize delivery | Hosted ledger | Either founder. Approval stays bound to the exact plan and artifact digests (`contracts.mjs`). |
| Claim: worker ID, fence, lease expiry | Hosted ledger | Fence increments on every claim. |
| Progress events (task start, check results, model usage) | `threadflo_hq.worker_events` | Append-only rows outside the snapshot, so frequent events never rewrite the 8 MiB ledger. |
| Patch artifacts and verifier receipts | Hosted: digest and receipt. Bytes: the delivery branch on GitHub. | The Mac keeps a local copy only until delivery. |
| Attempt PIDs, Docker containers, worktrees, Codex session handles | Mac only | Scratch. Losing it means a retry, never a lost decision. |

## Worker protocol

All routes require a worker access token (see Security) and reject a fence or attempt that is not current.

1. `POST /claim` long-polls up to 25 s. Returns at most one queued goal whose pinned baseline the worker can fetch, with a new fence and a 90 s lease. Uses `FOR UPDATE SKIP LOCKED` on the job row.
2. `POST /heartbeat` every 20 s renews the lease and returns any pending founder control (pause, cancel, approval). The worker checks control at the same checkpoints `poll()` uses today. The interval changes from 160 ms to the heartbeat, plus an immediate check before every model turn and every write to the workspace.
3. `POST /report` records a state transition or an event batch. Transitions go into the ledger. Events go into `worker_events`.
4. `POST /result` records the candidate digest, verifier receipt and review verdict, and moves the goal to awaiting delivery.
5. Delivery runs only after a founder authorizes it in the hosted HQ. The worker pushes the exact verified patch to a `codex/engineering-review/<goal>` branch and opens a draft PR, then reports the PR and commit. Both founders review it on GitHub. This replaces `deliverLocal`.

**Failing closed.** If the hosted HQ cannot be reached, the worker finishes the current tool call, starts no new model turn, and pauses at the next checkpoint. It never continues work it cannot report.

## Leases and recovery

- **Lease lapses with no candidate produced:** the goal becomes `stalled`, not queued. The same worker can reclaim it within 10 minutes with a new fence. After that, a founder chooses **Release to any Mac** or **Cancel**. Automatic hand-over is off because a lapsed lease does not prove the old containers have stopped. Today's recovery checks this locally (`alive(pid)`, container removal), which another Mac cannot do.
- **Lease lapses after a candidate was recorded:** the goal stays at awaiting delivery. The candidate is already in the hosted ledger, and delivery can run on any Mac because it re-verifies the exact bytes.
- **Restart:** a worker that restarts reclaims its own stalled goals first, using the existing local recovery before reporting.

## Security

- **Enrolment:** a founder creates a one-time 6-character code in the hosted HQ and enters it in the Mac launcher. The code is hashed and expires after 10 minutes. The Mac receives a 256-bit device secret stored in the macOS keychain, and the server keeps only its hash. Access tokens last 15 minutes and are bound to a token version, so revoking a worker in HQ takes effect at once. This reuses Bridge's approach.
- **Worker scope:** a worker token can claim jobs, read the pinned packet of the job it holds, and report on that job. It cannot read other sessions, approve anything, change scope or enrol devices. Every approval and delivery authorization still requires a founder session (MFA, per #133).
- **Database access:** workers never get Postgres credentials. Only the hosted app writes the ledger.
- **Credentials:** Codex credentials stay on each Mac. GitHub delivery uses a GitHub App installation token minted per delivery, limited to `contents:write` and `pull_requests:write` on this repository. It replaces the personal-token path in `github-delivery.mjs`.

## Cost and limits

- Long-polling at 25 s is about 3,500 requests per worker per day. A 5 s poll would be about 17,000, so long-polling is required to stay inside Vercel's included invocations.
- Supabase Free pauses a project after a week of inactivity. A connected worker keeps it active, but an always-available HQ needs a paid project or accepting occasional pauses.
- Each Mac uses its own signed-in Codex allowance. The existing included-allowance guard (`included-allowance.mjs`) runs on whichever Mac claims the goal, so a co-founder's Mac spends the co-founder's Codex allowance.

## Phases

1. **Shared job queue (one Mac).** Migration `supabase/hq/003_worker.sql` adds `worker_devices`, `worker_events` and a job row per handoff. Adds the worker API, enrolment, and plan approval, pause and cancel in the hosted HQ. Delivery stays on the local review branch, and its receipt is mirrored to the hosted ledger. Acceptance: a handoff created by founder B on a phone runs on founder A's Mac, B approves the plan, and both see the same progress.
2. **GitHub delivery and a second Mac.** Adds GitHub App delivery to a draft PR, stalled-goal release, and enrolling the second Mac. Acceptance: two Macs online, one goal claimed once, a forced lease lapse goes to stalled, and release moves it to the other Mac.
3. **Retire the local authority.** `WorkspaceStore` becomes per-Mac scratch only. Historical local goals (TF-13 and the others) are imported once as read-only history with their receipts. The local `founder:workspace` launcher opens the hosted HQ instead of a private ledger.

## Decisions (founders, 18 December 2026)

1. **Who runs work:** either founder's Mac. Both enroll, and each goal uses the Codex allowance of the Mac that claims it.
2. **Delivery credential:** a Threadflo GitHub App with `contents:write` and `pull_requests:write` on this repository only.
3. **Stalled goals:** founder release, as designed above. Not reopened.
4. **Hosting tier:** Supabase Free. Pauses after inactivity are accepted; a founder resumes the project before use. Free has no scheduled backups, so a manual backup is taken before every HQ migration.

## Not changing

- **Brain sync:** stays local-only, as in #133.
- **Execution policy:** the model, sandbox, policies, checks and review rules from phases 2–4 are unchanged. Only where the state lives and who can approve changes.

## Built so far: the phase 1 queue

Storage, device tokens, leases and the worker API exist. No Mac companion, no HQ screens and no delivery yet. Nothing in this code starts an agent or runs a command.

- **Storage:** `supabase/hq/003_worker.sql` adds `worker_enrolments`, `worker_devices`, `worker_jobs` and `worker_events`. Not applied anywhere.
- **Worker API:** `POST /api/internal/hq-worker/{enrol,token,claim,heartbeat,report,result}`. Logic is in `lib/living-map/hq-worker.ts`.
- **Founder API:** `/api/internal/hq-worker/founder`. `GET` lists Macs, jobs and one job's events. `POST` takes `enrol_code`, `revoke_device`, `queue`, `approve_plan`, `pause`, `resume` and `cancel`.
- **Setting:** `THREADFLO_HQ_WORKER_TOKEN_SECRET` (32 or more characters) signs device tokens and enrolment codes.
- **Tests:** `scripts/hq-worker-tests.ts`, against a throwaway local Postgres 16 (`THREADFLO_HQ_TEST_SOCKET`).

Choices made where the design left room:

1. Goal state for queued work lives on the job row, not in the ledger snapshot. The snapshot is read once, when a founder queues a handoff, and its pinned packet is copied to the job. Worker calls never lock or rewrite the 8 MiB ledger.
2. A handoff is queued only when a founder asks. Creating a handoff does not queue it.
3. The fence is the only claim token the server checks. Attempt numbers stay on the Mac.
4. The server computes the plan digest (`contractDigest`) from the plan the worker reports. A founder approves that digest. A changed plan clears the approval.
5. Pause and cancel are requests while a Mac holds the job. The Mac acknowledges them. A job no Mac holds changes at once.
6. A stalled job can be cancelled, or reclaimed by the same Mac within 10 minutes. Release to another Mac is phase 2, so until then a job stalled for longer can only be cancelled.
7. Delivery authorization and the mirrored delivery receipt are not built. A job stops at awaiting delivery.
8. A founder sees and controls only handoffs from sessions they created or joined, as elsewhere in HQ.

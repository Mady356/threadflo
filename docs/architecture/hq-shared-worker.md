# Shared HQ engineering worker

Status: design for founder review. No code in this change.

Jobs that Claude builds in the cloud use this queue without a Mac: [hq-cloud.md](hq-cloud.md).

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

## Decisions (founders, 19 December 2026)

5. **Two approvals before anything runs.** A founder approves the exact plan in HQ, by digest, and a person confirms the same plan on the Mac that will run it. Neither replaces the other. (Changed on 22 December 2026: a Mac can be set to skip the click for small jobs. See "Big and small jobs". Changed on 26 December 2026: HQ may approve small jobs it started itself, while a founder allows that. See [hq-improve.md](hq-improve.md).)
6. **The Mac client is the existing menu-bar app.** It plans locally, then waits for approval. The wait can last hours and the Mac can be asleep.

## Built so far: the phase 1 queue

Storage, device tokens, leases, the approval wait and the worker API exist. The Mac client exists in `hq-mac/` (see "The Mac client" below); its Swift part has not been compiled. The HQ Work screens exist (see "HQ screens" below). No delivery yet. Nothing in the server code starts an agent or runs a command.

- **Storage:** `supabase/hq/003_worker.sql` adds `worker_enrolments`, `worker_devices`, `worker_jobs` and `worker_events`. Not applied anywhere. `supabase/hq/004_notifications.sql` adds `push_subscriptions` and `worker_notices` for browser notifications; the queue works without it.
- **Worker API:** `POST /api/internal/hq-worker/{enrol,token,claim,heartbeat,report,result,picture}`. Logic is in `lib/living-map/hq-worker.ts`.
- **Founder API:** `/api/internal/hq-worker/founder`. `GET` lists Macs and jobs, and with `?goal=` adds that job's plan and events. `POST` takes `enrol_code`, `revoke_device`, `queue`, `approve_plan`, `pause`, `resume`, `cancel`, `release_to_any_mac` and `release_stalled`. For judge jobs (below) `GET` also returns `verdicts`, with `?component=` adding that item's full verdict, and `POST` takes `queue_assessment` and `use_verdict`. For steward jobs (below) `POST` takes `queue_check`.
- **Setting:** `THREADFLO_HQ_WORKER_TOKEN_SECRET` (32 or more characters) signs device tokens and enrolment codes.
- **Tests:** `npm run test:hq-worker` (`scripts/hq-worker-tests.ts`) and `npm run test:hosted-hq` (`scripts/hosted-hq-tests.ts`, `scripts/hosted-hq-chatgpt-tests.ts`). Neither is part of `test:fast`. Both need a throwaway local Postgres 16 that listens only on a unix socket, on port 56771, in a directory named `/tmp/threadflo-hq-pg.<letters or digits>`. Set `THREADFLO_HQ_TEST_SOCKET` to that directory and `PGUSER` to the cluster's superuser. Use a fresh cluster for each command: each one installs the schema itself. They refuse any other address.

### HQ screens

Figma page 13, frames 51 (Work), 54 (Review the plan), 55 (Waiting for the Mac) and 56 (Macs). Founder-only, like the rest of Work. They read only the founder API: one `GET` when the page opens and one each time the workspace snapshot refreshes (every 60 seconds), and no other polling.

- **Work** (`?area=work`): "HQ jobs" at the top, newest first, then the existing work queue and architecture review. A **Macs** button opens the Macs page. Today's "Needs attention" lists jobs whose plan waits for a founder and approved plans that wait for a person at a Mac, with everything else that waits on a founder ([hq-today.md](hq-today.md)). Their count is beside Today and in the tab title ("Notifications" below).
- **Job** (`?area=work&job=<goal>`): the steps Prompt · Plan · Approved in HQ · Confirmed on Mac · Run · Report, the plan's tasks, files and checks, its limits, the full plan fingerprint, approvals, the result's receipt and the job's history. **Approve plan** sends the fingerprint shown on the page and appears only beside it. Cancel and both releases ask first.
- **Macs** (`?area=work&macs=1`): enrol with a one-time code shown only on screen with its countdown, and revoke a Mac after a confirmation.
- When the founder API answers 404 (not the hosted HQ) or 503 (no signing secret, no worker tables, or the database is unreachable), the screens say "The Mac queue isn't set up on this HQ yet." The rest of Work is unaffected.
- The API returns no prompt text for a job. Each job in the founder `GET` carries a `title` the server derives from the stored packet (`workerJobTitle` in `lib/living-map/hq-worker.ts`): the first non-empty line of `spec.objective`, skipping an `HQ V5: objective` header and dropping a `Goal:` prefix, at most 120 characters. The packet itself is never returned. The screens use `title` first, then the engineering goal when this HQ can read it, then the plan's `Goal:` line, else "Job" and the start of its id. No schema change: migration 003 is unchanged.
- A plan the Mac made from a prose goal (`origin: "planned"`) shows "Planned on <Mac> by <agent> from the prose goal", the prose goal and the exact V5 objective the Mac will run, before the tasks.
- Each task shows its difficulty and who works on it: "Built by Claude Code · reviewed by Codex", or for the local model "Local model (<model>) · reviewed by <agent>". The limits card adds the local-model limits, and the plan says which subscriptions it was planned around. `subscriptions_exhausted` and `provider_exhausted` have plain words, a `provider_exhausted` event reads "Out of tokens · <agent> · until <time>", and Today and Work show a small note when a job failed for exhausted subscriptions in the last day.
- A task a cloud model builds reads "Open model on <service> (<model>) · reviewed by <agent>". When a plan has one, the job page says "Simple tasks are sent to <service> (<model>). Free tiers may log prompts." above the plan (an approved plan is folded away) and again under its tasks. The limits card adds the cloud-model limits. A plan made while the cloud free tier was at its limit says so, and a `provider_exhausted` event for it reads "Free-tier limit reached · Cloud model · until <time>".
- **Usage.** A job page has a "Usage" section: one row per task and role (planned by, built by, reviewed by) with the agent, the model when the Mac named it, whether it ran on a subscription, on the Mac or on a cloud free tier, the starts, the time its processes ran and the tokens its CLI reported. "Tokens not reported" means the CLI said nothing; no number is filled in. A dollar figure is the CLI's own estimate and is labelled "estimate". It is read from the receipt, or from the Mac's last `usage` event when the job stopped early. The Work list shows each finished job's total time and tokens, and a "This week" card in the Work rail adds up the finished jobs of the last seven days: jobs, agent hours and tokens by agent. All of it is computed in the page from the jobs the founder `GET` already returns: no new API and no migration.
- Labels, the plan reader, the usage reader and the totals are pure helpers in `lib/living-map/hq-work.ts`, tested by `scripts/hq-work-tests.ts` (part of `test:atlas`).

### The approval wait

1. A Mac claims a queued job and plans. It reports `awaiting_plan_approval` with the plan. The server computes the plan digest and **parks** the job: no holder, no lease. A parked job cannot stall, however long the wait. The Mac's fence stops being a claim. Until the job is claimed again it is good for two things only: `heartbeat` (which returns the parked job's state and digests with `parked: true`) and replacing the plan.
2. A founder approves the digest in HQ while the job is parked. The Mac that proposed the plan may replace it while it is parked. A changed plan clears the founder's approval.
3. Once approved, the job is claimable again. `claim` returns it with a **new fence**, its state (`awaiting_plan_approval`), the stored `plan`, `planSha256` and `approvedPlanSha256`. Only the Mac that proposed the plan can claim it, because the plan was made against that Mac's checkout. A founder can open it to any enrolled Mac with `release_to_any_mac`.
4. The Mac shows the plan, recomputes the digest and compares it with both digests. When a person confirms, it reports the event `mac_approved` with `{ "planSha256": "<digest>" }`, then reports `running`. For a small job on a Mac set to skip the click it reports the same event by itself, with `"automatic": true`.
5. `running` is refused unless both hold: `approvedPlanSha256` equals `planSha256` (else `approval_required`), and a `mac_approved` event for that digest exists from the holding Mac under the current fence (else `mac_approval_required`). A new plan or a new fence makes earlier Mac approvals worthless. The event row records which Mac approved.
6. If the Mac's lease lapses between claiming the approved plan and reporting `running`, nothing has run, so the job parks again instead of stalling. The founder's approval stays. The Mac claims again, gets a new fence and confirms again.

### Big and small jobs

Founders' decision, 22 December 2026: one click on the Mac for a big job, none for a small one.

- **The switch.** "Run small jobs without asking" in the Mac app's menu. Off until a person at that Mac turns it on, kept in `hq-small-jobs.json` on that Mac, and read right before a job would start. HQ has no route to it. With it off everything is as before.
- **The Mac decides**, in `hq-mac/size.mjs`, from the plan it derived again itself and that equals the approved one. Nothing HQ, a chat or Slack says counts. What cannot be read is big.
- **Big** is any of: files about money, stock, sign-in or access, the database, server code, settings, scripts or what is installed and deployed; more than 2 tasks; more than 12 agent starts in the worst case; repository tests to run on the Mac; code sent to an outside model. The file list is the one that already keeps work from open models and from GitHub (`difficulty.mjs`), with a few words added, so a small job is never one whose result could not be delivered. It covers about half of the app's files: sales, purchase and order screens count as money.
- **Read-only jobs** (judge and steward) are small: they build nothing.
- **One click covers a whole big job**, every round of a loop included.
- **Nothing else changes** for a small job: a founder's approval of the exact digest, the fence, the `mac_approved` event the server insists on, the pause and cancel check right before, and Stop. The Mac shows a notification when one starts.
- **Said honestly.** The event carries `automatic: true`, and HQ shows "Small job, started without a click". HQ shows big or small on a plan as a hint (`lib/living-map/hq-job-size.ts`, held equal to the Mac's rule by a test) and says that the Mac decides.
- Deploy HQ before reinstalling the Mac app: an older HQ refuses the new event and the job stops with `hq_refused`.

### Job states

| From | To | Who | Needs |
| --- | --- | --- | --- |
| (none) | `queued` | Founder `queue` | A current handoff the founder can read. |
| `queued` | `claimed` | Mac `claim` | Same repository. New fence, 90 s lease. |
| `claimed` | `discovery` | Holding Mac | Fence. |
| `claimed`, `discovery`, `awaiting_plan_approval` | `awaiting_plan_approval`, parked | Holding Mac, or the proposer of the parked plan | A plan. Lease and holder are dropped. Approval is cleared unless the digest is unchanged. |
| parked | parked, approved | Founder `approve_plan` | The current `planSha256`. |
| parked | parked, open to any Mac | Founder `release_to_any_mac` | Parked. |
| parked, approved | `awaiting_plan_approval`, held | Mac `claim` | The proposing Mac, or any Mac once released. New fence. |
| `awaiting_plan_approval` held, or `claimed` | `running` | Holding Mac | Founder approval of the current digest and `mac_approved` for it under this fence. |
| `awaiting_plan_approval` held | parked | Lease lapse | A pending pause or cancel takes effect instead. |
| `running` | `candidate_ready` | Holding Mac | Fence. |
| `running`, `candidate_ready` | `awaiting_delivery` | Holding Mac `result` | Both digests equal, no pending control. |
| `awaiting_delivery`, pull request due | `candidate_ready` with a candidate, held | Mac `claim` with `deliver: true` | The Mac that built it. New fence, 90 s lease. |
| `awaiting_delivery`, a step of the open pull request due | `candidate_ready` with a candidate, held | Mac `claim` with `ship: true` | The Mac that built it. New fence, 90 s lease. See "Merge". |
| `candidate_ready` with a candidate | `awaiting_delivery` | Holding Mac `result` with `delivery` or `ship`, or lease lapse | Pause, cancel and failure are refused here: the result is already recorded. |
| Any other held state | `paused`, `cancelled` | Holding Mac | Only to acknowledge a founder's `pause` or `cancel`. |
| Any held state | `failed` | Holding Mac | A reason code. |
| Any held state except held `awaiting_plan_approval` | `stalled` | Lease lapse | |
| `queued`, parked | `paused` | Founder `pause` | At once: no Mac holds it. |
| `paused`, no plan | `queued` | Founder `resume` | Any Mac may claim it. |
| `paused`, with a plan | parked | Founder `resume` | Plan and founder approval are kept, and so is the proposer-only rule: the Mac that proposed the plan claims it again (or any Mac, if it was released), gets a new fence and needs a new `mac_approved`. Without a founder approval it waits for one. |
| `queued`, `paused`, `stalled`, `awaiting_delivery`, parked | `cancelled` | Founder `cancel` | At once. |
| `stalled` | `claimed` | The same Mac `claim` | Within 10 minutes. New fence. |
| `stalled` | `queued` | Founder `release_stalled` | Clears the holder, the plan and the founder's approval. The packet and the fence are unchanged, and the next claim gets a new fence. |

"Held" means a Mac has the lease. "Parked" means `awaiting_plan_approval` with no holder. `failed` and `cancelled` are final. `awaiting_delivery` is a finished job; see "Delivery" and "Merge" for its pull request.

Errors a Mac should expect: `stale_claim` (the fence is not a current claim; claim again), `approval_required`, `mac_approval_required`, `stale_plan` (a `mac_approved` or `approve_plan` for a digest that is not the current plan), `control_pending` (acknowledge the pause or cancel first), `invalid_transition`, `invalid_command`.

### The plan digest

`planSha256` is `contractDigest(spec, plan)` from `scripts/engineering-control-plane/phase4/contracts.mjs`. `spec` is `packet.spec` exactly as `claim` returns it. `plan` is the plan exactly as the Mac sent it. In plain Node, with both values as parsed by `JSON.parse`:

```js
const { createHash } = require("node:crypto");
const planSha256 = createHash("sha256").update(JSON.stringify({ spec, plan }), "utf8").digest("hex");
```

To reimplement it elsewhere, produce these exact bytes and take the lowercase hex SHA-256:

1. One object with two members, `spec` then `plan`, written as JSON with no whitespace anywhere.
2. **Keys are not sorted.** Object members keep the order in which they appear in the JSON text. One exception follows JavaScript: keys that are canonical array indexes (`"0"` to `"4294967294"`, no sign, no leading zero) come first, in ascending numeric order. A repeated key keeps its first position and its last value. Do not use such keys in a plan.
3. Arrays keep their order. `true`, `false` and `null` are written as such.
4. Strings are written in double quotes. Escape `"` as `\"`, `\` as `\\`, and U+0008, U+000C, U+000A, U+000D, U+0009 as `\b`, `\f`, `\n`, `\r`, `\t`. Write every other character below U+0020, and any unpaired surrogate, as `\u` plus four lowercase hex digits. Write everything else literally, including `/`, U+007F, U+2028, U+2029 and all non-ASCII text. No Unicode normalisation.
5. Numbers are written as the shortest decimal that reads back to the same IEEE 754 double, as JavaScript does: `1.0` is `1`, `-0` is `0`, `1e21` is `1e+21`, `0.000001` stays, `0.0000001` is `1e-7`. Plans should hold strings, not numbers.
6. Encode the text as UTF-8 and hash it.

Because key order matters, the Mac must hash the plan object it sent, or the `plan` that `claim` returns, without rebuilding or re-sorting it. The server stores the packet and the plan as `json` (not `jsonb`), which keeps the text as written. A plan value that JSON cannot carry (`undefined`, a function, `NaN`) is dropped or changed in transit, so build the plan from JSON-safe values only.

Test vectors are in `scripts/fixtures/hq-worker-digest-vectors.json`. Each case has `spec`, `plan`, the exact `canonical` text and its `sha256`. `scripts/hq-worker-tests.ts` checks `contractDigest` against every one.

### The Mac client

`hq-mac/` is the founders' menu-bar app (Threadflo HQ 9.0.0, imported unmodified in its own commit) changed to use this queue. `hq-mac/README-REPO.md` has the install and enrol steps. `npm run test:hq-mac` runs its offline tests. `npm run test:hq-worker` also runs the client against the real queue in Postgres, with the agent run and the Mac dialog replaced by stand-ins.

**What a packet holds.** A packet is `{ goal, spec, knowledge }`. `spec` is what `intake()` in `contracts.mjs` builds: `objective` (text, 850 characters at most), `priority`, `baseline` (a commit), `repository`, `ref`, `policy`, `budget`, and `knowledgeDigest` (and `originDigest` when linked). `knowledge.pinned.components` lists the Living Map components the session covers. A packet names no files and no checks.

**What the Mac can run.** The app runs only exact files with fixed checks (its V5 objective format: `HQ V5: objective`, a `Goal:` line, then `Component:`, `Files:`, `Checks:` and instructions for each task). Every packet must have `spec.baseline` equal to the commit installed on that Mac and `spec.repository` equal to this repository, and every component must be in `knowledge.pinned.components`.

- A founder's own V5 objective is used as it is, with no agent, exactly as before.
- **A prose objective** (what HQ creates today) goes through the **planning step**: the Mac starts one read-only planning agent, which proposes a V5 objective. See below.
- Text in any other `HQ V…` format is refused as `packet_unsupported`, without a planner.

Every objective goes through the app's own `compile()` rules (16 paths at most, no hidden or credential files, fixed check kinds, 2,400 characters for each component). Reason codes: `packet_invalid`, `packet_unsupported`, `baseline_mismatch`, `repository_mismatch`, `component_out_of_scope`, `objective_rejected`, `preflight_failed`, for prose `planning_failed`, `plan_rejected`, `plan_unavailable`, `planner_unavailable`, and for tokens `subscriptions_exhausted`, `provider_exhausted`.

**The planning step** (`hq-mac/worker.mjs`, `hq-mac/planning.mjs`, `planObjective` in `hq-mac/agents.mjs`):

1. Before any agent starts, the Mac checks the repository, the baseline, the prose (plain text, 2,000 characters at most) and that the pinned components are valid ids.
2. It starts **one** planning agent, the one chosen on that Mac (default Codex): Codex with `--sandbox read-only`; Claude Code with `--tools Read,Glob,Grep --permission-mode dontAsk`; Gemini with its read-only file tools. Never Cursor. It runs in a fresh clone of `spec.baseline` under `~/Threadflo-HQ-sessions/plan-<id>/` with the remote removed, and the clone is deleted afterwards.
3. The prompt is fixed text with the prose and the component names inside it as data (the prose as a JSON string). It reaches the agent on stdin, or for Gemini as a file in the clone, never as a flag. It asks for a V5 objective restricted to the pinned components and to the `compile()` and file rules.
4. Limits: 10 minutes, 2 MB of output, 6,000 characters of objective, one start. If the clone changed, the answer is refused. The answer may be wrapped in one code fence; otherwise it must be the objective text only. A pause, cancel or lost claim stops the planner. The Mac keeps the lease with heartbeats while it plans.
5. The proposed text is screened for private material (paths, keys, e-mail addresses) and must pass `compile()` and the component scope. If not, the same planner is asked **once more**, with the rule it broke, and `limits.planningStarts` says `2`. A second refusal, or private material in an answer, ends the job as `failed` with `plan_rejected`.
6. The plan sent to HQ says where it came from: `origin: "planned"`, `prose` (the founder's text), `planner` (the agent), `objective` (the exact V5 text the Mac will run) and `limits.planningStarts: "1"`. A founder approves that exact plan by digest. The Mac dialog shows the same prose, planner and objective.
7. Before reporting the plan, the Mac keeps the V5 text in its job journal (`worker-job.json`, `plans`), keyed by goal, baseline and plan digest. When the approved plan comes back, the Mac rebuilds the plan from that text, never by planning again, and still requires it to deep-equal the server's plan with matching digests. Without the journal entry (another Mac, a reinstall) the job is `failed` with `plan_unavailable`. Entries are dropped when the job ends (kept across a pause, which can return the plan to the same Mac), eight at most.

**Agents for HQ jobs.** On each Mac a person chooses, under **HQ job agents**, which agents build and review (Claude Code and Codex by default; Gemini can be added or replace one of them) and which one plans prose goals. Task *k* is built by the *k*-th agent in that list and reviewed by the next one, so a reviewer is never the builder. The plan names the builder and reviewer of every task, so the HQ approval and the Mac dialog both show them, and the runner uses exactly those. The choice can change only while HQ jobs are paused and no job is held or waiting; a plan made under another choice no longer matches (`plan_mismatch`). Every chosen agent must be verified on that Mac before it claims. Gemini's restrictions, settings and sign-in are in `hq-mac/README-REPO.md` ("Gemini on this Mac").

**The local model and difficulty.** Each task in a V5 objective may carry `Difficulty: simple|hard` after `Checks:`; missing or unknown is hard, and `compile()` forces hard for more than two files or a sensitive path (`hq-mac/difficulty.mjs`). The line is not part of the request an agent sees. Under HQ job agents a Mac can choose **Open model for simple tasks › Local (Ollama)** (off by default, refused until **Verify Local on Mac** passed for that model). Then simple tasks are built by `local`, Ollama on that Mac driven through the Codex CLI with Codex's sandbox (`hq-mac/local.mjs`), and reviewed by a subscription agent; hard tasks go to two subscription agents. `local` never reviews or plans. Such a plan adds `localModel` and, in `limits`, `localCorrections: "1"` and `localMinutes: "10"`; every task gains `difficulty`. Plans without local tasks keep their previous shape apart from `difficulty`.

**When an open model cannot finish.** Each task an open model builds carries `backup` in the plan: a subscription agent that is not the task's reviewer, and `limits.backupCorrections` (1). Both approvals cover it. `cycle.mjs` hands over at most once, from the original files, and `draft.json` names whoever wrote the accepted patch. A plan with no second subscription has no `backup` and stops as before. The Work page's **Open model** card counts, from the receipts of the jobs HQ still lists, the tasks the open model finished itself and the ones its backup took over.

**An open model in the cloud.** Under HQ job agents the choice is **Open model for simple tasks: Off / Local (Ollama) / Cloud (OpenRouter)** (`openModel` in `hq-team.json`: `off`, `local` or `openrouter`; an older file's `localSimple: true` is read as `local`). With a cloud service chosen, simple tasks are built by `cloud`: the Codex CLI with a provider defined on its command line (`-c model_provider`, `model_providers.<id>.{name,base_url,env_key,wire_api}`), the same sandbox flags as the local builder, and the service's address fixed in `hq-mac/cloud.mjs`. Only OpenRouter is offered. Codex 0.179.0 speaks only the Responses API, and Cloudflare Workers AI serves its coder models over chat completions only, so Cloudflare is listed as not usable and refused. `cloud` never reviews or plans, a subscription agent reviews each task, and a task with a sensitive path is planned as hard for it even if marked simple. Such a plan adds `openModel: { backend, model }` and, in `limits`, `cloudCorrections: "1"` and `cloudMinutes: "10"`, so the digest both approvals cover names where code is sent. The API key is typed into the Mac app and kept only in the macOS keychain; the Node process asks the app for it right before one start and passes it to that child's environment under the name `env_key` gives. It is never in a file, a log, a process's arguments, a plan, an event or a receipt, and HQ's own screen (`containsPrivateMaterial`) refuses anything shaped like one. The switch is refused until **Verify Cloud on Mac** passed for that service and model.

**The cloud free tier at its limit.** A rate limit or quota answer from the service (HTTP 429 as Codex reports it, "Rate limit exceeded", "Quota exceeded") is `provider_exhausted` for `cloud`, with the reset time when the service gives one, else 60 minutes, kept in `hq-usage.json` like a subscription. While it lasts, planning gives simple tasks to the subscriptions and records `cloud` in the plan's `unavailable`. A hard task never goes to the cloud. Hit after approval or during a run: the backup takes the task over. Only when a cloud task has no backup: `failed` with `provider_exhausted` and one event `{ provider: "cloud", until? }`.

**Usage per job.** When a run ends the Mac builds a bounded summary from its own ledger (`hq-mac/usage.mjs`): `{ format: "threadflo-hq-mac/usage/1", totals, rows }`, at most sixteen rows and under 3,000 characters. A row is one task and role: `{ task, role: planner|builder|reviewer, provider, model, tier: subscription|local|cloud-free, starts, seconds, input, output, reported }` and `usdEstimate` only where a CLI printed its own cost estimate. `input` and `output` are `null` when no start of that row reported tokens, and `reported` says how many starts the sums cover. Nothing is guessed and no price is worked out. The summary goes into the result receipt (`receipt.usage`) and, just before the result, into one event of kind `usage`. A run that stops early still sends the event. Neither needs a server change: the receipt stays within its 16,000 characters and the event within 4,096.

**Subscriptions out of tokens.** The Mac recognises each CLI's usage-limit failure (`hq-mac/exhaustion.mjs`) and keeps `{provider, until}` in `hq-usage.json`. Planning leaves those subscriptions out and records them in the plan as `unavailable` (sorted), so the approved plan re-derives the same way after they reset. No two subscriptions left for a hard task: `failed` with `subscriptions_exhausted`. Every subscription out: the Mac does not claim. Out of tokens after approval or during a run: `failed` with `provider_exhausted` and one event `provider_exhausted` with `{ provider, until? }`. The builder is never switched after approval. Neither needs a server change: event kinds and reason codes are free-form within the existing checks.

**The plan.** `{ format, base, key, goal, objective, tasks, limits, boundary }`, strings only, and for a planned prose goal `{ format, origin, prose, planner, base, key, goal, objective, tasks, limits, boundary }` with `limits.planningStarts`. `tasks` lists each component, files, check, builder, reviewer and instructions. `limits` gives sessions, tasks, starts, the most starts with corrections, two corrections for each task and 45 minutes, and a job that keeps going until it works also has `loop` ("Loops" below). When the approved plan comes back, the Mac derives the plan from the packet again and refuses unless the two are equal.

**The flow** (`hq-mac/worker.mjs`):

1. The Mac claims only when a person switched on **Accept HQ jobs on this Mac**, every agent chosen under HQ job agents is verified and signed in, and no local work is pending. One job at a time.
2. `claimed`: it derives the plan (for prose, after the planning step), runs the app's preflight, and reports the plan. The job parks. A packet it cannot run is reported `failed`.
3. Parked: it asks `heartbeat` once a minute. This survives sleep and restarts. If the answer is `stale_claim` (paused, cancelled, or taken by another Mac) it stops waiting and reports nothing. While this plan waits for a founder the Mac also asks once a minute for work a founder already approved (`claim` with `approved: true`: approved plans, and steps of a finished job's pull request, never a queued job). If there is any it goes first; the waiting plan keeps its text on this Mac and is handed out again once it is approved.
4. Approved: it claims again, recomputes the digest from `packet.spec` and the returned `plan`, and reports `failed` with `digest_mismatch` unless it equals both `planSha256` and `approvedPlanSha256`.
5. It shows the dialog on the Mac: the plan, files, limits, the exact objective text and the digest. No, a closed dialog, or 30 minutes without an answer is `failed` with `mac_declined`. Nothing runs.
6. On yes it reports `mac_approved`, checks that it was recorded, then reports `running`.
7. It runs the plan through the app's existing objective runner, in throwaway clones under `~/Threadflo-HQ-sessions` with the remote removed.
8. It heartbeats every 20 seconds, from both the Node process and the Swift app. A founder's pause or cancel stops the run and is acknowledged. `stale_claim` stops the run with no further report. If HQ cannot be reached for 75 seconds the run stops.
9. It posts `result`: `artifactSha256` (SHA-256 of the saved patch files, concatenated in order), a verification key, a verdict (`ready` when behaviour checks ran on every patch, else `human_review`) and a receipt of ids, file paths, verdicts, test counts and patch digests. Patch text stays on the Mac.

A run that was interrupted is reported `failed` with `interrupted` and never repeated: the app keeps one receipt for each objective on each commit.

**Removed from the app.** Work no longer arrives from the retired site. The plain queue auto-run, the standing "Allow V2 handoffs" switch, "Allow one V3 session…", "Allow one V4 batch…" and the provider pickup toggles are gone, with `queue.mjs` and `flow.mjs`. A CLI starts only as a step of an approved batch.

**Disabled.** Features that needed site-only routes are off behind `SITE_FEATURES` in `hq-mac/site.mjs` (`siteFeatures` in `main.swift`): continuous discovery, the work queue, loops, release candidates, the planner and private sync. Their menu items are not built.

**Kept, and now local.** V5 objectives from the clipboard and the drill, saved-batch review and continuation, and "Verify agents". Their session records live in a file on the Mac (`ledger.mjs`), not on a site. A clipboard objective's component names are no longer checked against the Living Map.

**Not compiled.** `main.swift` was edited without a Swift compiler: the `URLSession` transport, the keychain item, enrolment, token refresh, the heartbeat timer, the approval dialog and the new menu. `install.sh` was not run. Both need a first build and a check on a Mac before use.

### Judging an item against its manifesto

Founders' decision, 20 December 2026: a rating comes from a manifesto. Every map item has one in `docs/manifesto/` ([README](../manifesto/README.md)), and an agent judges whether the item has achieved what its manifesto says. This is a second kind of job in the same queue. It reads only. **No schema change**: migration 003 is untouched, because packets, plans and candidates are JSON.

**Queueing.** A founder presses **Ask agents to judge** on an item. `POST { action: "queue_assessment", component }` creates a job with a new goal id and this packet (`lib/living-map/hq-assess.ts`):

```json
{ "goal": "<uuid>", "kind": "assess",
  "spec": { "objective": "Judge <item name> against its manifesto\n<fixed read-only text>", "priority": "normal",
    "baseline": "<deployed commit>", "repository": "<this repository>", "ref": "<deployed commit>", "policy": "read-only-assess-v1",
    "component": "module:purchase", "manifestoPath": "docs/manifesto/module/purchase.md", "manifestoRevision": "<sha256 of the manifesto body>" },
  "knowledge": { "pinned": { "components": ["module:purchase"] } } }
```

The baseline is the commit HQ runs (`componentRegistry().revision`), as for a hosted handoff. Refused: an item with no manifesto (`unknown_component`), a manifesto with no criteria (`no_criteria`), an HQ that does not know its commit (`baseline_configuration_required`), and a second open judge job for the same item (`already_queued`). The title is the first line of the objective. A judge job belongs to the map, not to a session, so every founder can read and control it.

**The plan** is derived on the Mac with no agent (`assessPlan` in `hq-mac/judge.mjs`), so it is the same every time:

```json
{ "format": "threadflo-hq-mac/assess/1", "kind": "assess", "component": "…", "manifestoPath": "…", "manifestoRevision": "…", "base": "<commit>",
  "judge": "claude", "second": "codex", "limits": { "starts": "2", "minutes": "10" }, "boundary": "Read only. …" }
```

The judges are the first two agents chosen under HQ job agents on that Mac that are subscription agents and not out of tokens (then `unavailable` lists the ones left out). Two different agents, or the job fails with `subscriptions_exhausted`. The local model and Cursor never judge.

**Both approvals still apply.** The plan parks, a founder approves its digest in HQ, the Mac claims it again, derives the plan again, requires it to equal the approved one, and the Mac gives its go-ahead (a person's click, or by itself where small jobs run without asking). The HQ job page and the Mac dialog both say that this job only reads and judges.

**Judging.** One judge after the other. Each gets a fresh clone of the commit under `~/Threadflo-HQ-sessions/judge-<id>/` with the remote removed, deleted afterwards, and the planner's read-only start: Codex `--sandbox read-only`, Claude Code `--tools Read,Glob,Grep --permission-mode dontAsk`, Gemini its read role. The Mac reads the manifesto from the clone and refuses unless its revision is the one HQ pinned (`manifesto_mismatch`). The prompt is fixed text with the manifesto inside it as a JSON string. Limits: 10 minutes and 2 MB of output for each judge, one start each, no retry. A judge that changes the clone is refused.

Each judge answers in JSON: for every `Dn` criterion `{ id, verdict: "met" | "not_met" | "unclear", evidence: [{ path, lines?, note }], reason }`, plus `overall`, `gaps` and `nextCheck`. **The rules are in code**, in `hq-mac/judge.mjs`, and HQ applies the first three again when it reads the receipt (`readVerdict` in `lib/living-map/manifesto-verdict.ts`):

1. A criterion is `met` only when both judges say `met`.
2. A criterion the judges disagree on is `unclear`, and both reasons are kept.
3. A cited path must exist in the clone. One that does not is dropped and counted. `met` with no path left is `unclear`.
4. A missing, repeated or malformed answer for a criterion is `unclear`. An answer that is not JSON fails the job (`verdict_rejected`).
5. `overall` is `achieved` only when every criterion is `met`. What a judge wrote as `overall` is ignored.
6. Reasons, notes, gaps and the next check pass the app's private-text screen or are left out, and are cut to length.

**The receipt** (`format: "threadflo-hq-mac/assess-receipt/1"`) goes to `result` like any candidate, with `verdict: "human_review"`: the item, manifesto path and revision, commit, plan digest, the two judges, `judgedAt`, `overall`, `met`, `total`, every criterion with both judges' verdicts and reasons and up to four evidence entries, `gaps`, `nextCheck` and `dropped`. It stays under 15,000 characters by shortening notes and reasons, never by leaving a criterion out. A path that trips HQ's screen (for example one containing `/home/`) is sent as `withheld <hash>`. No file text is sent.

**The suggested level** is computed by HQ from the criteria (`suggestedLevel`), on the existing scale: 5 Goal met when every criterion is met; 4 Close to goal when at least two thirds are met; 3 Core path works when at least half are; 2 Early progress when at least one is; 1 Goal defined when none is.

**From verdict to rating.** A verdict is never a rating. **Use as suggested rating** (`POST { action: "use_verdict", goal }`) records it through the existing `propose_assessment` and `submit_decision` session commands, in the founder's active session for the item or a new one covering only that item (the other founders HQ knows from their visits join it, so either founder can approve), with the level, a rationale naming the two agents, the commit and the manifesto revision, and GitHub links to the manifesto and the cited files at that commit. A founder then approves the exact revision in the session, as for any assessment. Nothing approves it automatically. It is refused when the manifesto changed since (`verdict_stale`) or the item has no registered goal (`not_rateable`).

**In HQ.** The item brief shows the manifesto, then "Agent verdict": Achieved or Not yet, how many criteria are met, each criterion with its evidence links, who judged, when, "Judged at commit … against manifesto revision …", and Stale once the manifesto's body changes. Today's "Map at a glance" and the map root count items Achieved, Not yet and Not judged from the latest verdicts that are not stale. A founder discards a verdict by cancelling its job. Agent verdicts are never shown as founder-approved.

**Tests.** `npm run test:hq-mac` (`hq-mac/judge.test.mjs`, and the stand-in queue in `hq-mac/worker.test.mjs`), `npm run test:hq-worker` (the real queue with simulated judges, through to a founder-approved rating), and in `test:atlas` `scripts/manifesto-tests.ts` and `scripts/manifesto-verdict-tests.ts`.

### Steward jobs: four read-only checks

A third kind of job in the same queue. A founder presses a button on Work, a Mac runs one deterministic check, and the report appears on the job page. **No agent or model starts.** **No schema change**: migration 003 is untouched, because packets, plans and candidates are JSON. These jobs replace the retired "scan", "loops" and "releases" features of the Mac app, which stay switched off.

The four checks are the engines in `lib/living-map/agents/` (guides in `docs/agents/`). Their logic is unchanged.

| Check | Button | Engine | Needs on the Mac |
| --- | --- | --- | --- |
| `release-steward` | Check releases | `release-steward/steward.ts` | `gh`, signed in |
| `stack-librarian` | Check PR stacks | `stack-librarian/librarian.ts` | `gh`, signed in |
| `findings-triage` | Triage findings | `findings-triage/triage.ts` | nothing extra |
| `evaluation-steward` | Compare evaluations | `evaluation-steward/steward.ts` | nothing extra |

**Why all four run on a Mac.** The hosted HQ has no GitHub token and must not get one, so the two GitHub checks cannot run there. The other two need the whole repository at one commit (the backlog and every file it cites; the evaluation scripts and their fixtures), and a hosted function holds only the files its routes import. A Mac has the checkout at the pinned commit. Running all four the same way also means one path, one pair of approvals and one kind of receipt.

**Queueing.** `POST { action: "queue_check", agent }` creates a job with a new goal id and this packet (`lib/living-map/hq-steward.ts`):

```json
{ "goal": "<uuid>", "kind": "steward",
  "spec": { "objective": "Check releases\n<fixed read-only text>", "priority": "normal", "baseline": "<deployed commit>",
    "repository": "<this repository>", "ref": "<deployed commit>", "policy": "read-only-steward-v1", "agent": "release-steward" },
  "knowledge": { "pinned": { "components": [] } } }
```

For `evaluation-steward` only, `spec.history` may hold up to four score lines from the last finished run (see "Evaluation history"). Refused: an unknown check (`invalid_command`), an HQ that does not know its commit (`baseline_configuration_required`), and a second open job for the same check (`already_queued`). A steward job belongs to the repository, not to a session, so every founder can read and control it.

**The plan** is derived on the Mac from the packet alone (`stewardPlan` in `hq-mac/steward.mjs`), so it is the same on every Mac and every time:

```json
{ "format": "threadflo-hq-mac/steward/1", "kind": "steward", "agent": "release-steward", "base": "<commit>", "source": "github",
  "reads": "<one fixed sentence>", "limits": { "starts": "0", "minutes": "10" }, "boundary": "Read only. No agent or model starts. …" }
```

`source` is `github` or `checkout`. An evaluation plan adds `compares`: how many earlier score lines the packet carries.

**Both approvals still apply**, although nothing is written. The plan parks, a founder approves its digest in HQ, the Mac claims it again, derives the plan again, requires it to equal the approved one, and the Mac gives its go-ahead (a person's click, or by itself where small jobs run without asking). The dialog says "Run this read-only check on this Mac?" and names the check, what it reads and the commit.

**GitHub on the Mac.** The two GitHub checks use `gh`, the GitHub CLI a person installed and signed in on that Mac. The app never asks for, reads, prints or stores a token: `gh` keeps its own sign-in, the app looks only at its exit status, and the environment it passes on is a fixed list with no token variable in it. Before the plan is proposed, and again before the dialog, the Mac runs `gh --version` and `gh auth status --hostname github.com`. The job fails with `gh_missing` or `gh_not_signed_in` (the second also when GitHub cannot be reached), so a founder is never asked to approve a check that Mac cannot run. Every read goes through `ghGet` in `scripts/hq-agents/snapshot-github.mjs`: `gh api --method GET repos/Mady356/threadflo/…` and nothing else. No GraphQL, no write verb, 600 calls at most.

**Running.** `runSteward` in `hq-mac/agents.mjs` clones the commit into `~/Threadflo-HQ-sessions/steward-<id>/` with the remote removed, starts `hq-mac/steward-run.mjs` there as one short-lived Node process, and deletes the clone. Limits: 10 minutes and 2 MB of output. A check that changes the clone is refused. A pause, cancel or lost claim stops it. The Mac needs no `node_modules`: `hq-mac/steward-hooks.mjs` resolves the engines' extension-less imports and strips their types with Node's own stripper.

- **Check releases** builds the Release Steward's snapshot from GitHub: the default branch's head, the deployments GitHub lists (the two newest of each environment, three previews at most) with their latest status, a comparison of each deployed commit with main, and the migration file names at those commits. **Applied migrations are never observed**: the Mac cannot see any database, so every environment reads "not checked", never "0 pending". The report adds one row of its own for HQ, whose commit is the job's baseline, and, per environment, the migration files main has that the deployed commit does not.
- **Check PR stacks** runs `buildSnapshot` (the 40 most recently updated pull requests) and the Stack Librarian. There is no earlier snapshot, so "since your last visit" is not produced.
- **Triage findings** runs Findings Triage on `docs/architecture/engineering-backlog.json` and the files in the clone. No verification states are supplied. The backlog is not edited.
- **Compare evaluations** runs every registered evaluation with its reference and control adapters (each a local Node script, two minutes at most) and compares each score with `spec.history`.

**The receipt** (`format: "threadflo-hq-mac/steward-receipt/1"`) goes to `result` like any candidate, with `verdict: "human_review"`:

```json
{ "format": "…", "kind": "steward", "agent": "…", "base": "<commit>", "planSha256": "…", "ranAt": "<time>", "headline": "…",
  "rows": [{ "tone": "attention | unverified | info | ok", "title": "…", "detail": "…", "ref": "pull/12" }],
  "omitted": 0, "withheld": 0, "caveats": ["…"], "history": ["<score line>"], "kept": "This Mac only read. …" }
```

Rows are short text only: no file contents and no pull request bodies. `ref` is `pull/<number>` or `compare/<commit>...<commit>`. It stays under 15,000 characters: details are shortened, then rows are left out from the end and counted in `omitted` (the rows are in order of importance). Every title and detail passes the app's private-text screen or is withheld and counted in `withheld`. The engines' `record_output` and assessment proposals are not sent.

**HQ reads it again** (`readStewardReport` in `lib/living-map/steward-report.ts`). The check and the commit must be the ones the job's packet pinned. A row with an unknown `tone` rejects the whole receipt. The counts shown ("3 need attention · 2 not verified") are counted by HQ. Links are built by HQ from `ref`; any other value gets no link. Text is cut to length.

**A report changes nothing.** It is not a verdict, it is never shown as founder-approved, and there is no action that turns it into a rating, a backlog edit, a release gate or a session record. A founder reads it and decides. A founder discards one by cancelling its job.

**Evaluation history.** Nothing is written to a file. A finished evaluation job's receipt carries the score lines its run produced (`evaluation-steward.history.v1`, one line for each evaluation and adapter). When a founder queues the next run, HQ takes the lines of the latest finished run that was not cancelled, reads each again with the engine's own parser, and keeps only a line that is one record of a registered evaluation and adapter at the commit that job was pinned to (`reusableHistory`). They go into `spec.history`, so both approvals cover them. With no usable line the run says "first recorded run".

**Reason codes:** `gh_missing`, `gh_not_signed_in`, `github_read_failed`, `report_rejected`, `report_withheld`, `steward_failed`, `steward_busy`, `steward_unavailable` (the app on that Mac has no steward runner), and the usual `packet_invalid`, `baseline_mismatch`, `repository_mismatch`, `plan_mismatch`, `mac_declined`.

**In HQ.** Work has "Read-only checks": one row for each check with its button, or "Open job" while one is open. Lists label these jobs "Steward job · read only". The job page shows the steps Check · Plan · Approved in HQ · Confirmed on Mac · Run (read only) · Report, the plan, and the report: HQ's count, the headline, each row with its status, and "What this report cannot tell you".

**Limits to know.** A Mac claims any job only while its chosen agents are verified and not all out of tokens, although a steward job starts none of them. GitHub lists a deployment only when it was made with Git information. Whether this repository's deployments appear there has not been checked. Gate records are not supplied, so the release report lists only the gates the engine derives.

**Tests.** `npm run test:hq-mac` (`hq-mac/steward.test.mjs`: the real `agents.mjs` and `service.mjs` in a fixture checkout holding this repository's check code, with a simulated `gh`; and the stand-in queue in `hq-mac/worker.test.mjs`), `npm run test:hq-worker` (the real queue with a simulated check, and the evaluation engine across two runs), and in `test:atlas` `scripts/steward-report-tests.ts`. The engines' own tests are `test:agents:*` in `test:fast`.

**Not run for real.** No steward job has run on a Mac. `gh` was never called against this repository by this code, the release snapshot was built only from synthetic answers, and the HQ screens were not opened in a browser. The Swift dialog wording was added without a compiler.

### Notifications

Founders are told when something needs them, so a job does not sit waiting. Five moments, three channels (four with Slack), no paid service.

| Moment | Who is told |
| --- | --- |
| A plan waits for approval in HQ | Every founder who can read the job |
| An approved plan waits for confirmation on a Mac | That Mac (always), and the founder who enrolled it unless they approved it themselves. After "Release to any Mac": every other reader |
| A job finished: result recorded, verdict ready, or failed | Every founder who can read the job, and the Mac that ran it |
| A job stopped because an agent ran out of tokens or reached its free-tier limit | The same, worded "Out of tokens · job stopped" |
| HQ merged a small improvement of its own, left one to a founder, or stopped improving itself ([hq-improve.md](hq-improve.md)) | Both founders. Its other steps are on Work only |

A founder is never told about their own action: approving a plan tells the other founder, and declining or stopping a job at a Mac is not announced on that Mac or to the founder who enrolled it. "Can read the job" is the rule the Work list already uses: session membership for a handoff, every founder for a judge job.

**1. The count in HQ. Always on, nothing to set up.** The number of things in Today's "Needs attention" (plans to approve, confirmations waiting on a Mac, stopped and stalled jobs, subscriptions out of tokens, Slack questions and unfiled notes, Logistics warnings and out-of-date verdicts; [hq-today.md](hq-today.md)) is shown beside **Today** in the top navigation on every HQ page, at the front of the tab title ("(2) Living Map | Threadflo"), and on the app icon where the browser supports it. It comes from the one founder API read the page already makes on the 60-second snapshot refresh (`attentionCount` in `lib/living-map/hq-today.ts`), so it needs no keys, no table and no permission.

**2. Notifications on a Mac. On after the next install.** The menu-bar app shows a macOS notification when an approved plan waits for confirmation on that Mac, when its job's result or verdict is recorded, when its job stops, and when a subscription runs out of tokens outside a job. Clicking one opens the job in HQ. macOS asks once whether Threadflo HQ may show notifications; without it the dialog and the menu work as before. The text is made in `hq-mac/worker.mjs` (`notice`): a fixed sentence and the job's title, screened like everything else the Mac sends. `main.swift` shows it as text and opens only the configured HQ address with a job id.

**3. Notifications in a browser. Opt in per device.** "Notify me on this device" in the Today and Work rails subscribes the browser in front of the founder through standard Web Push. It works in Chrome, Edge, Firefox and Safari on a computer, in Chrome on Android, and on an iPhone or iPad once HQ has been added to the Home Screen and opened from there (iOS 16.4 or later). "Send a test" sends one notification to that device. "Turn off" removes it. Up to eight devices each.

- The browser's own push service delivers the message (Google, Mozilla, Apple or Microsoft). HQ sends to no other address, and the body is encrypted for that browser (RFC 8291), so the push service sees no words.
- A notification is a short fixed title, the job's title and nothing else: no prompt, plan, code, file path or key. A title or Mac name that looks like a path or a key is left out (`containsPrivateMaterial`). Clicking opens the job page.
- **Sent once.** `worker_notices` has one row per notice, keyed by job, kind and the plan fingerprint or claim fence. Whoever inserts the row sends; a retried request, a second server and the other founder's devices never cause a second copy. If a server stops between the row and the send, that notice is lost, and the count in HQ is what the founder sees.
- **Never in the way of the queue.** The notice is sent after the Mac or the founder has its answer (`after()` in the route), each send gives up after four seconds, and a push service that is down, slow or wrong is logged by its class and dropped. A subscription the push service reports gone is forgotten.
- Code: `lib/living-map/hq-push.ts` (encryption and VAPID, no dependency), `lib/living-map/hq-notify.ts` (what is sent to whom, once), `public/hq-sw.js` (shows it and opens HQ), `app/internal/control-room/map/hq-notify.tsx` (the card and the count). The HQ worker script is served only by the hosted HQ, for `/internal/control-room/` only. The merchant app's `public/sw.js` is unchanged and has no push code.
- Founder API: `GET` adds `notifications: { state, publicKey, devices }`. `POST` takes `push_subscribe`, `push_unsubscribe` and `push_test`.

**Setting it up (browser notifications only).** Two things, both done by a founder. Until both are done the card says "Not set up on this HQ yet" and why, and everything else works.

1. Apply `supabase/hq/004_notifications.sql` to the HQ database, by hand, as 003 was. It adds `push_subscriptions` and `worker_notices`, changes nothing existing, and can be run again.
2. Make a key pair on your own computer and set it on the HQ's Vercel project, in the same environment as `THREADFLO_HQ_WORKER_TOKEN_SECRET`, then redeploy:

   ```sh
   node -e "const j=require('crypto').generateKeyPairSync('ec',{namedCurve:'P-256'}).privateKey.export({format:'jwk'});const b=s=>Buffer.from(s,'base64url');console.log('THREADFLO_HQ_PUSH_PUBLIC_KEY='+Buffer.concat([Buffer.from([4]),b(j.x),b(j.y)]).toString('base64url'));console.log('THREADFLO_HQ_PUSH_PRIVATE_KEY='+j.d)"
   ```

   - `THREADFLO_HQ_PUSH_PUBLIC_KEY`: 87 characters. Not a secret: browsers receive it.
   - `THREADFLO_HQ_PUSH_PRIVATE_KEY`: 43 characters. A secret: mark it Sensitive, keep it out of chat, logs and git. `npx web-push generate-vapid-keys` makes the same two values.
   - `THREADFLO_HQ_PUSH_SUBJECT` (optional): `mailto:` and an address a push service may write to about a problem. Without it the HQ address is used.

   HQ refuses a key that is missing, malformed or does not match its partner, and then sends nothing. Replacing the pair later signs every browser out of notifications: each founder chooses "Notify me on this device" again.

**4. The founders' Slack channel. Optional.** The same four notices are also posted, once each, to one Slack channel, with a link to the job; what the founders write in that channel is shown in HQ beside the item or job it mentions, display only. The post shares the `worker_notices` claim above, so a notice reaches the browsers and Slack at most once. Setup, privacy and retention: [hq-slack.md](hq-slack.md). It needs migration `supabase/hq/005_slack.sql`; 003 and 004 are unchanged.

**Not built.** Email: the repository has no mail provider (the only mail is Supabase Auth's own sign-in mail), and adding one would be a new service and a new secret. WhatsApp: the merchant app sends through each merchant's own WhatsApp connection, which is merchant data and stays out of HQ. A notice for a stalled job, or for a pause or cancel by the other founder. Signing out does not unsubscribe a browser: turn notifications off before handing a browser to someone else.

**Tests.** `scripts/hq-notify-tests.ts` in `test:atlas` (the RFC 8291 example byte for byte, key handling, what becomes a notice, its words, who is told, the count, the worker script). The last test in `scripts/hq-worker-tests.ts` (`npm run test:hq-worker`): the real queue with and without migration 004, once-only delivery under retries and races, and failures of the push service. `hq-mac/worker.test.mjs` (`npm run test:hq-mac`): what the Mac is told. These tests use no real push service, browser or Mac. The first real notification on each channel is the acceptance check: "Send a test" in HQ, and one job on a freshly installed Mac.

### Choices made where the design left room

1. Goal state for queued work lives on the job row, not in the ledger snapshot. The snapshot is read once, when a founder queues a handoff, and its pinned packet is copied to the job. Worker calls never lock or rewrite the 8 MiB ledger.
2. A handoff is queued only when a founder asks. Creating a handoff does not queue it.
3. The fence is the only claim token the server checks. Attempt numbers stay on the Mac.
4. The server computes the plan digest from the plan the worker reports, and returns it in the report's reply. A founder approves that digest. A changed plan clears the approval.
5. Pause and cancel are requests while a Mac holds the job. The Mac acknowledges them. A job no Mac holds, including a parked one, changes at once.
6. A stalled job can be cancelled, reclaimed by the same Mac within 10 minutes, or released by a founder to the queue. Release starts the work over: the lapsed Mac may have left work half done, so its plan and approvals are not carried to the next Mac.
7. A revoked Mac cannot claim. A plan it proposed stays parked until a founder opens it to any Mac or cancels it.
8. The Mac's approval is an event, not a column: it is append-only, tied to a fence and a device, and visible in the job's history. A `mac_approved` for any digest other than the current plan is refused, not recorded.
9. Delivery is part of the plan a founder approves, or a founder's later request. It adds no state and no migration: see "Delivery".
10. A founder sees and controls only handoffs from sessions they created or joined, as elsewhere in HQ. Plans are readable by those founders. Packets are never returned to founders by this API.

## Delivery: a draft pull request

A finished build job opens one **draft** pull request against `main`. Opening is all this step does. Merging it, or closing it for a newer version, happens only after a founder asked: see "Merge". Nothing ever deletes a branch or force-pushes. Judge jobs and checks never deliver.

**What is approved.** A plan carries `delivery`, so it is inside the digest that both approvals cover and is shown in HQ and in the Mac dialog. Either `{mode: "draft_pull_request", repository, base: "main", branch, text}` or `{mode: "keep", reason, text}` when this Mac cannot open one (no `gh`, `gh` signed out, no git name and email, files that are never delivered, or a commit from before `hq/**` was switched off in `vercel.json`). The job still runs in the second case. An approved plan derives again with the readiness it was made with, so signing `gh` in or out later does not change it. A plan without the field, made by an older app, behaves as before.

**Asking later.** A founder can press **Open draft pull request** on a finished build job that has none (founder action `open_pull_request`). Only the Mac that built the job has the patches, so only that Mac gets it. There is no second dialog on the Mac: the Mac shows a notification.

**How it moves.** The result is recorded first, so it can never be lost to a GitHub problem. HQ keeps the delivery beside it in `candidate.delivery`: `planned` or `requested`, then `opening` (with an attempt count), then `opened` (number, branch, commit) or `kept` (reason). The Mac's next `claim`, with `deliver: true`, hands the job back in `candidate_ready` under a new fence. An older app does not send `deliver` and is never given one. When a lease lapses the job returns to `awaiting_delivery` and the same Mac is asked again, three times at most; then a founder decides. The Mac reports through the `result` route with `delivery` in place of `candidate`. HQ accepts only `https://github.com/Mady356/threadflo/pull/<n>` and this job's own branch name, stores the number, and builds the link itself.

**What the Mac checks before it pushes** (`hq-mac/deliver.mjs`): both digests; the receipt worked out again from the files on disk equals the one HQ holds; each patch's SHA-256; a clean apply on the job's own commit in a throwaway clone; the resulting tree; every changed file is one of the plan's files; no secret, email address or private path in the added lines or the pull request's words; the commit is on `main`; `vercel.json` at that commit switches `hq/**` off; the origin is this repository.

**Never delivered:** `.github/`, `vercel.json`, `.vercel*`, `scripts/vercel-ignore-build*`, `package.json` and lockfiles, `middleware.*`, `supabase/`, `.env*`, `hq-mac/`, and every path on the sensitive list in `hq-mac/difficulty.mjs` (money, stock, orders, sign-in, database, server routes, build settings). The plan says so before it is approved, and the patches stay on the Mac.

**The push.** One commit with the Mac's git name and email, on a new branch `hq/job-<first 8 of the goal>`, with `-2` to `-9` when the name is taken. One ref, no tags, no hooks, no force. Git's own sign-in pushes and `gh api` opens the draft; no token is read. If GitHub does not allow drafts, nothing is opened. If `main` has moved, the branch still starts at the job's commit and GitHub shows conflicts.

**Trying again.** The branch and commit are noted beside the objective before the push, and the commit is the same on every try. A second try looks for the job's pull request (open or closed) on its branches first, then for its branch, and opens nothing twice. A branch someone else changed before the pull request existed is left alone (`branch_changed`).

## Merge: check it, merge it or change it

Founders' decision, 22 December 2026: see a result and ship it without leaving Slack. HQ still holds **no GitHub credentials**. The Mac that built the job does every step with its own `git` and `gh`, and HQ keeps the answer in `candidate.ship`. There is no migration. Code: `lib/living-map/hq-ship.ts` (what may be asked and answered, and every word), `claimShip` and `recordShip` in `hq-worker.ts`, `hq-mac/ship.mjs` (the Mac).

**Nothing a founder asked for merges by itself**, also with "Run small jobs without asking" on. (Since 26 December 2026 HQ may merge small improvements of its own, while a founder allows that: [hq-improve.md](hq-improve.md). It asks the Mac for the same step a press asks for.) The only way is a founder's press: **Merge** in the job's Slack thread (Slack's signature, and a founder with an HQ account) or on the job's page (their own HQ session). A connected chat cannot merge. A press names the job, the pull request, its exact commit and the exact commit of `main` it was checked with; if any of them is not what HQ has now, nothing happens.

**1. Check.** When the draft opens, the Mac is handed the job again and puts its commit on top of `main` as it is at that moment, in a throwaway clone. Inside the macOS sandbox (`suites.mjs`: no network, no other program, nothing of the person's files or environment) it runs:

- the full type check, without the folders Vercel never receives (`.vercelignore`: `hq-mac/`, `bridge-agent/` and others). A test file that imports one of those passes on the Mac and breaks the deployment; this is where that shows;
- ESLint on the changed files, because `next build` fails on it too;
- the tests from the loop list (`suiteNames` in `rounds.mjs`) that import or name a changed file.

Merge appears only when all of it passed. No sandbox, other packages installed than `main` names, a conflict or a failure means no Merge and a plain reason, with **Check again** where that can help. **Not checked**, and said so in the message: a full production build, how it looks, how it behaves with real data, and GitHub's own checks, which are only counted.

**2. Merge.** The Mac trusts nothing it was told. It works its receipt out again from its own files; reads the pull request; requires this job's branch, exactly one commit, on the job's starting commit, holding exactly the reviewed patches; and requires its own record of a passed check for `main` as it is now. If `main` moved, it checks again first, on the same press. Then it marks the draft ready and merges with a merge commit, naming the exact commit so GitHub refuses anything newer. A branch rule (`blocked`, `behind`) is never worked around, although an administrator's sign-in could. If GitHub refuses, it becomes a draft again. The branch is kept.

- **Twice, or two founders at once:** the first press wins under the row lock; the rest hear that it is already being merged.
- **A lost answer:** the next try first looks at the pull request. Merged is reported as merged. If the Mac cannot tell, it says nothing and is asked again; after three times HQ says that it does not know.
- **An old press:** a Mac that comes back more than an hour later only reports what happened. It merges nothing.
- **Merged or closed by hand:** reported as that.
- **`main` moving in the very second of the merge** cannot be prevented through GitHub. The Mac compares the merge's first parent and content with what it checked, and the message says when that combination was not checked.

**3. Live.** For up to 40 looks, about once a minute, the Mac reads GitHub's status for the merge commit. "Live" is said only when Vercel wrote "Deployment has completed" for `threadflo-hq`; a failed build is said as that; anything else is "HQ could not tell".

**4. Change this.** Slack asks for a reply in the thread; the job's page has a small form. Either makes a follow-up job with the original task, an outline of what was built and the founder's words, through the same `replaceJob`, with a new plan and new approvals. From that moment the old result cannot be merged from HQ. When the new job has its own pull request, the Mac that opened the old one closes it with one note, only while it is still exactly this job's single commit. Five follow-ups at most.

### What a merge releases

**A merge to `main` rebuilds HQ and does not release the merchant app.** Both Vercel projects run `scripts/vercel-ignore-build.mjs` (`ignoreCommand` in `vercel.json`): `threadflo-hq` builds `main`, every other project skips it, and no project builds `hq/…`. No GitHub workflow deploys. Before every check and merge the Mac compares that script with the exact copy it knows, `vercel.json`'s command with that script's name, and the workflows with a list of deploy commands. A difference stops merging from HQ (`release_guard_changed`) until someone has looked and updated `releaseGuard` in `ship.mjs`. A job cannot change these files.

It could still be false, and HQ would not notice, if: the merchant project's own settings in Vercel override the ignore step; a new Vercel project or another service builds `main`; HQ's project is recreated under another id; or someone deploys or promotes by hand. The merge also puts the change on `main`, so the **next** merchant release contains it.

### Pictures

There are no before and after pictures. HQ says that how it looks was not checked. What is missing: a sandbox that lets a page talk to its own server and nothing else (today's allows no network at all, and a browser cannot start inside it); screens that show something without real data (most merchant screens need a backend, and HQ's need its database); a browser on the Mac; and Slack's `files:write`. An approximate picture would be worse than none.

**Setup.** Run `install.sh` on the Mac again. An app without this is never handed these steps: the message then offers **Check for merging**, which waits until the app is updated. No migration, no new Slack scope and no new setting.

**Tests.** `hq-mac/ship.test.mjs` (real git, a stand-in `gh`, and a stand-in for the sandbox), `hq-mac/deliver.test.mjs` (the worker), `scripts/hq-ship-db-tests.ts` (real Postgres, signed Slack requests) and `scripts/hq-work-tests.ts`. The sandbox itself has to be tried on a Mac.

**No previews.** Vercel builds no `hq/**` branch in any project: `vercel.json` (`git.deploymentEnabled`) and `scripts/vercel-ignore-build.mjs` both say so, because a preview would run unreviewed code with preview settings.

**Notices.** The first `result` of a job whose pull request is due is not announced. "Draft pull request ready", or "Result ready · the pull request was not opened", follows as the job's one `result` notice.

## Loops: keep going until it works

A founder ticks **Keep going until it works** when queueing a job draft and chooses the limits: 2 to 5 rounds, 1 to 4 hours, and up to three repository tests that have to pass. A chat can suggest a loop with `hq_add`. That is one fixed last line in the draft's details, and it only fills in the form.

- **One approval, one run.** The choice is stored as `packet.loop` `{ rounds, hours, until }`, strings only, and the Mac puts it in the plan as `loop` with a sentence of its own, so it is inside the digest both approvals cover. `limits.maxStarts` is the worst case over all rounds. HQ refuses a plan whose loop differs from what the founder asked. A plan without the field is a job that runs once, with the same digest as before. An app older than loops proposes such a plan, and the job page says so. No migration.
- **A round** (`repeat()` in `hq-mac/objective.mjs`, `hq-mac/rounds.mjs`) is one pass over the approved plan: same tasks, files, agents and instructions, in new sessions and fresh clones of the same pinned commit. Each task starts from its last patch. Findings a reviewer still had open go to its builder. When a repository test failed, its output goes to the tasks whose files it names (or to all) as findings in the fixed wrapper: bounded, screened, and data only. Every other patch goes on byte for byte and is reviewed again. A round keeps its own 45 minutes.
- **It works** when the example checks and the independent review pass on the combined patches and every chosen test passes on them. The last round's objective is the result: one patch set against the pinned commit, so the receipt and the draft pull request work as before. An earlier round is never a result.
- **Repository tests** (`hq-mac/suites.mjs`) come from a fixed list of scripts that need no network, database, secret or browser. `lib/living-map/hq-loop.ts` holds the same list. The script text is read from the pinned commit and must be plain `node` runs. A loop may not change tests, fixtures, anything under `scripts/`, test or build configuration, `package.json` or a lock file (`loop_scope`).
- **They execute code agents wrote**, so they run only under macOS `sandbox-exec`: no network, no program other than Node and the installed esbuild, writes only in a throwaway clone and a temporary home, none of the person's files readable, a bare environment, 10 minutes for each test. The app tries the sandbox before a plan is proposed and again before each run; if any wall does not hold, it refuses (`sandbox_unavailable`). It never runs them without it. The checkout's `node_modules` must match the pinned lock file (`loop_dependencies`): run `npm ci` in the app's checkout. The app installs nothing.
- **Without a chosen test** a loop is checked only by the example checks and the review. The plan, the Mac dialog and the job page say so.
- **It stops** when it passes, when its rounds or its time are used, when a round changes no patch and gets no further, when a reviewer asks for a founder's decision, on pause or cancel, when an agent is out of tokens, when HQ cannot be reached or the claim is lost, and when the Mac restarts (`interrupted`; it never resumes). Anything but a pass is a failed job with its reason: patches stay on the Mac and no pull request opens.
- **What HQ sees:** one `round` event for each round, and one before the first saying whether the tests already passed, on the job page under "Keeps going until it works". Usage adds up every round.

**Limits of this.** The tests run in the same process as the changed code, so code written to fool them could: a patch that ends the process is refused, and the reviewer reads every patch, but a pass is evidence, not proof. `sandbox-exec` is deprecated by Apple, though it still ships with macOS. The sandbox rules and the Swift dialog have not been run on a Mac yet.

## What HQ tells the planner

When a job from a note is queued, in HQ, in Slack or by a chat, HQ gathers what it knows about the job's map item and pins it as `packet.context` (`lib/living-map/hq-job-context.ts`). It never changes after that. A changed task in Slack is a new job and gets what HQ knows then.

- **What.** Up to 4 lines of what done means (the manifesto), 5 decisions, 3 open questions, 3 earlier finished or failed jobs, 3 lessons HQ learnt from earlier jobs ([hq-improve.md](hq-improve.md)), 2 shared Research entries and 1 shared saved chat; at most 260 characters each, 2,800 and 18 entries in all. An entry about the same item counts. One about another item needs two of the task's words. The closest are kept. Within a kind they are shown newest first with their date, and the planner is told that the later one counts when two disagree.
- **Who wrote it.** Every entry says so: a founder, an AI chat a founder saved, an AI's recap, an AI's summary of Slack, HQ's own lesson (an AI wrote it), or the manifesto (and that a draft one is not approved).
- **Never private recaps.** Both founders see every job, so only shared Research entries and shared chats are used. The founder who queued it is told how many of **their own** private ones looked related: in the answer to that request, or in Slack in a message only they see. The number is not stored, and the other founder's private ones are not counted for anybody. An entry shared when the job was queued stays in that job if it is made private later.
- **Screened.** An entry that looks like a password, key or private path is left out whole. E-mail addresses are replaced.
- **With a current Mac app every agent reads it** (next section). An older app gives it to the planner alone, as JSON marked as data. The Mac copies it word for word into the plan as `context`, so the digest both approvals cover includes it, and HQ refuses a plan whose copy differs.
- **Where a founder reads it.** In full under "What the planner was told" on the job page, in `hq_plan`, and in the Mac's dialog. Slack says how many entries there are and links to HQ.
- **Leaving it out.** Untick "Tell the planner what HQ knows" when queueing; in Slack write "without HQ context" in the task or a reply; in a chat ask for it (`hq_queue` with `context: "leave_out"`). Then `packet.context` is null.
- **Nothing found**, or left out: the prompt, the plan and the digest are what they were before this existed. Jobs already queued have no context and run as they are. An older Mac app plans without it and the job page says so.

## The notes every agent reads

Decided 24 December 2026, after a planning job repeated work of open pull requests and gave HQ steps it cannot do: it had not been told either. The planner, the builder and the reviewer now read the same notes. They are in the plan as `notes`, so a founder reads them before approving and the digest covers them.

- **Decisions with their details.** HQ pins the longer words saved with each chosen entry as `packet.details`: one string for each entry of `context.items`, empty where there are none, at most 640 characters each and 4,000 in all, screened like the rest. They sit beside `context` because an older app refuses an unknown shape there. A model's own detail beside a founder's `/hq` words is left out.
- **Open pull requests.** The Mac reads them once while planning, with the `gh` a person signed in. Those the goal names (`PR 189`, `#189`) come first, then those that share its words, with up to 600 characters of what they say; the rest keep a title. At most 30, and 5,000 characters. Links, mentions, addresses and long codes are taken out, and a pull request with private text loses its words. When GitHub cannot be read the plan says so and the job goes on.
- **What an HQ job cannot send**, in words (`cannotSend` in `hq-mac/deliver.mjs`). A test holds the words to the lists that enforce it.
- **Still no live access.** The agents have no network, no HQ and no GitHub. The notes are data: they cannot add to the task.
- **Never to an outside model.** A task built by the open model, in the cloud or on the Mac, gets no notes. Its reviewer does.
- `without HQ context` leaves out what HQ knows. The pull requests and the file rule stay.

**Documents are looked up.** For a document (`docs/**/*.md`, checked for form alone) the builder and the reviewer may search the whole checkout. A claim that something does not exist has to say where the writer looked, and the reviewer searches again for what the thing does, not only its name. Before the review the Mac lists steps (`- [ ]` or `1.`) that give an HQ job a file it cannot send, or name no file (`hqSteps`). A code review is as it was.

## A picture from Slack

`packet.picture` is `{ file }`, Slack's file id (`hq-slack.md`, "Pictures"). HQ gives such a job only to an app that says `pictures: true` when it claims; until one asks, the job stays queued and its page says why.

1. The Mac that holds the claim asks `POST /picture` with `{ goal, fence }`. HQ checks the device, the fence, the live lease and that the job has no plan yet, reads the file from Slack and answers `{ type, sha256, data }`. Nothing is written or logged. At most 3,000,000 bytes; for a larger original HQ takes Slack's own smaller copy.
2. The Mac checks the size, digest and first bytes again and writes the picture into the planning start's own throwaway folder. Codex gets it with `--image`. Claude Code opens it with its Read tool from the throwaway clone. **Gemini does not get pictures**: its CLI keeps a record of its chats that the app cannot switch off. If Gemini is the chosen planner, a verified Codex or Claude plans this job; if there is none it stops with `picture_planner`.
3. The answer must begin with one line saying what the planner saw. It goes into the plan as `picture: { file, saw }`, so founders read it before approving and the digest covers it. HQ refuses a plan without it. E-mail addresses and long numbers are taken out of that line.
4. The folder is deleted when planning ends, however it ends. If the app or the Mac stopped in the middle, it goes the next time the app starts.

The picture itself is not shown in HQ or the Mac's dialog. Builders and reviewers never get it.

## Following HQ's version

HQ deploys every merge to `main`, and a job is pinned to the commit HQ was running when it was queued. The Mac moves its checkout to that commit before it derives anything (`align()` in `hq-mac/worker.mjs`, `hq-mac/follow.mjs`), at the proposal and again after the founder's approval. Only commits already on `origin/main` are followed, and never over local changes or local-only commits. The digest, both approvals and every other check are unchanged.

Reason codes: `checkout_changed`, `baseline_not_on_main`, `update_failed`. `baseline_mismatch` remains for a Mac running an app from before this.

## When the reviewer still has points

A task gets one build and at most two corrections. What happens to points left after that depends on what the task writes.

- **Code stops.** Nothing is sent. The job is `failed` with `review_unresolved` (or `review_repeated` when a correction changed nothing the reviewer cared about), and its history holds the reviewer's summary.
- **A document arrives.** When every file of the task is a `.md` file under `docs/` and the check is `static`, the last version becomes the result with its points. The receipt says how many are open, the first line of the checks in Slack and HQ says so, and the draft pull request lists each one under **Still open from the review**. A founder decides, and merges or not.
- **The reviewer's bar for a document**: it contradicts the repository or the task, misses something the task asked for, would lead a reader to lose data, money or private details, or holds private details. More detail, more checks and better wording go in the summary of a pass.
- **Second and third reviews of a document** get the reviewer's own points from the round before, so it checks those instead of starting over. A code review never sees an earlier verdict.
- A reviewer that asks for a founder's decision (`review_decision`) and a builder that disputes the task (`builder_disputed`) stop either kind.

`run_incomplete` is left for a run that stopped for another reason, such as a shared check. Tests: `hq-mac/documents.test.mjs`.

## Part jobs

A plan too big for one job lives in `docs/plans/` as parts, each a list of small steps (`docs/plans/hq-sales.md`). A part job builds the next part and opens **one draft pull request**. Queue it with **Work → Plans → Build the next part**, or ask a connected chat (`hq_build_part`).

1. HQ's packet (`kind: "part"`) names only the plan file and the deployed commit. HQ hands it only to an app that says it builds parts.
2. The Mac reads the steps up to the next FOUNDER line, the files and the checks from the plan **at that commit**. No agent plans it. The proposed plan lists every step, so both approvals cover them. If a FOUNDER line comes first, the plan quotes it: approving also says that it is done, and the Mac ticks it.
3. A founder approves in HQ and a person confirms on the Mac. A part is always big: it never starts by itself.
4. In one throwaway clone the builder does one step at a time, each on top of the last. The Mac then checks the change itself: only allowed files, nothing private, and the plan's `mac-checks` inside the macOS sandbox. A failure goes back to the builder, three tries in all. The Mac ticks the step.
5. A step that does not pass ends the build. **The steps before it still become the draft**, and the next job starts from the first unticked step.
6. The other agent reviews the whole part once, with one round of corrections. What is still open is listed in the pull request.
7. The draft is merged on GitHub by a person. HQ does not offer Merge for it, because the Mac has not built the app.

With **Cursor builds** chosen under HQ job agents, Cursor does every step and the other agent starts at most twice.

**Which files.** Other jobs never send database, server or sensitively named files to GitHub. A part may, but only HQ's own: `app/internal/{control-room,communication-pilot}/`, `app/api/internal/hq-*/`, `lib/hq-*/`, `lib/{living-map,communication-pilot}/`, `lib/threadflo/routes.ts`, `middleware.ts`, HQ scripts and docs, and **new** `supabase/hq/NNN_*.sql` files. The list is fixed in `hq-mac/parts.mjs`; a plan can narrow it, never widen it. The merchant app, its migrations, packages, settings, CI and the Mac app stay out of reach. No SQL is ever run.

**Limits.** 8 steps, 4 hours, 20 minutes for each agent start. Two of the listed files, `middleware.ts` and `lib/threadflo/routes.ts`, are shared with the merchant app: read those changes with care.

**Needs on the Mac:** the current app (`install.sh`), packages that match the commit (`npm ci` in the HQ folder; the job stops with `loop_dependencies` otherwise), and `gh` signed in.

**Not included.** Usage per agent is not recorded for part jobs yet. Lint, the production build and the other repository tests are left to the pull request.

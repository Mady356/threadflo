# Engineering Control Plane, Phase 1

## Source and authority

This phase is isolated from operational release work. The authoritative pilot remained `621489132bd0aa7e1841e19a71ccb6779d9ecf2c`. Draft PR #69 remained at `840c16dc833ad0b23ad2335c10e10804bf58a751`. Draft PR #70 remained at `462c31ba7ae16f1e938b6f55265b2f52d6ea84a0` and supplies the exact base for this work. The runner uses the Living Map engineering context and the shared deterministic recovery contract. It uses the reviewed repository context of ENG-005. The diagnostic's own permissions remain read-only. The founder's Phase 1 request and a separately recorded local approval authorize the new fixture execution. The Threadflo Brain's engineering chapter and internal Living Map design direction keep product rules, evidence and release authority distinct. [Pilot](https://github.com/Mady356/threadflo/commit/621489132bd0aa7e1841e19a71ccb6779d9ecf2c) · [PR #69](https://github.com/Mady356/threadflo/pull/69) · [PR #70](https://github.com/Mady356/threadflo/pull/70) · [Phase 4 evidence](engineering-integration-readiness.md) · [Threadflo Brain engineering](https://docs.google.com/document/d/1Ac4df_gKVuB_nLcQtbIlLv1iwHM8i5XcG5MEvbXoGRI/edit)

## Codex integration choice

| Interface | Assessment |
| --- | --- |
| Non-interactive CLI | Selected. Installed `codex-cli 0.169.0-alpha.11.1` authenticated with the existing local ChatGPT login. `exec --json` supplies machine-readable lifecycle and usage events, `--output-schema` constrains the answer, and `exec resume` resumes the exact saved thread. Phase 1 owns the subprocess and uses POSIX signals for interruption. |
| Codex SDK | Provides structured events, schema-constrained turns and thread reuse for supported languages. Consider it when the client needs more than the current command, output schema and event decoder. It would add a runtime dependency to this prototype. |
| Codex app-server | Provides a supported protocol for thread start/resume, turn start/steer/interrupt, incremental events, approval requests and native goal management. A local stdio client is a candidate for interactive progress and exact protocol cancellation once compatibility and auth are independently validated. |
| Native Codex Goals | The installed feature is enabled and official clients attach a persistent goal to a thread. App-server can set, read or clear that state. The Threadflo goal remains the authority for immutable criteria, repository grants, independently observed verification and human approval. Native Goals could later reflect that state and must never confer Threadflo release permissions. |
| Existing desktop sessions | The documented app-server pattern can resume a compatible locally persisted thread by ID, subject to provider and authorization constraints. Phase 1 verified resuming its own CLI-created thread. It does not attach to open desktop chats or depend on private session files or UI automation. |

[CLI execution](https://learn.chatgpt.com/docs/non-interactive-mode) · [Codex SDK](https://learn.chatgpt.com/docs/codex-sdk) · [App-server protocol](https://learn.chatgpt.com/docs/app-server) · [Native Goals](https://learn.chatgpt.com/docs/long-running-work) · [Authentication](https://learn.chatgpt.com/docs/auth) · [Sandbox and approvals](https://learn.chatgpt.com/docs/agent-approvals-security)

The local CLI uses the operator's existing supported login and its account/workspace model availability and usage limits. Environment forwarding excludes API keys, provider and database credentials, and custom proxy variables. Application code and the durable ledger carry no Codex credential. A failed/unsupported CLI flag, revoked login, rate limit, provider mismatch or unavailable transport stops execution for the operator. This pass did not establish a service-account or hosted usage policy.

## Execution design and contracts

| Record | Authority and identity |
| --- | --- |
| Goal | Caller-supplied ID and canonical digest over objective, rationale, approved requirements, measurable criteria, invariants, source and SHA, written path, context task, environment/tools, dependencies/priority, verifier, limits, approval requirements and stop conditions. Repeated submission of the same ID and digest is idempotent. The only reviewed Phase 1 profile is the synthetic recovery fixture. |
| Task | One fixed existing engineering context task and one exact repository path. The active path claim is serialized in SQLite. The existing coordination policy remains the source for future overlapping path trees, assumptions and reviewed dependencies. Nonempty dependencies and scheduling priority are reserved in this phase. |
| Execution attempt | Once-per-claim increasing fence, per-goal ordered attempt, runner and child ownership, reserved usage and observed outcome. A superseded fence cannot record evidence or completion. |
| Agent session | Only the runner's own Codex thread, recorded before continuation. Pausing or recovering a lost runner reuses the saved thread after ownership checks. |
| Evidence | Persisted verifier result and fixture digest per attempt. The verifier loads the pinned recovery assertion and compares every outcome plus exact coverage. A model response cannot record a pass. |
| Artifact | Successful attempt's private, immutable patch path and SHA-256. `git apply --check` verifies it against the approved checkout. The model cannot write the patch or choose its destination. |
| Approval | Local operator records a reviewed reference bound to the full goal digest before dispatch. An artifact for publication needs a separate founder decision. Phase 1 treats the workstation user as the operator and does not implement multi-user signing. |

Lifecycle begins with `awaiting_approval`, then `queued`, `planning`, `executing` and `verifying`. A failed criterion feeds a targeted correction into the same session. Passing evidence and the artifact commit together in SQLite as `completed`. Budget exhaustion or unchanged failed coverage stops as `blocked`. Invalid proposals or failed verification infrastructure can end as `failed`. `pause` retains a resumable local checkpoint, and `cancel` prevents later completion. A startup or transport interruption pauses the goal. A crash recovery checks that the recorded owner and child have exited before advancing the fence. It keeps an uncertain turn's usage reservation. The local SQLite ledger and patch directory are the run's durable record. No hosted scheduler, database schema or signal refresh was added.

### Work and evidence boundaries

1. The controller verifies Git origin, exact baseline object, clean detached worktree and existing engineering context at that revision. Git checkout hooks are disabled for this workflow. The caller supplies the authorized local clone and its already installed locked dependencies.
2. Codex runs in a different, empty private directory with read-only sandbox, no escalation, no shell, no apps, no plugins, no MCP configuration and no web. The controller submits the goal, scoped repository-derived invariants and previous deterministic verification feedback. It disables automatic project instruction discovery and stops before launching if the local Codex account has nonempty or redirected global instruction files. The connector parses supported event types and terminates on tool activity or unexpected protocol input. Private source, raw prompts, credentials and raw transcripts are outside the exported run evidence. Standard local Codex session retention still applies.
3. Codex proposes a compact plan and typed fixture values. The controller validates the data, exercises the existing assertion with accepted and rejected outcomes, checks exact coverage and prepares one patch. It executes no model-written code. The final application of the patch for review is a separate operator action.
4. The sample has a three-turn, five-minute total deadline, a 90-second turn timeout and a 150,000 reported-token ceiling checked before further dispatch and before accepting completion. It reserves 45,000 reported tokens per attempt, and retains the reserve for an interrupted attempt. A server can exceed a local reservation during a turn. These controls are execution budgets, with no claim about provider billing caps.

The security control here is the deliberately narrow, tool-disabled model profile, plus trusted local Git and verification. It is not a general isolation boundary for executing model-generated commands. The signed-in CLI itself uses its ordinary OpenAI transport and account credential store. The controller adds no host-wide destination firewall. Before widening to code or shell, separately enforce filesystem and outbound network policy in an isolated runner, test it independently, and define the corresponding approval controls. Production credentials, live merchant data, provider access, merging, deployment, business writes, hosted migrations and policy edits are outside the local profile.

## Reproduce

Prerequisites are Node 22 with `node:sqlite` and TypeScript stripping, a supported signed-in local Codex CLI without ambient global instruction content, a POSIX workstation and a trusted Threadflo checkout with the baseline object and its installed dependencies. The known-good host in this pass was macOS with Node 22.22.0. These commands run from the Phase 1 checkout.

```sh
phase1_state=$(mktemp -d /private/tmp/threadflo-phase1.XXXXXX)
phase1_digest=$(node scripts/engineering-control-plane/run.mjs "$phase1_state" submit scripts/engineering-control-plane/demo-goal.json)
node scripts/engineering-control-plane/run.mjs "$phase1_state" approve recovery-negative-controls "$phase1_digest" "Approved local fixture exercise"
node scripts/engineering-control-plane/run.mjs "$phase1_state" run recovery-negative-controls "$PWD" --exercise-repair
node --test scripts/engineering-control-plane/control-plane.test.mjs
```

`--exercise-repair` removes one case from the first model proposal only in the disposable demonstration. It leaves the fixed verifier and the exact approved coverage intact. Omit it for ordinary verification. From another terminal, use `status`, `pause`, or `cancel` with the same state directory and goal ID. After a crash, use `recover` after the prior child exits, then use `run` to resume a paused goal. Check the reported artifact digest before applying a result to a clean review checkout. The shell commands above use a macOS temporary path. Linux callers can use a dedicated private temporary directory on their host.

## Demonstration result

The real CLI produced two turns in one session. The controller removed the duplicate-delivery negative case from the first proposal, and the independent verifier identified the missing case after checking the other three. The next Codex turn restored it. The verifier observed all four expected outcomes against the pinned conformance code, and Git accepted the patch on the approved baseline. The recorded run took 17.6 seconds and reported 36,773 input and output tokens in total. The committed regression fixture matches the verified patch. [Run evidence](engineering-control-plane-phase1-evidence.json) · [Fixture](../../scripts/fixtures/recovery-conformance-cases.json)

Local negative controls verified that the real tool-disabled Codex session could not read an unrelated synthetic marker. Separate deterministic tests exercised cancellation of a real local child process, conflicting ownership across two database connections, restart and stale-fence handling, exact-digest approval and rejection of forbidden tool events and unexpected proposal fields. The existing Living Map engineering and Control Room API suites passed. These controls cover the local profile and its tested adapter version.

### Review replay

The December 5 review replay used Node 22.22.0 and Codex CLI 0.169.0-alpha.11.1. It created one session, recorded a deliberate verification failure after three cases, resumed that session, verified all four cases, and completed in 18.043 seconds. Codex reported 36,143 input and 647 output tokens, totaling 36,790. Dollar cost was unavailable through the signed-in ChatGPT CLI. The replay patch matched the recorded SHA-256 and passed a separate `git apply --check` on the pinned checkout. The sanitized replay uses a placeholder for the native session ID. [Replay events and usage](engineering-control-plane-phase1-evidence.json)

| Test command | Review result |
| --- | --- |
| `node --disable-warning=ExperimentalWarning --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test scripts/engineering-control-plane/control-plane.test.mjs` | 4 passed. Exercises the profile and output boundaries, fixture verifier, SQLite reopen and conflicting claims, and process interruption. |
| `node --import tsx scripts/living-map-engineering-tests.ts` | All 7 check groups passed. |
| `npm run test:control-room` | All 3 check groups passed. |
| `git diff --check 462c31ba` | Passed. |

The replay uses a real model and a deterministic verifier. The dropped case was injected by the demonstration, and the interruption and restart cases in the test suite use a controlled child or an exited process fixture. The result is ready for an independent human reviewer. A founder-facing HTTP write path, web identity at the approval boundary, and a supervised worker remain design work. The current operator can run the CLI, inspect status and retrieve the verified patch locally.

## Control Room extension proposal

Keep the existing System Overview, Findings, Capabilities, Release and Investigations views. A proposed **Engineering Goals** entry would open a list and a focused evidence inspector in the established Control Room layout. This is a design and interaction contract for a later phase.

| Work area | Operator view and interaction |
| --- | --- |
| Goals and dependencies | Show title, owner, exact scope/SHA, priority, acceptance criteria, limits and dependency status. An immutable approved revision remains visible beside any later draft. Selecting a dependency opens its accepted evidence or blocking owner. |
| Active runs | Show goal state, latest attempt, current activity, remaining budgets, proposed path and last observed time. The read model consumes allowed lifecycle events by cursor. If disconnected, label the last event as stale and expose reconnect/refresh. This phase keeps the existing frontend on manual refresh. |
| Run and session inspector | Show a run's scoped session ID, attempt history, interruption and resume evidence. Show reviewed evidence summaries by default. A future local-session link depends on independently verified origin and access. Raw transcript and provider credential access stay outside the dashboard. |
| Proposed changes and checks | Show source SHA, patch digest, file list, exit/result by criterion, coverage limits and verification timestamps. Link reviewed test or benchmark artifacts with their scope. Passing checks from another revision stay explicitly historical. A failed criterion remains visible on subsequent attempts. |
| Approval queue | Show the exact goal or artifact digest, scope and evidence to approve, and the requesting and reviewing operators. Approval must validate a fresh revision and authority server-side. Approving engineering work and approving publication are different actions. |
| Pause, resume and cancel | Actions require an authenticated operator, the expected state/fence and an idempotency key. Show pending control while the child exits. Resume only offers the previously approved scope. Cancellation is terminal, with a reference to any prior retained evidence. |
| Completed objectives and lessons | Show the signed-off objective, exact passing evidence, artifact revision and unresolved risks. Lessons are reviewed notes with their source and date. |

Proposed read payloads are goal summary, attempt history, session summary, event cursor, evidence, artifact metadata, approval and dependency status. Proposed commands are approve, pause, resume and cancel, each bound to goal revision and current execution fence. The runner interface would accept typed work records under server-side authorization. It would never accept a shell command, provider token, or free-form capability grant from the browser.

Next-stage decisions are whether to approve a second fixture-only profile, whether to prototype local app-server interruption and sanitized progress projection, and which separately reviewed isolation and authorization guarantees are required before running generated code. The prototype's single local approval and state directory are sufficient for the supplied milestone walk-through. A multi-user UI requires durable authenticated attribution and active-run enforcement across runner instances.

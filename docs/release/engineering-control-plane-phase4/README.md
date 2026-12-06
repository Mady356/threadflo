# Engineering Control Plane · Phase 4

Phase 4 continues from [draft PR #73](https://github.com/Mady356/threadflo/pull/73) at `77841d9986dd56059e0bd95b0d15cd5a735fd21d`. The isolated integration commit is `0a76b24af49cefb262a228d43ee9ea1d6a0ea3a8`. It applies the four previously verified patches without refreshing or replacing their original evidence.

| Integrated patch | Independent review |
| --- | --- |
| Phase 2 evidence timestamps | Rejects ambiguous time zones and impossible calendar dates. Existing observation and history consumers emit timezone-qualified ISO timestamps. |
| Phase 2 task cycles | Reports every member of a strongly connected component, includes self-loops, handles missing dependencies and preserves sorted output. |
| Phase 3 failure rates | Rejects non-finite and out-of-range values and retains the small-positive and ordinary precision rules. |
| Phase 3 release evidence state | Requires valid build and evidence SHAs and preserves distinct outcomes for different, unverified and exact revisions. The helper's type import is erased at runtime. |

The four patches applied cleanly in sequence. The integrated source passed `test:engineering-context`, `test:control-room`, `test:living-map`, `test:living-map-metric-reads` and TypeScript checking.

## Execution and authority

The founder opens **Control Room → Engineering Goals**, enters a natural-language objective and starts read-only discovery. Codex uses scoped repository search and source reads over the pinned integration revision. The plan includes tasks and their dependencies, exact read and write paths, acceptance, regression checks, affected systems, risks and resource requirements. The founder may revise the objective and have discovery run again, or authorize the exact contract digest. Later instructions can guide implementation within that authority.

The shared SQLite ledger owns goal status, approval, evidence, attempt fencing, usage reservations, and artifacts. The consolidated worker dispatches existing restricted, Phase 3 policy and workspace goals. Each approved workspace task has a dependency gate, an enforced write scope and a source-digest handoff. Read/write leases conflict at the file or directory boundary. The local supervisor schedules by priority with two active slots. A cancelled or interrupted attempt cannot complete through a stale fence. Recovery confirms the prior owner and its containers have stopped and requires explicit resume. A task interrupted during an app-server turn restarts from the last committed handoff.

The Codex app-server uses the existing local sign-in over stdio and declares only client-owned workspace tools, with native environments disabled. Discovery gets read tools. Implementation can also edit exact approved lines and run named repository commands. The native app-server shell, browser, hooks, plugins, hosted tools and provider actions are disabled. Each turn is ephemeral. The ledger preserves observed usage and stage events without recording native session IDs in the UI. [Codex app-server and dynamic tools](https://learn.chatgpt.com/docs/app-server#dynamic-tool-calls-experimental)

Repository commands execute as UID 65534 in disposable Docker containers with an offline network namespace, read-only root and inputs, no Docker socket or credentials, and a writable temporary workspace. The controller produces the source archive from the pinned Git object and the overlay from approved edits. It installs no packages during execution. The workspace image copies only installed dependencies and their lock from the reviewed local dependency image into the pinned Node image. Startup probes test host readability, egress, filesystem writes, credentials and the cleanup boundary. Candidate tool output is advisory. The final checks run again on the exact candidate overlay with the trusted command and dependency files held outside write scope.

TypeScript, ESLint and Control Room checks are mandatory. Living Map, metrics and a production build can be attached to an approved contract. Agent-authored tests are advisory and independently reviewed. The verifier and reviewer record the exact candidate digest. A second Codex session reviews significant changes and can require a founder decision. A failing check returns the outcome to the next bounded attempt. A verified patch can be previewed and separately authorized for preparation of a local review branch.

## Founder operating instructions

Use Node 22.22.0, the tested Codex CLI app-server, Docker Desktop and the reviewed Linux dependency image from the acceptance rehearsal. Use the existing local founder configuration in [Phase 2](../../architecture/engineering-control-plane-phase2.md#run-locally), with loopback auth and a dedicated private ledger outside every checkout.

```sh
THREADFLO_ENGINEERING_NATIVE_IMAGE="$(node scripts/engineering-control-plane/phase4/prepare-image.mjs)"
export THREADFLO_ENGINEERING_NATIVE_IMAGE
node scripts/engineering-control-plane/phase4/worker.mjs "$PWD" "$THREADFLO_ENGINEERING_STATE_DIR"
```

Submit the objective, review the displayed paths and checks, then approve the exact contract. Observe blocked work, task handoffs, named checks and review findings. Resolve a human-review decision against the displayed patch digest. After verification, authorize a local review branch separately. The receipt identifies the baseline, exact candidate commit, tree, paths and patch digest. The restricted profiles and prior policy history are available in the workspace navigation.

## Limits and publication

The runnable policy covers internal Control Room and Living Map source plus isolated regression fixtures. Broader paths, dependency changes, live providers, hosted migrations and merchant records require separate authority. The Brain context is a reviewed policy excerpt alongside a pinned Living Map snapshot. The Linux workspace has no approved browser image. Browser acceptance of the founder UI uses a separate synthetic local application and auth gateway. The live Codex protocol is experimental in the pinned CLI version.

The application has no separately provisioned GitHub publishing credential. The delivery adapter prepares a local review branch only. It verifies the approved repository, base, exact artifact, approved scope, candidate tree and trusted acceptance record. To enable remote publication, provision an independent credential and enforce a verified destination-specific no-deployment policy before any external ref is created. CI for this draft is credential-free and separate from goal delivery. Candidate-authored tests supplement independent regression checks. Interactive or security-sensitive behavior still requires purpose-built trusted acceptance and review.

## Verification commands and observed recovery

```sh
node --disable-warning=ExperimentalWarning --test scripts/engineering-control-plane/control-plane.test.mjs scripts/engineering-control-plane/phase2/phase2.test.mjs scripts/engineering-control-plane/phase3/phase3.test.mjs scripts/engineering-control-plane/phase4/phase4.test.mjs
node --disable-warning=ExperimentalWarning scripts/engineering-control-plane/phase2/isolation-check.mjs "$PWD"
node --disable-warning=ExperimentalWarning scripts/engineering-control-plane/phase3/isolation-check.mjs
npm run test:engineering-context
npm run test:control-room
npm run test:living-map
npm run test:living-map-metric-reads
./node_modules/.bin/tsc --noEmit --incremental false
./node_modules/.bin/next build
```

The local production build used the synthetic loopback fixture and retained existing lint warnings. The browser checked founder intake, exact contract approval, scope conflicts, pause and resume, mobile layout, ordinary-operator rejection and wrong-origin rejection.

The initial discovery run hit its per-turn token cap, and the supervisor was restarted. Batching related file reads let both goals propose valid contracts within the same cap. TypeScript's default Linux heap was insufficient. The supervisor now serializes TypeScript and production builds and gives those checks an explicit bounded memory budget. The readiness goal resumed from both saved handoffs under the same approved contract. The app-server review stopped at the tool gate, and the tool-disabled Codex CLI sessions returned no usable review verdict. The worker preserved the passing evidence and placed both exact artifacts in human review. The founder explicitly approved both digests before local delivery.

The [independently authored readiness witness](readiness-witness.ts) was copied into the offline verifier separately from the model's produced test. It failed against the pinned baseline and passed against the exact generated readiness source. Its cases cover a cycle through an unselected task, a self-cycle, an accepted handoff lacking review evidence, a ready task, and selection-order invariance.

## Live engineering and local delivery

Both goals were submitted as natural-language objectives through the local Control Room. Codex searched the pinned snapshot, proposed two dependent tasks per goal, made actual scoped edits and ran repository commands through the offline workspace. The controller independently reran TypeScript, ESLint, Control Room and Living Map checks on each exact candidate, plus the candidate-authored regression. Both check sets passed.

The second goal displayed a write-scope conflict on `lib/living-map/engineering-coordination.ts` while the first held its lease. It claimed that path after release. Each goal retained both task handoffs when the supervisor restarted. The branches deliberately share the original base and remain separate for review.

| Goal | Passing checks | Reported tokens | Wall time through local delivery | Local candidate |
| --- | ---: | ---: | ---: | --- |
| Explain ready and blocked Living Map tasks | 5 of 5 | 477,669 | 23m 45s | `3a9f61f8bb7eb8eb0ee523c489c196249f520c86` |
| Stabilize the order of overlapping ownership rows | 5 of 5 | 447,466 | 23m 19s | `48497feb54b640f6596c145c35462f0987b24600` |

Wall time includes queueing, approvals, paused verification and human review. Reported tokens include recorded unsuccessful attempts. The CLI did not report currency cost. After explicit founder approval the local delivery adapter checked the source, artifact digest and candidate tree. Both local commits have the pinned integration commit as their only parent. [Sanitized execution evidence](execution.json) · [Readiness patch](readiness.patch) · [Conflict-order patch](conflictOrder.patch)

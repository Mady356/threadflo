# Engineering Control Plane · Phase 2

## Scope and review

Phase 2 starts from [draft PR #71](https://github.com/Mady356/threadflo/pull/71) at `693b050819728e01d9e97886d6d150848cfce6fd`. The existing fixture CLI remains available. The new profile supports founder-written objectives and notes within one of two reviewed source scopes, a frozen function signature, fixed behavioral criteria, and bounded execution. The demonstration patches are review artifacts and are separate from the application changes in this draft. The pilot release, merchant operations and hosted settings stay outside this workflow.

The Phase 1 review found that attempt ownership was checked at the goal level, a reported usage event could precede the durable accounting update, and a terminated CLI could close its pipes while children in its process group were still alive. The common ledger now checks the attempt's goal, fence and state before progress or evidence, retains the larger of reserved and observed usage until a turn settles, and finishes termination of the spawned process group. The supervised worker inspects the prior runner and Codex child before recovery. It confirms removal of only the prior attempt's labeled verification containers before moving an interrupted goal to paused. A user can then resume the approved revision. PID reuse conservatively delays recovery, rather than giving the worker permission to signal an unrelated process.

## Code-writing and verification boundary

Codex stays in the supported, tool-disabled read-only CLI profile with its native sign-in. The host supplies approved source from the exact Git object and a small fixed context packet. The Codex response contains a TypeScript function implementation. The controller parses it as source, accepts a single exported function with the original signature, preserves everything outside that slot, and produces an independently inspected, one-file unified diff. The worker checks that the diff applies to the frozen source in a private scratch directory.

Actual candidate code executes in a dedicated disposable Docker container. The installer/operator supplies the trusted host dependencies and the pinned local Node 22.22.0 image by digest. The worker launches Docker over a local Unix socket with an empty client config and a minimal environment. The container receives the candidate and only the required files read from the approved revision. The mount and container root are read-only, the verifier runs as UID 65534 with capabilities removed, and networking is set to `none`. The Node process also has read permission limited to `/input`. A container watchdog, process and memory limits, and separately fenced cleanup bound the work if the worker is interrupted. The startup probe must pass before the worker claims goals. [Docker container configuration](https://docs.docker.com/engine/containers/run/) · [Docker isolated network](https://docs.docker.com/engine/network/drivers/none/) · [Codex non-interactive execution](https://learn.chatgpt.com/docs/non-interactive-mode)

The host verifier sends inputs and compares returned results with its independently held expectations. Candidate code cannot change the check list or expected values, write the driver, or select a shell or test command. A candidate that errors or provides unusable output cannot pass. Each revision includes the mandatory checks and usage limits. Founder notes describe intent within that scope. They do not add a new individually verifiable contract. The loop records the baseline before making changes, publishes each appropriate failure, carries current source and remaining criteria into the same Codex thread, and stops on verified success, unchanged source, cancellation, or budget. The artifact and its SHA-256 are committed in the same durable transaction as passing evidence and rechecked when retrieved.

Docker Desktop and its configured local daemon remain trusted. The worker profile provides mediated source writes, and deliberately excludes unrestricted shell, filesystem, network, and repository access for the model. It does not claim protection against a compromised workstation administrator or kernel. Before enabling additional code surfaces or arbitrary test execution, approve the exact paths and checks, and verify the new sandbox boundary.

## Run locally

Use Node 22.22.0, the approved local Docker image, the existing local Codex login, and the existing local Threadflo authentication flow. Supply a non-production authentication fixture or approved local Supabase settings. Use an absolute, private state directory outside Git worktrees.

For the Control Room server, set `SATVASEEKR_APP_ENV=development`, `THREADFLO_ENGINEERING_ORIGIN=http://127.0.0.1:<port>`, `THREADFLO_ENGINEERING_STATE_DIR` and `THREADFLO_ENGINEERING_FOUNDER_IDS`. The same account must already be in `THREADFLO_OPERATOR_USER_IDS`. Bind Next to `127.0.0.1` at the configured port. A hosted Vercel process does not serve the Goals API or page. Give the worker the same state directory and the authorized local checkout.

```sh
node scripts/engineering-control-plane/phase2/worker.mjs "$THREADFLO_ENGINEERING_STATE_DIR" "$PWD"
```

Open **Control Room → Engineering Goals**. Create a draft, inspect its exact profile and baseline, approve the displayed digest, and start it. The worker claims approved jobs. The workspace projects only selected event fields, check verdicts and usage. It refreshes active goals locally and supports manual reconnect, pause, resume, cancellation, patch preview and a digest-checked download. Its commands use the founder session, an exact revision/digest/fence, same-origin checks, and a durable idempotency entry. Approval of the implementation artifact for integration and all deployment decisions remain separate.

## Verification scope

The timestamp goal corrects runtime interpretation of ambiguous local dates and impossible calendar dates in the internal evidence display. The task-cycle goal corrects missing cycle members in engineering diagnostics. They use different source paths. Neither patch is automatically applied to a product branch. For the correction replay, the first timestamp proposal was limited to adding lexical validation. The unchanged verifier still checked the known calendar defect. No case was removed and no assertion was changed.

Local negative tests cover stale approvals and attempts, duplicate commands and claims, conflicting ownership, retained usage on restart, and rejected attempts to supply verifier overrides, another writable path, or out-of-scope source. The isolated probe checks the real combined filesystem/network boundary. Browser acceptance uses synthetic authenticated identities on loopback, including a regular operator who cannot execute goals. The demonstrations use actual Codex responses and actual tests. The process interruption unit test uses a controlled subprocess rather than a live Codex network fault.

### Observed results

| Founder objective | Baseline and correction | Result |
| --- | --- | --- |
| Reliable evidence timestamps | The baseline failed lexical and calendar validation. The first Codex source edit fixed lexical input but the calendar group remained red. The same Codex session resumed with that result and corrected calendar handling. | 14 cases passed. 32.371 s and 41,930 reported tokens. [Verified patch](evidence/engineering-control-plane-phase2/evidence-time.patch) |
| Complete task-cycle reporting | The original implementation reported the wrong cycle memberships. One real Codex edit implemented complete cycle membership and passed every frozen group. | 15 cases passed. 20.396 s and 13,314 reported tokens. [Verified patch](evidence/engineering-control-plane-phase2/task-cycles.patch) |

Both goals were drafted, approved and started from the local browser. Both returned downloadable patches with a verified digest and correct baseline application. Browser refresh recovered after an induced connection interruption. Desktop and 390-pixel layouts were checked. The native signed-in Codex CLI reported token usage. Dollar cost was unavailable. [Sanitized execution and isolation evidence](evidence/engineering-control-plane-phase2/results.json)

Independent review commands from the repository root:

```sh
node --disable-warning=ExperimentalWarning --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test scripts/engineering-control-plane/control-plane.test.mjs scripts/engineering-control-plane/phase2/phase2.test.mjs
node --disable-warning=ExperimentalWarning scripts/engineering-control-plane/phase2/isolation-check.mjs "$PWD"
node --import tsx scripts/living-map-engineering-tests.ts
npm run test:control-room
git apply --check docs/architecture/evidence/engineering-control-plane-phase2/evidence-time.patch docs/architecture/evidence/engineering-control-plane-phase2/task-cycles.patch
```

The eight control-plane tests, container isolation probe, both red baseline witnesses, existing engineering and Control Room suites, production build, and both artifact application checks passed locally. A separate restart test seeded an exited owner and launched the real supervised worker. The worker paused the abandoned attempt, retained its 60,000 reported-token usage and rejected stale-writer progress. Cancellation then transitioned that fixture to terminal state.

The first follow-up should be to independently review the two generated patches and the local configuration before authorizing additional source scopes. The current profiles verify selected behaviors on one function each, so their evidence is scoped to those checks. A broader authorization boundary requires separate verification of any added source paths, dependencies or individual test commands.

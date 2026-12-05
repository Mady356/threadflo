# Engineering control plane · Phase 3

This draft continues from PR #72 at `ff62d198c65e90cf2e84d602ef271cbf8523f045`. It adds reusable policy goals to the local Control Room. The evidence patches in this directory are founder-review artifacts. Applying them is a separate decision. The restricted Phase 2 profiles remain available.

## Phase 2 closure

| Artifact | Independent review | Recommendation |
| --- | --- | --- |
| Evidence timestamps | The formatter rejects ambiguous local times and impossible calendar dates while retaining valid timezone-qualified timestamps. Current Control Room observations and goal history supply ISO strings. The timezone and calendar checks still trigger on the original pinned source. | Approve as a separate internal patch after reviewing any legacy inputs that do not serialize timestamps as ISO. |
| Task cycles | The two iterative passes identify every member of a strongly connected component, including self-loops. Missing task IDs are ignored and output stays sorted. The broader Living Map engineering and context suites pass with both patches applied in a detached checkout. | Approve as a separate internal patch. The result is diagnostic evidence and does not affect merchant jobs. |

The Phase 2 verifier previously loaded generated code in the verifier's JavaScript environment. It now runs each call in a separate VM realm inside the offline Docker container. Trusted code owns the input, output stream and checks. Live Docker tests covered reassignment of verifier globals, persistence between cases, denied external imports and forged result envelopes. Existing tests also cover process-group termination, stale ownership, cancellation, usage reservation and artifact readback.

## Policy and workflow

Five versioned policies support read-only investigation, defect repair, isolated regression module development, internal tools and bounded performance work. A goal pins the repository revision, authorized input paths, objective, immutable fixture cases and limits. Discovery receives the pinned Git blobs, a reviewed Threadflo Brain excerpt and the pinned Living Map source entry. It independently runs baseline checks and produces a plan. The founder authorizes writes by accepting its exact digest. The digest binds the goal requirements, discovery plan and snapshot. Advisory founder notes are delivered on subsequent turns without changing authority or acceptance. A scope change requires a new goal.

The CLI uses the existing signed-in Codex transport and structured JSONL protocol. The SDK and app-server can support more granular sessions and approval UI. Neither would by itself enforce this repository's test boundary. The host launches Codex with tools and project instructions disabled and feeds the authorized excerpts and profile as data. Codex can propose replacements for several approved files. The controller creates the unified diff and proves it applies to a private snapshot with byte-for-byte readback. Its architectural checks, behavioral fixtures and Control Room smoke cases run separately. Controlled verification failure feeds case verdicts back into the same implementation session. Repeated failures with the same artifact, unauthorized behavior, cancellation and budget exhaustion stop work. Significant changes use a separate read-only Codex review session. A review that calls for a human decision leaves the goal in human review with a digest-checked proposal. [Codex non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode) · [Codex app-server](https://learn.chatgpt.com/docs/app-server)

The candidate receives only compiled, approved TypeScript or JavaScript module content and case inputs. The preexisting locked TypeScript dependency is trusted preparation. The controller requires an already-prepared Node 22.22.0 Docker image pinned by digest and does not pull dependencies. The verifier container has no network, credentials, writable root or socket. The only mount contains the read-only test driver. Node VM contexts separate the candidate from driver globals, and Docker provides the OS boundary. Host-side expectations never enter the candidate process. Docker Desktop, the local controller and its installed dependencies are trusted. [Node VM](https://nodejs.org/api/vm.html) · [Docker network isolation](https://docs.docker.com/engine/network/drivers/none/)

SQLite keeps the approved snapshot reference, attempt history, active-owner fences, reported usage, state transitions and exact artifact. Cancellation checks the fence before committing completion. Restart requires the prior owner and tracked Codex child to be gone and removal of the prior attempt's labeled container. The next owner starts only after founder resume. Interrupted attempts keep their reserved or observed usage, whichever is higher. No raw session identifiers, local paths or prompts are shown in the UI or included in the evidence bundle.

### Run locally

Use the [Phase 2 local configuration](../../architecture/engineering-control-plane-phase2.md#run-locally), with an authorized local founder, a dedicated private state directory and the pinned Docker image already present.

```sh
node scripts/engineering-control-plane/phase3/worker.mjs "$PWD" "$THREADFLO_ENGINEERING_STATE_DIR"
```

Open **Control Room → Engineering Goals → Policy goals**. Enter the objective, policy, allowed read paths and JSON acceptance cases. Cases contain a file, export name, argument array and expected value. Review discovery, then approve the exact proposed scope. The restricted goals remain available through their existing workspace. Progress refreshes only for an active, visible local policy goal. Patch preview and downloads return integrity-checked bytes along with the source revision.

## Live execution evidence

The local signed-in Codex CLI ran genuine discovery and implementation for both goals. Each implementation targeted the complete approved objective on its first attempt. The initial discovery attempts were rejected before any write when the prompt led Codex to return an empty plan. The clarified prompt led to the revised runs below. Timings show discovery and post-approval execution separately. Dollar cost was unavailable.

| Goal | Baseline failures | Final checks | Discovery / approved execution | Codex input / output |
| --- | ---: | ---: | ---: | ---: |
| Impossible workflow failure rates | 2 of 8 | 8 of 8 | 10.688 s / 30.973 s | 27,306 / 1,626 |
| Typed release evidence state | 6 of 10 | 10 of 10 | 23.476 s / 54.690 s | 42,445 / 2,769 |

The feature changed two approved files. It received a ready recommendation from a separate real Codex session and its approval was exercised in the local founder browser. Both final artifacts are independently verifiable. [Exact input specifications](goals.json) · [Sanitized execution evidence](execution.json) · [Defect patch](defect.patch) · [Feature patch](feature.patch)

## Publication contract

A future publisher must run separately from the model, controller and candidate process. It accepts only an explicit founder authorization for the exact repository, source commit, verified patch hash, destination base and one new isolated branch. Before creating a draft it reloads the immutable evidence, verifies the artifact hash and application against the pinned source in a clean checkout, checks that the approved base still resolves to that revision, and verifies suppression of deployment and hosted operations. A change in any input invalidates approval. Keep the authorization, resulting branch and draft PR head in an auditable receipt. A repeat may return the existing matching draft. A branch or PR that differs from the authorized revision must fail closed.

Use a separate, narrowly scoped publishing credential and an operation allowlist for the single new ref and draft creation. The implementation agent has no publication authority. The publisher has no merge, configuration, secret or deployment operation. A repository whose hosting or Actions automation can react to the new ref needs an independently verified no-deploy rule before issuance. This draft records the contract and uses a manually authorized publication of the Phase 3 work itself.

## Boundaries still to prove

This implementation mediates snapshot reads, source changes and isolated synchronous module checks. The native Codex shell, arbitrary dependency installation, arbitrary repository test commands and broader workspace access remain disabled. A wider tool-enabled runner needs a proven isolated path to the model transport, credential separation, confined dependency preparation and test egress before it can be enabled. The pinned reviewed Brain excerpt has no live freshness guarantee. An independent model review supplements test evidence and requires human judgment before integrating any generated patch. Managed performance, cross-module authorization and production readiness require their own evidence at the relevant revision.

## Independent verification and browser acceptance

The local browser used a synthetic identity and gateway. Founder scope approval, separate review, patch preview and a hash-checked download passed. The cross-origin request returned 403 and an ordinary operator received 404. A separate read-only goal entered in the browser reached completion with empty write scope and no artifact. The desktop and 390-pixel layouts were checked with the patch open. The mobile test first exposed an oversized grid column, and passed after bounding the patch preview.

The Docker correction fixture uses a deterministic synthetic model adapter and real controller and verifier. It failed one frozen case, received that exact case verdict on the next turn in the same implementation session, and succeeded with the original manifest. This is separate from the live Codex goals, which both passed on their first implementation. The existing cancellation test uses a controlled subprocess. The dead-owner recovery test uses a seeded owner and mocked Docker removal. Real Docker recovery boundaries are also exercised by the cleanup and isolation probes.

Run from the repository root with Node 22.22.0 and the existing locked dependencies.

```sh
node --disable-warning=ExperimentalWarning --test scripts/engineering-control-plane/control-plane.test.mjs scripts/engineering-control-plane/phase2/phase2.test.mjs scripts/engineering-control-plane/phase3/phase3.test.mjs
node --disable-warning=ExperimentalWarning scripts/engineering-control-plane/phase2/isolation-check.mjs "$PWD"
node --disable-warning=ExperimentalWarning scripts/engineering-control-plane/phase3/isolation-check.mjs
npm run test:engineering-context
npm run test:control-room
npm run test:living-map
npm run test:living-map-metric-reads
./node_modules/.bin/tsc --noEmit --incremental false
./node_modules/.bin/next build
git apply --check docs/architecture/evidence/engineering-control-plane-phase2/evidence-time.patch docs/architecture/evidence/engineering-control-plane-phase2/task-cycles.patch
git apply --check docs/release/engineering-control-plane-phase3/defect.patch docs/release/engineering-control-plane-phase3/feature.patch
```

The 12 control-plane tests, both Docker checks, four relevant domain suites, TypeScript checks and patch application passed locally. The broader Phase 2 checks also ran with both Phase 2 patches applied to a separate detached checkout. The production build used synthetic local configuration and retained existing lint warnings. The independent verifier and browser tests provide local evidence only.

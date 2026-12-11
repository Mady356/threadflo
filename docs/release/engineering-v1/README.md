# Engineering v1

Engineering v1 continues [draft PR #74](https://github.com/Mady356/threadflo/pull/74) from `56c20ea195a6d94af72875c2b8fff3f3fc298e77`. The first approved cumulative source is `ce7df1d839aa9ca095b8abe910b9e87f6c937922`. It includes the founder-approved readiness patch (`3a9f61f8bb7eb8eb0ee523c489c196249f520c86`) and conflict-order patch (`48497feb54b640f6596c145c35462f0987b24600`). The overlap was resolved in the shared coordinator. Full-registry cycle detection and reviewed-handoff readiness use the same dependency analysis, and canonical ownership rows preserve each task's path.

The supported scope covers existing internal Control Room and Living Map modules and isolated regression fixtures. The founder approves a pinned repository, revision, path contract and budget. The controller derives the minimum verification from the approved paths. The model can add named checks. A change to the source, artifact, required checks, dependency image, manifest, lock or verifier recipe invalidates the corresponding pass receipts. The historical Phase 4 receipts remain attached to their original patches. [Phase 4 evidence](../engineering-control-plane-phase4/README.md)

## Verification and review

| Evidence | Verified behavior |
| --- | --- |
| Repository regressions | `npm run test:engineering-context` passed on each original candidate and on the reconciled source. The offline verifier replayed the full suite on the reconciled commit. |
| Independent witnesses | [Readiness](readiness-witness.ts) covers cycles crossing the selection, self-cycles, missing review evidence and selection invariance. [Conflict order](conflict-order-witness.ts) covers order invariance and task-to-path alignment. The two witnesses together failed on each one-patch candidate for the missing behavior and passed on the combination. |
| Candidate-authored fixtures | Both original fixtures passed on the reconciliation. Workspace fixtures supplement the required checks and their provenance stays visible. |
| Independent model review | A fresh Codex session receives the exact diff, scoped source excerpts and exact check evidence over stdio. It returns a schema-validated verdict bound to source, artifact and verifier key. It has no tools. Findings capture evidence limitations. |
| Human judgment | Reviewer outages or material unresolved questions put the exact patch in human review. Request changes records a finding, preserves prior evidence and usage, and reopens the affected work. Broader authority requires a revised contract. Delivery always needs a separate approval. |

The obsolete review prompt reproduced a denied MCP tool call on the historical readiness artifact. A complete tool-free packet returned a validated human-review verdict for those exact bytes. The live goal below separately exercises a validated ready verdict. The historic CLI fallback produced no usable record from which to determine its precise failure.

The prior Phase 4 discovery runs consumed 171,611 and 155,990 reported tokens before the successful retries used 42,020 and 54,226. Repeated discovery cost 327,601 of the 423,847 recorded discovery tokens across those two goals. The ledger separately reports active execution, queue, contract approval, independent review, human review and delivery time. Review time can overlap active execution. Observed model tokens and open reservations are displayed separately. The transport does not report currency cost.

## Run locally

Use a clean check-out with full Git history, the repository's configured origin, Node 22.22.0, Docker with Buildx, and a signed-in local Codex CLI with app-server support. The exercised Codex CLI reports `0.169.0-alpha.11.1`. Install host application dependencies with `npm ci --ignore-scripts`. Use the existing local authentication flow with an approved non-production auth fixture or local Supabase, with the same synthetic or approved local user in the operator list and founder list. [Local authentication settings](../../architecture/engineering-control-plane-phase2.md#run-locally)

From the reviewed Engineering v1 checkout, configure the same absolute, private state directory and reviewed baseline in both processes. A full SHA stays pinned. An operator-managed local integration ref additionally detects advances. Update it explicitly after a human reviews the new source. The repository must contain the approved cumulative source. For a first checkout, create the local ref from the explicitly approved commit if it does not already exist.

```sh
git branch codex/engineering-v1-integration ce7df1d839aa9ca095b8abe910b9e87f6c937922
```

```sh
export SATVASEEKR_APP_ENV=development
export THREADFLO_ENGINEERING_STATE_DIR=/absolute/path/to/private/engineering-state
export THREADFLO_ENGINEERING_ORIGIN=http://127.0.0.1:3700
export THREADFLO_ENGINEERING_BASE_REF=refs/heads/codex/engineering-v1-integration
export THREADFLO_OPERATOR_USER_IDS=LOCAL_OPERATOR_UUID
export THREADFLO_ENGINEERING_FOUNDER_IDS=LOCAL_OPERATOR_UUID
baseline=$(git rev-parse "$THREADFLO_ENGINEERING_BASE_REF")
export THREADFLO_ENGINEERING_NATIVE_IMAGE="$(node scripts/engineering-control-plane/phase4/prepare-image.mjs "$baseline")"
npm run dev -- --hostname 127.0.0.1 --port 3700
```

In another terminal with the same settings, start the supervisor from the reviewed checkout.

```sh
node scripts/engineering-control-plane/phase4/worker.mjs "$PWD" "$THREADFLO_ENGINEERING_STATE_DIR"
```

Provisioning uses a pinned public Node image and the exact approved manifest and lock. Provisioning can reach the npm registry, with lifecycle scripts disabled. The offline workspace receives no signed-in credentials, Docker socket or host checkout. The supervisor validates the dependency labels and performs the isolation probe before execution. A changed dependency lock requires provisioning a matching image.

Open **Control Room → Engineering Goals**. The connection indicator requires a fresh workspace supervisor heartbeat. Approve the displayed contract and open the check, handoff, review or execution disclosures for details. Pause before planned shutdown. Send SIGTERM to the supervisor, then restart it with the same checkout and ledger. Resume eligible goals from the browser. A new supervisor recovers an abandoned owner after confirming its process and containers have gone. Previously recorded handoffs are preserved. An advanced integration ref requires a replan and fresh contract approval.

Use **Preview patch** or the authorized local Git branch to inspect the exact candidate. The local receipt contains the approved source, candidate commit, tree, changed paths and artifact digest. The ledger is a private SQLite database. The browser shows sanitized evidence. On delivery failure, inspect the named reason, correct the local configuration and retry. If the verifier identity changed, use **Revalidate exact patch** and authorize the resulting receipt separately.

## Separate publisher and CI observer

The default workflow can prepare a local review branch. For external delivery, a repository administrator must provision an approved private review repository and base, ensure its review ref namespace has no deployment integration or deploy workflow, and sign a fresh deployment audit for that exact base SHA. The audit binds the repository ID, base, source, head prefix, audit time, absence of deploy actions and external deploy integrations, and SHA-256 of every workflow file. It uses the runtime JSON field order from the signed packet and an Ed25519 signature. The publisher rechecks the destination's exact branch, workflow digests and hook inventory before a push. [Publisher policy and fields](../../../scripts/engineering-control-plane/phase4/github-delivery.mjs)

Configure `THREADFLO_ENGINEERING_REVIEW_DESTINATION=github:OWNER/REPOSITORY#codex/engineering-v1-integration` on the local application after approving the destination. Run publishing separately with the same private ledger, baseline and image, using `THREADFLO_ENGINEERING_PUBLISHER_TOKEN_FILE`, `THREADFLO_ENGINEERING_DEPLOYMENT_AUDIT` and `THREADFLO_ENGINEERING_DEPLOYMENT_PUBLIC_KEY` as private absolute file paths. Use an independently scoped GitHub credential that can inspect the repository hooks, read Actions, write the approved branch and create draft PRs. Keep these files out of the application process and candidate workspace.

```sh
node scripts/engineering-control-plane/phase4/github-delivery.mjs publish "$goal_id"
node scripts/engineering-control-plane/phase4/github-delivery.mjs observe-ci "$goal_id"
```

The founder first authorizes the exact external destination and current artifact in the browser. Retrying the publisher reuses an existing matching head and open draft. It refuses divergent refs and stale policy or baseline. CI observation requires the exact published head. A failed run projects the failing steps into the same goal. The founder can request bounded repair, which requires a new delivery approval for the changed artifact. The GitHub workflow checks out and asserts the PR head SHA before testing. The CI observer is invoked explicitly. A real isolated publisher credential and deployment-attested review repository are required for live external delivery.


## Live cumulative goal

On the combined source, a stale but previously reviewed handoff could incorrectly satisfy a dependency after the prerequisite left the task registry. The founder submitted that unresolved behavior in the local browser. Codex discovered the relevant source, proposed a scoped two-task contract and received approval for the exact plan. The first candidate passed all seven trusted and supplementary checks and received a usable independent ready verdict.

The founder's Request changes finding asked for explicit coverage of a registered prerequisite with an accepted handoff that lacked review evidence. The goal retained the first artifact, the approved plan and model usage. One retry addressed a real per-turn token limit caused by redundant model-side checks. A second retry followed a durable handoff bug in the controller. The workflow now leaves verification to the controller and has a deterministic test for retrying and committing the corrected handoff. Both handoffs survived a real supervisor restart after the browser paused the goal. The resumed goal reran independent verification and returned a second bound ready verdict. The independent cumulative witness failed on the approved baseline and passed on the corrected source.

The browser separately authorized local delivery. An injected missing-image configuration produced a visible delivery failure. After restoration, Retry delivery created local review commit `2d3eaba5630471bb3d3b35d6b397a2a5a8b0eafa` with the cumulative source as its parent.

The live candidate is separate from the initial two-patch integration. Its exact bytes and receipts are provided for review. [Live candidate patch](cumulative-candidate.patch) · [Independent cumulative witness](cumulative-witness.ts) · [Sanitized receipts](execution.json)

## Review commands

Run these commands from the reviewed checkout. Apply the live patch and install the cumulative witness as a supplementary fixture only in a disposable checkout at the cumulative source; the witness is expected to fail on that source before the fix. The original readiness and conflict-order witnesses run directly on Engineering v1.

```sh
node --disable-warning=ExperimentalWarning --test scripts/engineering-control-plane/control-plane.test.mjs scripts/engineering-control-plane/phase2/phase2.test.mjs scripts/engineering-control-plane/phase3/phase3.test.mjs scripts/engineering-control-plane/phase4/phase4.test.mjs
node --max-old-space-size=4096 node_modules/typescript/bin/tsc --noEmit --incremental false
npm run test:control-room
npm run test:living-map
npm run test:engineering-context
npm run test:living-map-metric-reads
node --import tsx --test docs/release/engineering-v1/readiness-witness.ts docs/release/engineering-v1/conflict-order-witness.ts scripts/engineering-workspace-fixtures/*.test.ts
npm run build
```

The deterministic suites include reviewer outage and human fallback, stale and wrong-revision CI, publisher policy refusal, idempotent draft publication and correction recovery. The external API cases use fixtures. The production compilation uses a non-production loopback authentication configuration. No merchant or provider data was used.

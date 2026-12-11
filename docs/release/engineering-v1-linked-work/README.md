# Engineering v1 linked work

This increment continues draft PR #74 from `fb9ba4d12df8b914008a15d2f277d2515d1f8566`. It keeps the merchant pilot, scanner and production decisions outside the engineering workspace.

## Reviewed prerequisite correction

`fc69fbe34e7ef846a96f89b138ae02dd3df025c2` applies the exact reviewed patch recorded at local delivery commit `2d3eaba5630471bb3d3b35d6b397a2a5a8b0eafa`. An accepted, reviewed handoff now satisfies a prerequisite only when its task remains in the registry. The existing cycle detection, ownership sorting and review-evidence requirement are preserved. The affected engineering-context suite, all three independent coordination witnesses and three candidate fixture files passed on the combined source. The exact-head engineering workflow runs the independent cumulative witness as well. The original patch, receipts and source stay in the previous release record. [Prior evidence](../engineering-v1/README.md)

## Operator workflow

Open a finding or investigation in **Control Room → Evidence inspector**. The founder's **Create engineering goal** link opens a prefilled intake with source evidence, its limits, existing linked goals, the approved execution baseline and supported paths. Ordinary operators retain the read-only evidence inspector. A founder can attach the current bounded operator metric aggregate. It retains its own scope, observation time, window, evidence state and coverage. The observed view is local and does not independently identify the backing environment.

The server resolves the source-controlled finding or report. The browser sends its identifier, displayed revision and record digest. Capture and execution retain separate revisions, and request replay retains a single goal. A changed record is presented alongside the immutable earlier capture. The founder may review the new source and **Replan with updated origin**. This requires a new contract approval. A finding outside the supported internal Control Room and Living Map paths can be saved as a linked handoff. The handoff has no execution approval and cannot be resumed under the current policy.

Approve the exact plan after discovery. The existing goal page shows task handoffs, verification, review, correction and delivery decisions. **Authorize local review branch** is a separate action. Use the origin link to return to the inspector and **Refresh linked work** to view the latest ledger receipt. A failed refresh labels any previous read as stale. The observation endpoint continues to serve reads only.

The finding's source-controlled status is displayed independently. A verified goal awaits integration. A local branch, draft PR, or passing CI establishes candidate evidence. A follow-up that claims improvement requires evidence on an approved integrated or deployed revision, the same authorized scope, a representative period and sufficient comparable coverage. The workspace has no such post-change evidence for this demonstration.

## Local operation

Use the existing loopback setup in the [Engineering v1 runbook](../engineering-v1/README.md). For a checkout with this increment and the reviewed cumulative commit, create a dedicated local ref if it does not already exist.

```sh
git branch codex/linked-engineering-acceptance fc69fbe34e7ef846a96f89b138ae02dd3df025c2
export THREADFLO_ENGINEERING_BASE_REF=refs/heads/codex/linked-engineering-acceptance
baseline=$(git rev-parse "$THREADFLO_ENGINEERING_BASE_REF")
export THREADFLO_ENGINEERING_NATIVE_IMAGE="$(node scripts/engineering-control-plane/phase4/prepare-image.mjs "$baseline")"
node scripts/engineering-control-plane/phase4/worker.mjs "$PWD" "$THREADFLO_ENGINEERING_STATE_DIR"
```

Start the app separately with the same state directory, loopback origin and approved local identity configuration. Both the founder dispatch API and the private ledger remain local.

Live outbound goal delivery requires an approved private destination, a separately scoped GitHub publisher credential and a fresh signed destination deployment audit for the exact base. Provision `THREADFLO_ENGINEERING_REVIEW_DESTINATION` on the local app after approval. Supply `THREADFLO_ENGINEERING_PUBLISHER_TOKEN_FILE`, `THREADFLO_ENGINEERING_DEPLOYMENT_AUDIT` and `THREADFLO_ENGINEERING_DEPLOYMENT_PUBLIC_KEY` only to the separate publisher process. With the authorized candidate and the same local state directory, run:

```sh
node scripts/engineering-control-plane/phase4/github-delivery.mjs publish "$goal_id"
node scripts/engineering-control-plane/phase4/github-delivery.mjs observe-ci "$goal_id"
```

The publisher and observer retained the existing deployment policy gate and exact-head checks. Their remote calls were exercised with fixtures. CI for the draft engineering workstream is separate from outbound goal publication.

## Verification commands

```sh
node --import tsx --test scripts/living-map-linked-engineering-tests.ts
node --disable-warning=ExperimentalWarning --test scripts/engineering-control-plane/control-plane.test.mjs scripts/engineering-control-plane/phase2/phase2.test.mjs scripts/engineering-control-plane/phase3/phase3.test.mjs scripts/engineering-control-plane/phase4/phase4.test.mjs
npm run test:control-room
npm run test:engineering-context
npm run test:living-map
npm run test:living-map-metric-reads
node --import tsx --test docs/release/engineering-v1/readiness-witness.ts docs/release/engineering-v1/conflict-order-witness.ts docs/release/engineering-v1/cumulative-witness.ts scripts/engineering-workspace-fixtures/*.test.ts
node --max-old-space-size=4096 node_modules/typescript/bin/tsc --noEmit --incremental false
npm run build
```

The three linked-work tests, 21 existing control-plane tests, seven coordination cases, Control Room, Living Map, engineering-context and metric-coverage suites, TypeScript and the application build passed locally. The production build used loopback configuration and emitted existing lint warnings. The linked-work tests exercise forged input rejection, origin/baseline separation, replay, handoff policy, material-source revalidation, restart recovery and correction invalidation. Wrong-head CI and publisher refusal use deterministic fixtures.

## Browser and live acceptance

The founder opened **TF-13**, inspected its repository evidence, and submitted a linked goal about explaining paginated read consistency. The origin was captured from `0f5951f270b2e4052389c2f8d89714469fb65089`. The approved contract `e76b5cd55d9da7f7b626dc63eb8d31947a4903ddccc0490a7a09263d17ff529d` ran against `fc69fbe34e7ef846a96f89b138ae02dd3df025c2`. The captured seven-day aggregate was insufficient and used synthetic source data. Submission replay returned the same goal.

Codex changed the scoped inspector and wrote a supplementary fixture. Its pagination case failed against the unchanged source. The candidate passed that fixture and the existing Control Room and engineering-context checks. The controller caught a TypeScript error in the generated fixture. The repair turn repeated the controller's checks and exhausted its per-turn token budget. The existing repair path now limits writes to files implicated by the failing check when possible, delegates checks to the verifier and exposes a retry under the original contract. Both committed handoffs and the origin survived a real supervisor restart.

The first retry stopped while Docker was unavailable. Its original browser capture records **Awaiting a verified candidate**. After the approved Docker restart, the same goal retained its origin, contract and committed handoffs. Recovery used the remaining portion of the original execution allowance. The stopped interval had previously aged out the retry deadline. A regression now covers downtime recovery and rejection after the active-time cap is spent.

The repaired fixture passed TypeScript. The existing Living Map business-isolation test then exposed a clock defect in its fixture. The 30-day query ran against the current clock while its test rows used fixed November timestamps. The verifier applies an audited test-only correction on the exact historical fixture digest. The current suite creates those rows relative to the query clock. Every original assertion still runs. The controller rechecked the saved candidate without asking Codex to edit it again.

All six checks passed on artifact `6128753124a448cec44a457449d0dc74b4291ddef6398fa07889820e3d8fa19b`. Independent review returned `ready`, bound to that artifact, source and verifier inputs. Separate browser authorization produced local review commit `8beddc488f0c0f660ae74e51e6b3b024336e376b`. Reapplying the artifact bytes to the approved baseline reproduced its exact tree. Returning to TF-13 showed the local commit, **Candidate verified**, and **Awaiting integration**. The observed result relies on a synthetic rendering fixture. An approved integrated or deployed revision and comparable observations would be needed for an operational conclusion. [Recovered finding](finding-verified-after-docker.png)

An ordinary operator could still inspect TF-13 and received HTTP 404 from dispatch and approval. The founder API rejected fabricated evidence and a mismatched digest. The Accounting recovery investigation **ENG-005** created a non-runnable linked handoff. A browser-injected refresh failure marked the displayed status stale. The finding inspector fit a 390-pixel viewport without horizontal overflow. [Execution and browser receipts](execution.json) · [Captured origin](captured-origin.png) · [Linked status on return](finding-linked.png)

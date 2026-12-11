# Local engineering integration

This increment continues [draft PR #74](https://github.com/Mady356/threadflo/pull/74) from `42812cbf58553f00833accc36357765c5dbb6f2b`. The goal URL now selects the displayed goal or intake. Back, Forward and reload restore that selection. Submitting a goal opens its exact URL. The origin link returns to the finding, which shows candidate and integration evidence separately.

## Acceptance

TF-13's saved pagination artifact reconstructed the exact reviewed Git tree. Its scoped paths applied cleanly, with the reviewed file bytes preserved. The earlier Docker interruption and recovery are retained in the [original acceptance record](../engineering-v1-linked-work/README.md#browser-and-live-acceptance).

The second goal came from an observed Control Room bug. A failed refresh left three retained overview cards labeled as current observations. The first candidate passed all six checks. Independent review caught an additional case where a pending retry restored the observation labels too early. The existing correction process retained the approved contract and budget, regenerated the affected handoffs, reran all six checks, and obtained a fresh independent ready verdict. The founder workflow separately authorized local delivery. The combined source includes the exact reviewed patch.

The browser proved that a failed refresh retained the prior values, window and inspector access with all three cards marked stale, including while a retry was pending. A successful retry restored normal labels and retained the stale status of the individual heartbeat. Goal creation, existing-goal navigation, direct URLs, Back, Forward, reload, and origin links were exercised in the local app. Ordinary operators could inspect the finding and received HTTP 404 for the separate engineering API. Advancing the approved integration ref made the earlier TF-13 receipt visibly stale until the new revision was checked.

Both changes passed six isolated verification checks against `7b769f5abd714ea856daae68a0a75fa424bd1d6b`. This is the integration revision. The evidence commit that follows carries the runbook and receipt export.

| Goal | Local review commit | Integration receipt |
| --- | --- | --- |
| TF-13 pagination explanation | `8beddc488f0c0f660ae74e51e6b3b024336e376b` | `02da9343-27ba-4912-9037-ae3d7f44965b` |
| Stale overview cards | `0f38fbb2a02e9f7e9664937057302f16a0419186` | `d9c4294c-439f-48d6-a76b-8a5ffefe74af` |

The second goal used 488,774 input and 20,403 output tokens reported by Codex. Currency cost was unavailable. [Sanitized receipts and correction history](execution.json) · [TF-13 receipt in the local goal view](tf13-integration-receipt.png)

## Start locally

Use the reviewed checkout with full Git history, Node 22.22.0, Docker with Buildx, and a signed-in local Codex CLI with app-server support. Install with `npm ci --ignore-scripts`. Use approved local authentication with the same local user in the operator and founder lists. Use a private, absolute ledger directory shared by the app and supervisor. [Authentication and base setup](../engineering-v1/README.md#run-locally)

Create the local integration ref at the reviewed source on first setup. Use your actual local user and directory in both shells.

```sh
git branch codex/linked-engineering-acceptance "$(git rev-parse HEAD)"
export SATVASEEKR_APP_ENV=development
export THREADFLO_ENGINEERING_ORIGIN=http://127.0.0.1:3700
export THREADFLO_ENGINEERING_STATE_DIR=/absolute/path/to/private/engineering-state
export THREADFLO_ENGINEERING_BASE_REF=refs/heads/codex/linked-engineering-acceptance
export THREADFLO_OPERATOR_USER_IDS=LOCAL_OPERATOR_UUID
export THREADFLO_ENGINEERING_FOUNDER_IDS=LOCAL_OPERATOR_UUID
baseline=$(git rev-parse "$THREADFLO_ENGINEERING_BASE_REF")
export THREADFLO_ENGINEERING_NATIVE_IMAGE="$(node scripts/engineering-control-plane/phase4/prepare-image.mjs "$baseline")"
```

Start the app in one terminal and the workspace supervisor in a second terminal with the same settings.

```sh
npm run dev -- --hostname 127.0.0.1 --port 3700
```

```sh
node scripts/engineering-control-plane/phase4/worker.mjs "$PWD" "$THREADFLO_ENGINEERING_STATE_DIR"
```

Open [the local Control Room](http://127.0.0.1:3700/internal/control-room) as the founder and select a supported finding. **Create engineering goal** opens the intake with the source record and existing goals. Inspect and approve the exact plan after discovery. Once candidate verification and review pass, inspect the patch and choose **Authorize local review branch**. The local review branch and exact artifact receipt appear on the goal page.

## Integrate and record verification

1. From a clean engineering worktree, compare the local delivery commit and artifact digest with the displayed source, approved contract and review. Apply the reviewed patch to the engineering integration branch and commit it. Preserve changes already on that branch. Send any reconciliation that changes the reviewed paths through verification and review again.
2. After work relying on the current baseline has finished, advance the approved local ref explicitly. Keep the delivery branch as evidence and record the separate integration commit. The guarded ref update fails if the previous source has moved.

```sh
old_revision=$(git rev-parse "$THREADFLO_ENGINEERING_BASE_REF")
integrated_revision=$(git rev-parse HEAD)
git update-ref "$THREADFLO_ENGINEERING_BASE_REF" "$integrated_revision" "$old_revision"
node scripts/engineering-control-plane/phase4/verify-integration.mjs "$goal_id" "$integrated_revision"
```

3. Open **Follow-up verification** on the goal, then follow its origin link and select **Refresh linked work** on the finding. Inspect **Integration receipt** for the exact checked revision, original baseline, contract, artifact, verified scope and individual results. Failed checks stay visible. When the integration ref advances, run the verifier on the new revision to refresh earlier evidence. It will refuse changed reviewed bytes and retain the old evidence.

The verifier reconstructs the approved patch from the private ledger, compares approved files with the integration commit, checks the isolated workspace and runs the required suites against that exact Git revision. It records a successful replay once. The browser has no command that can write an integration receipt. The TF-13 follow-up covers the pagination explanation. TF-13 remains **partial**. The local checks use synthetic inputs and provide no production deployment, query-cost, freshness or business-outcome evidence.

## Verification commands

```sh
node --disable-warning=ExperimentalWarning --test scripts/engineering-control-plane/control-plane.test.mjs scripts/engineering-control-plane/phase2/phase2.test.mjs scripts/engineering-control-plane/phase3/phase3.test.mjs scripts/engineering-control-plane/phase4/phase4.test.mjs
node --import tsx --test scripts/living-map-linked-engineering-tests.ts docs/release/engineering-v1/readiness-witness.ts docs/release/engineering-v1/conflict-order-witness.ts docs/release/engineering-v1/cumulative-witness.ts scripts/engineering-workspace-fixtures/*.test.ts
npm run test:control-room
npm run test:living-map
npm run test:living-map-metric-reads
npm run test:engineering-context
node --max-old-space-size=4096 node_modules/typescript/bin/tsc --noEmit --incremental false
npm run build
```

The 21 controller cases, 19 linked-work, witness and candidate fixture cases, Control Room, Living Map, metric-read and engineering-context suites passed locally. The production build ran with loopback configuration, passed type checking and emitted existing warnings.

The navigation regression uses two existing goals linked to the same finding. Start the local processes above. Point `THREADFLO_ENGINEERING_BROWSER_STATE` at a private Playwright storage-state file from the synthetic founder login. For a loopback login fixture, use `THREADFLO_ENGINEERING_BROWSER_LOGIN` instead. Either install Playwright Chromium or set `CHROMIUM_PATH` to a local Chrome executable.

```sh
node scripts/engineering-workspace-browser-tests.mjs "$first_goal_id" "$second_goal_id" TF-13
```

## External goal publication

Live goal publication remains unproven. It requires an approved private review destination, a separate least-privilege GitHub publisher credential, and a current signed deployment audit for the destination's exact base. Configure the local app with `THREADFLO_ENGINEERING_REVIEW_DESTINATION` only after destination approval. Supply `THREADFLO_ENGINEERING_PUBLISHER_TOKEN_FILE`, `THREADFLO_ENGINEERING_DEPLOYMENT_AUDIT`, and `THREADFLO_ENGINEERING_DEPLOYMENT_PUBLIC_KEY` only to the publisher process. After separate browser authorization, use the existing `github-delivery.mjs publish` and `observe-ci` commands. CI on #74 covers this implementation. [Publisher setup](../engineering-v1/README.md#separate-publisher-and-ci-observer)

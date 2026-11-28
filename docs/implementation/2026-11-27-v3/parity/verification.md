# V3 verification on 28 November 2026

The local acceptance branch continues the work at `04d7d276` through `e974eabc`. The register covers the 595 approved states on the canonical page. Every state has its own native reference. The full-screen app, fixture renderer and desktop adapter runs have different evidence scopes. The registry identifies the source of each capture.

[State registry and screenshots](README.md) · [Detailed functional results](functional-results.json) · [Figma source](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2873-56179)

## Reproducing the local environment

The worktree has its own installed dependencies, browser binaries and Next build directories. The Supabase project is `threadflo-v3-parity-1128`. Its API and database listen on `127.0.0.1:55721` and `127.0.0.1:55722`. The authenticated app listens on `127.0.0.1:3218`. Browser tests that intercept API responses use a second app on `127.0.0.1:3192`. Each project has its own data. Credentials and session storage belong in the ignored local workspace.

The repository's real-auth provisioning script creates two fictional businesses and a branch-limited Sales account. Its `rls` and `ui` stages exercise GoTrue sessions, PostgREST visibility, anonymous reads and member navigation. Run the following from this worktree once its isolated Supabase project has started. A fresh worktree needs its own dependency install and browser installation. Obtain the status file with `supabase status -o json --workdir .threadflo-local/v3-supabase` and store it at the shown path with mode 0600. Run provision once on an empty test project.

```sh
export REALAUTH_BASE=http://127.0.0.1:3218
export REALAUTH_OUT=.threadflo-local/v3-results
export REALAUTH_SECRETS=.threadflo-local/v3-auth
export PLAYWRIGHT_BROWSERS_PATH=.threadflo-local/v3-browsers
node scripts/integration/real-auth-acceptance.cjs .threadflo-local/v3-auth/status.json provision
node scripts/integration/real-auth-server.mjs 3218 .threadflo-local/v3-auth/status.json
```

In a second shell with the same environment, run the role checks and capture the Production fixtures. The fixture script verifies the project origin and fixture tenant, then issues two jobs through the normal application API.

```sh
node scripts/integration/real-auth-acceptance.cjs .threadflo-local/v3-auth/status.json rls
node scripts/integration/real-auth-acceptance.cjs .threadflo-local/v3-auth/status.json ui
node scripts/integration/v3-production-fixtures.cjs .threadflo-local/v3-auth/status.json .threadflo-local/v3-auth/threadflo-realauth-identities.json
node scripts/v3-authenticated-parity.cjs http://127.0.0.1:3218 .threadflo-local/v3-auth/threadflo-realauth-identities.json .threadflo-local/v3-results/captures
node scripts/verify-v3-parity.mjs
```

For the original Purchase acceptance scripts, set `PURCHASE_LOCAL_TARGET=v3` and point `SUPABASE_LOCAL_CLI` to the installed Supabase CLI JavaScript entry point. The test guard verifies the origins, database name and ports. Purchase data lives in a separate fictional business on the same loopback stack.

## Reading the evidence

- The native exports contain device status bars where Figma illustrates them. Browser images show the actual web viewport. The captured comparison preserves this distinction, responsive overflow, record text and waiting or recovery states.
- Authentication alone does not establish that the seeded records match a design example. A populated fixture image can appear alongside an authenticated empty register. The individual state remains open if the required data or interaction has not been demonstrated.
- The More Item Master extraction test uses the repository's original 486 × 586 kurta photograph and its stored analysis. It checks the measured green and brown swatches and verifies the exact source boxes for motif and border. The approved frame illustrates a printed dupatta.
- The 20-piece Purchase run verified 16 physical pieces on the initial receipt, four on the later receipt, a single accounting posting, exact replay, two returned pieces and the corresponding credit. Original source bytes were checked against the uploaded private files.
- The Sales invoice register retains the Outstanding filter, search, paging, source navigation and recovery. Healthy states have a single results heading. Both catalogue feedback buttons remain available.
- Historical assertion suites can refer to superseded frames or components. Their failures are included in the functional results. A passing suite that uses fixture records establishes only the behaviors it actually exercises.

## Bridge and external capabilities

PR #44 depends on the combined operational baseline from PR #43. Its two Bridge-specific commits were applied on the feature branch after dependency and migration inspection. Its 51 desktop states and More companion state are represented in the registry. Printer, scanner, credential and ERP states exercised through local adapters retain that provenance.

Selected-piece reprinting and historical date-range import are still unsupported in the reviewed backend. Batch and remaining-label reprints and a snapshot-date import are available. Native Windows peripherals and live provider credentials remain unverified. The individual Bridge review identifies each limitation.

[PR #44 review and capability matrix](../../../bridge/PHASE_1_2_REVIEW.md)

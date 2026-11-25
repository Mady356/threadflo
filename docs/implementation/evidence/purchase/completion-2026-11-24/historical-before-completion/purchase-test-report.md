# Purchase test report · 23–24 November 2026

This report records fresh execution for PR [#21](https://github.com/Mady356/threadflo/pull/21), branch `codex/purchase-consolidated-figma`, initially checked out at `16c7af60cd6b7690e3587a8d357f1bf4f91c715a` in `/private/tmp/threadflo-purchase-figma`. Times in the command table are UTC; the work spans 23–24 November in America/Los_Angeles. Older screenshots and the 20 November delivery report do not count as fresh acceptance here.

Requested domain/native suites and the final optimized build plus actual local browser/API/Auth/Postgres/private Storage acceptance passed at their recorded source checkpoints. Full-repository lint and two retained legacy source assertions remain failed. This report does not certify strict visual completion; current visual status and unverified states remain in [the state matrix](purchase-figma-parity.md).

The current 142-row matrix records visual PASS 51 / FAIL 0 / NOT VERIFIED 91 and functional PASS 57 / FAIL 0 / NOT VERIFIED 85. These counts apply only to independently observed states; they do not certify all 142 states or external hardware/provider behavior.

Sanitized, reviewable commands, outputs, source manifests, local migration provenance and fictional attachment hashes are retained under [test-results](evidence/purchase/test-results/README.md). The [execution index](evidence/purchase/test-results/execution-index.json) retains initial, repeated, failed, environment-blocked and superseded runs. Raw local logs remain under `/private/tmp/threadflo-purchase-strict-tests/`.

## Current final source checkpoint

The final optimized `npm run build` passed in 102.04s (2026-11-24T09:39:56.865612+00:00–2026-11-24T09:41:38.903009+00:00); the complete actual full-stack run passed in 25.25s (2026-11-24T09:49:38.664016+00:00–2026-11-24T09:50:03.910625+00:00). The build executed on committed `84fd8367282a044315b718e7ffed40d28b2cc895`; the final actual run executed on committed `26e9d12321c4a111836d6d37c4ae4d7d9496863d`. The latter adds one test-only readiness wait before an unchanged assertion in the separate retail fixture. The application/assets and canonical actual-e2e script bytes are unchanged, as recorded in the [build-reuse proof](evidence/purchase/test-results/strict-hydrated-build-reuse.json); no build or execution is retrospectively attributed to another revision. The build used only validated local Supabase and the memory accounting adapter; no hosted database, provider or ERP environment was supplied. Only the verified task-owned server on port 3195 was replaced; source-manifest equality was checked before starting the fresh optimized server.

Application/assets SHA-256: `143c1ff9446c2f1087698b681f0a151fe65457b59f6d3c85de5698a08024aa75` (1,437 files). Full execution-source SHA-256: `b1ea55fdc01c835f1a4536320a89ec76e1a9480c2425ce3fb9d5c5ab9393f68f`. [Current source verification](evidence/purchase/test-results/final-source-verification.json), [build output](evidence/purchase/test-results/logs/strict-owner-production-build.log), [actual full-stack output](evidence/purchase/test-results/logs/strict-hydrated-local-e2e.log) and [fixture results](evidence/purchase/test-results/final-local-fixture-results.json) retain the exact boundary.

The final run repeats the operational coverage described below and adds exact manual/new-supplier and Purchase-records evidence:

- **6041:** actual browser supplier form → authenticated Supplier Master save → retained request UUID; exact replay returns the original identity. Blank name disables save; missing GSTIN remains unknown.
- **6054:** the newly created supplier remains selected in the same empty manual draft after the real draft API saves and the browser reloads. Required blank invoice/date fields remain blank, Add invoice item stays disabled, and no standalone Draft status or Unregistered claim appears. Complete Purchase/accounting/payment/stock/movement/financial-outbox snapshots remain unchanged. The [historical baseline proof](evidence/purchase/test-results/manual-required-fields-baseline-proof.json), [9708 proof](evidence/purchase/test-results/manual-required-fields-final-proof.json) and current source verification record the same required-field guard; no owner approval is invented for this source difference.
- **8335:** actual recordsOnly summary returns the original five invoiced pieces and full ₹525 liability while only two pieces were initially received. The recorded-only list omits the empty manual draft, shows actual invoice/supplier/quantity/amount, and its link reopens the exact canonical Purchase. Invalid flags (400), foreign branch (403) and read-only staff (403) passed. Default and return-list behavior were retained and tested separately.
- Original, correction and return evidence checks again passed actual upload/link/replay/reload and private byte/SHA-256 round trips. Both original/correction browser form flows preserved full accounting, payments, supplier balance, stock/movements, financial outbox and original/return/correction rows. Browser page errors, console errors and failed UI responses are all empty; responsive widths 320/360/390/430/1440 have no document overflow.

[Exact functional state proofs](evidence/purchase/test-results/functional-state-proofs.json) map the new screenshots to their source frames without claiming visual acceptance. [Resumed scope proof](evidence/purchase/test-results/resumed-scope-proof.json) lists presentation changes, the empty-draft matching guard, the Purchase-only autosave ordering fix and the read-only recorded-summary enrichment. Transaction write routes and migration files retain the previously tested content; native races were not relabeled as fresh executions.

The compact-preview semantic probe passed on this final commit with one fictional mixed-unit/transport/financial fixture. Regular invoice and existing print-preview ReactDOMServer markup match pinned baseline `a5fd7d5` for that fixture; compact values, attachment absence and measured-page wording are checked. This is not all-input, browser, ResizeObserver or event-handler equivalence. Its [script/provenance](evidence/purchase/test-results/semantic-preview/compact-preview-semantic-check.provenance.json) and [fresh output](evidence/purchase/test-results/logs/strict-hydrated-preview-semantic.log) are retained. Current PDF and recorded-summary implementation/test bytes also match their separately recorded passing runs.

Fresh `npm run test:design-fidelity` passed in 11.68s on this final checkpoint. Its original ownership assertions remain unchanged.

Fresh full lint still fails on the two unchanged archived support.js errors (158 warnings). Original home/display source assertions were rerun unchanged on the final code and still fail at lines 14 and 10; [current proof](evidence/purchase/test-results/final-legacy-source-assertion-proof.json) distinguishes these changed-source checks from the original baseline identity evidence. No assertion was deleted or weakened.

The c688 optimized build/full-stack pass and the 415/67/c604, 9708 and 84fd optimized builds are preserved as superseded checkpoints, along with the earlier closed build and previous coordinator evidence. Two diagnostic old-server runs exposed unexpected empty-manual identity 409 requests; the final guarded source and complete run fix and retest that behavior.

The c604 complete run then failed its unchanged no-console assertion on an actual draft PUT 409 during confirmation. The original 409 body was not retained; a controlled real-backend diagnostic reproduced its status but hung during added body collection and was terminated. A separate deterministic regression proved POST was dispatched before a held draft PUT acknowledgment. The reviewed Purchase-only fix pauses queued autosaves while a business operation is in progress and drains the existing queue before share-post/legacy transition; server stale-draft guards and local recovery remain unchanged. Its [red/green event proof and limitations](evidence/purchase/test-results/draft-order-diagnostic/purchase-draft-ordering-fix-provenance.json) and the final actual run are retained.

A subsequent fresh required design-fidelity audit correctly failed 11 new Purchase action declarations outside the sole approved.css owner. The [preservation proof](evidence/purchase/test-results/action-owner-preservation.json) retains all 11 declarations and four selectors, the original approved.css prefix and the unchanged audit. Those narrow declarations were moved into the shared owner; final design-fidelity, presentation/browser and optimized actual execution are recorded separately.

The first owner-phase retail ordering run reached its enabled assertion while the app still showed Opening threadflo. The same pre-existing app-ready wait was added to the new helper before that unchanged assertion; its [exact one-line readiness change](evidence/purchase/test-results/draft-order-diagnostic/retail-readiness-final26.diff), failed attempt and [final matching event proof](evidence/purchase/test-results/draft-order-diagnostic/purchase-draft-ordering-final26-provenance.json) remain separate. All intermediate failures and setup failures retain their original command/source attribution.

## Current coordinating-agent checks

These four checks executed on `26e9d12321c4a111836d6d37c4ae4d7d9496863d`, with the same `b1ea55fd…` source fingerprint as the actual full-stack run. Browser fixtures exercise real local routes with fictional substituted API fixtures; they do not replace the separate actual Auth/Postgres/private Storage acceptance. [Exact command/environment and wrapper results](evidence/purchase/test-results/coordinator-results.json) retain their own timestamps.

| Check | Exact test command | Result | Evidence |
|---|---|---|---|
| Purchase presentation fixture | `node scripts/purchase-consolidated-browser-tests.cjs` | PASS · 65.49s | [Output](evidence/purchase/test-results/logs/strict-hydrated-presentation-fixture.log) |
| Dedicated Purchase and autosave ordering fixture | `node scripts/retail-purchase-browser-tests.cjs` | PASS · 19.33s | [Output](evidence/purchase/test-results/logs/strict-owner-retail-purchase-browser-hydrated.log) |
| Shared design-fidelity browser regression | `node scripts/design-fidelity-browser-tests.cjs` | PASS · 81.45s | [Output](evidence/purchase/test-results/logs/strict-hydrated-design-fidelity-browser.log) |
| TypeScript after configuration restoration | `npx tsc --noEmit --pretty false` | PASS · 4.52s | [Output](evidence/purchase/test-results/logs/strict-hydrated-restored-typescript.log) |

The coordinator stopped only verified fixture listener 28444, restored the two Next-generated configuration diffs, then ran explicit TypeScript successfully. [Restoration proof](evidence/purchase/test-results/final-config-restoration.json) verifies both files match HEAD. The optimized actual-review server on 3195 remains available.

## Environment and target safety

- macOS arm64; Node `v22.22.0`; npm `10.9.4`. Dependencies use the existing `node_modules` symlink to `/private/tmp/threadflo-design-fidelity/node_modules`.
- Each unit/domain command ran through `/private/tmp/threadflo-purchase-strict-tests/run-suite.py`, with `NODE_ENV=test`, `ACCOUNTING_USE_MEMORY=1`, and inherited Supabase/database/ERP/provider credentials removed. Each adjacent JSON log records exact command, timestamps, code revision, exit code, elapsed time, working directory and dirty file list at start.
- In-process SQL suites use their existing PGlite fixtures. Accounting uses its memory adapter; Bridge uses memory/fake provider transport plus actual isolated SQL. No hosted database or live ERP was used.
- Native concurrency tests used five **new, initially empty** databases on the existing local Docker container `supabase_db_threadflo-purchase-local-review`, PostgreSQL 17.12, reached only at `127.0.0.1:55422`. Their scripts enforce the exact loopback hostname/database names and refuse nonempty fixture databases. The original native PostgreSQL race fixture databases on port 55494 were left untouched.
- The sharing suite uses its existing private native PostgreSQL 17.11 fixture cluster at `/private/tmp/threadflo-purchase-figma/.threadflo-local/pg`, port 55494, disposable database `threadflo_production_isolated_share_test`. No system PostgreSQL data directory was used.
- Existing local Supabase CLI `3.3.0` was discovered at `/Users/maadhavangupta/.npm/_npx/aa8e5c70f9d8d161/node_modules/supabase/dist/supabase.js`. CLI version/help and local-only `status` syntax were inspected. Existing local stack API is `http://127.0.0.1:55421`; DB is `127.0.0.1:55422`. Initial local history contained001–104 plus all seven prepared Purchase migrations. The two additional independently reviewed migrations described below were applied only to this isolated stack. No migration was applied to any hosted target.

## Fresh nonbrowser checks

All initial checks began on clean `16c7af60`. Later race/share retries began on the same code commit while other agents were generating documents/build configuration/evidence; their exact dirty-file lists remain in the command JSON. Later implementation revisions require the affected tests to be repeated and recorded separately.

Logs and exact-command metadata are under `/private/tmp/threadflo-purchase-strict-tests/` (local execution evidence; not a hosted test service).

| Suite | Exact invoked test command | Result | Started UTC | Local evidence files |
|---|---|---|---|---|
| `design-fidelity` | `npm run test:design-fidelity` | PASS (exit 0; 1.61s) | `2026-11-24T06:49:57.599307+00:00` | `design-fidelity.log` / `design-fidelity.json` |
| `retail` | `npm run test:retail` | PASS (exit 0; 5.26s) | `2026-11-24T06:50:05.301838+00:00` | `retail.log` / `retail.json` |
| `purchase-source` | `npm run test:purchase-source` | PASS (exit 0; 0.7s) | `2026-11-24T06:50:05.299368+00:00` | `purchase-source.log` / `purchase-source.json` |
| `smart-capture` | `npm run test:smart-capture` | PASS (exit 0; 2.44s) | `2026-11-24T06:50:05.303673+00:00` | `smart-capture.log` / `smart-capture.json` |
| `inventory` | `npm run test:inventory` | PASS (exit 0; 0.49s) | `2026-11-24T06:50:05.313222+00:00` | `inventory.log` / `inventory.json` |
| `accounting` | `npm run test:accounting` | PASS (exit 0; 0.64s) | `2026-11-24T06:50:05.312723+00:00` | `accounting.log` / `accounting.json` |
| `bridge` | `npm run test:bridge` | PASS (exit 0; 6.22s) | `2026-11-24T06:50:05.315484+00:00` | `bridge.log` / `bridge.json` |
| `share` | `npm run test:share` | ENVIRONMENT FAILURE; passed on scoped retry (exit 1; 1.81s) | `2026-11-24T06:50:05.319227+00:00` | `share.log` / `share.json` |
| `share-escalated` | `npm run test:share` | PASS (exit 0; 2.85s) | `2026-11-24T06:51:06.268821+00:00` | `share-escalated.log` / `share-escalated.json` |
| `receiving` | `node --import tsx scripts/purchase-receiving-tests.ts` | PASS (exit 0; 2.58s) | `2026-11-24T06:50:05.330592+00:00` | `receiving.log` / `receiving.json` |
| `return-batch` | `node --import tsx scripts/purchase-return-batch-tests.ts` | PASS (exit 0; 2.56s) | `2026-11-24T06:50:05.344447+00:00` | `return-batch.log` / `return-batch.json` |
| `financial-adjustment` | `node --import tsx scripts/purchase-financial-adjustment-tests.ts` | PASS (exit 0; 2.7s) | `2026-11-24T06:50:05.348236+00:00` | `financial-adjustment.log` / `financial-adjustment.json` |
| `entry-pdf` | `node --import tsx scripts/purchase-entry-pdf-tests.ts` | PASS (exit 0; 4.19s) | `2026-11-24T06:50:05.333779+00:00` | `entry-pdf.log` / `entry-pdf.json` |
| `retail-concurrency` | `env THREADFLO_RETAIL_TEST_DATABASE_URL=postgresql://postgres:<local-password>@127.0.0.1:55422/threadflo_retail_20261024 npm run test:retail:concurrency` | PASS (exit 0; 0.57s) | `2026-11-24T06:51:52.312454+00:00` | `retail-concurrency.log` / `retail-concurrency.json` |
| `purchase-concurrency` | `env THREADFLO_PURCHASE_TEST_DATABASE_URL=postgresql://postgres:<local-password>@127.0.0.1:55422/threadflo_purchase_isolated_20261120 node --import tsx scripts/purchase-consolidated-concurrency-tests.ts` | PASS (exit 0; 0.56s) | `2026-11-24T06:51:51.913874+00:00` | `purchase-concurrency.log` / `purchase-concurrency.json` |
| `identity-concurrency` | `env THREADFLO_PURCHASE_IDENTITY_TEST_DATABASE_URL=postgresql://postgres:<local-password>@127.0.0.1:55422/threadflo_purchase_identity_isolated_20261120 node --import tsx scripts/purchase-design-identity-concurrency-tests.ts` | PASS (exit 0; 0.47s) | `2026-11-24T06:51:51.963238+00:00` | `identity-concurrency.log` / `identity-concurrency.json` |
| `finance-concurrency` | `env THREADFLO_PURCHASE_FINANCE_TEST_DATABASE_URL=postgresql://postgres:<local-password>@127.0.0.1:55422/threadflo_purchase_finance_isolated_20261120 node --import tsx scripts/purchase-financial-concurrency-tests.ts` | PASS (exit 0; 0.77s) | `2026-11-24T06:51:51.614818+00:00` | `finance-concurrency.log` / `finance-concurrency.json` |

Database URL passwords are elided from this committed report; the host, port and guarded database identity are preserved. Exact local invocations are retained in the uncommitted local execution logs. No hosted credential is present.

## Observed coverage and failures

- Receiving: original full invoice liability with partial/zero accepted stock, delta-only same-purchase receipts, replay, unchanged earlier pieces/costs, one accounting event, stale/role/location/whole-piece guards, rollback, and refusal to infer ambiguous variant splits.
- Return batches: actual installed source/custody committer, second-line atomic rollback, immutable original invoice, whole-request replay, changed-request/role rejection and service-only storage.
- Financial corrections: original tax bases, mixed GST/charges, cumulative cents, retained-unit correction, corrected later returns, immutable stock/source, supplier balances, replay/revision/role/state guards and private documentary credit evidence.
- Native races: one receipt revision winner; exact receiving-event replay; one competing return winner; atomic whole-return replay; concurrent receipt-versus-return custody; one supplier/article item across simultaneous Blue/Red receipts with distinct quantities and original invoices; correction-versus-return shared financial revision fencing, re-reviewed reconciliation, competing corrections and exact-event replay.
- Bridge: 64/64 tests plus migration, bootstrap, identity review, staging and orchestration SQL checks. Simulated provider transport verifies ledger-only Purchase corrections, original bill identity, no stock payload, read-back after uncertain writes and no blind resend. This is not a live ERP acknowledgment.
- Sharing: 6/6 checks passed, including role/tenant/origin fences, private originals only when all pages are saved, original/generated-document separation and no inventory effect.
- The first sharing attempt failed before assertions: sandboxed `pg_ctl status` could not see the existing PID and attempted a start at default 55432. PostgreSQL reported a pre-existing shared-memory block for the private fixture. The scoped retry used the verified existing fixture port 55494 with process visibility and passed unchanged assertions. Both attempts are retained.
- The initial PDF suite passed value/dimension/wrapping/bounds assertions and nine-page pagination at the baseline revision. It does **not** certify visual parity. It rewrote the existing D01/pagination test artifacts. The corrected PDF implementation is covered by its later passing run and matching current implementation/test hashes recorded above.

## Corrected-code nonbrowser repeat

All sixteen assigned domain/integrity commands were repeated after the receiving, supplier/worklist and linked-history corrections. They passed unchanged safety assertions. The twelve domain/PDF checks use their existing isolated/memory fixtures. The four native race suites ran after recreating **only the four disposable databases created by this task**, with `DROP DATABASE` refusing active connections (no force); the main local Supabase database and original native fixtures were untouched.

Each repeat saves a SHA-256 manifest of every tracked **and untracked** application/helper/test source file at execution, plus the exact binary diff from `16c7af60`. The native-race commands share source-manifest hash `49d79a59e8bfda9e22b6d41f10f75477487b0984bff7f3402c67702ad2244f0c`. Later source/assets changes are represented by their own final build/e2e manifests rather than retrospectively changing this evidence.

| Suite | Exact test invocation (local password elided) | Result | Started UTC | Evidence in local log directory |
|---|---|---|---|---|
| `final-design-fidelity` | `npm run test:design-fidelity` | PASS · exit 0 | `2026-11-24T07:17:15.843896+00:00` | `final-design-fidelity.log`, `.json`, `.source-manifest.json` |
| `final-retail` | `npm run test:retail` | PASS · exit 0 | `2026-11-24T07:17:15.843967+00:00` | `final-retail.log`, `.json`, `.source-manifest.json` |
| `final-purchase-source` | `npm run test:purchase-source` | PASS · exit 0 | `2026-11-24T07:17:15.843966+00:00` | `final-purchase-source.log`, `.json`, `.source-manifest.json` |
| `final-smart-capture` | `npm run test:smart-capture` | PASS · exit 0 | `2026-11-24T07:17:15.842487+00:00` | `final-smart-capture.log`, `.json`, `.source-manifest.json` |
| `final-inventory` | `npm run test:inventory` | PASS · exit 0 | `2026-11-24T07:17:15.844869+00:00` | `final-inventory.log`, `.json`, `.source-manifest.json` |
| `final-accounting` | `npm run test:accounting` | PASS · exit 0 | `2026-11-24T07:17:15.844373+00:00` | `final-accounting.log`, `.json`, `.source-manifest.json` |
| `final-bridge` | `npm run test:bridge` | PASS · exit 0 | `2026-11-24T07:17:15.847865+00:00` | `final-bridge.log`, `.json`, `.source-manifest.json` |
| `final-share` | `npm run test:share` | PASS · exit 0 | `2026-11-24T07:17:24.996957+00:00` | `final-share.log`, `.json`, `.source-manifest.json` |
| `final-receiving` | `node --import tsx scripts/purchase-receiving-tests.ts` | PASS · exit 0 | `2026-11-24T07:17:15.858305+00:00` | `final-receiving.log`, `.json`, `.source-manifest.json` |
| `final-return-batch` | `node --import tsx scripts/purchase-return-batch-tests.ts` | PASS · exit 0 | `2026-11-24T07:17:15.856640+00:00` | `final-return-batch.log`, `.json`, `.source-manifest.json` |
| `final-financial-adjustment` | `node --import tsx scripts/purchase-financial-adjustment-tests.ts` | PASS · exit 0 | `2026-11-24T07:17:15.870116+00:00` | `final-financial-adjustment.log`, `.json`, `.source-manifest.json` |
| `final-entry-pdf` | `node --import tsx scripts/purchase-entry-pdf-tests.ts` | PASS · exit 0 | `2026-11-24T07:17:15.874500+00:00` | `final-entry-pdf.log`, `.json`, `.source-manifest.json` |
| `final-retail-concurrency` | `env THREADFLO_RETAIL_TEST_DATABASE_URL=postgresql://postgres:<local-password>@127.0.0.1:55422/threadflo_retail_20261024 npm run test:retail:concurrency` | PASS · exit 0 | `2026-11-24T07:17:57.617392+00:00` | `final-retail-concurrency.log`, `.json`, `.source-manifest.json` |
| `final-purchase-concurrency` | `env THREADFLO_PURCHASE_TEST_DATABASE_URL=postgresql://postgres:<local-password>@127.0.0.1:55422/threadflo_purchase_isolated_20261120 node --import tsx scripts/purchase-consolidated-concurrency-tests.ts` | PASS · exit 0 | `2026-11-24T07:17:57.502329+00:00` | `final-purchase-concurrency.log`, `.json`, `.source-manifest.json` |
| `final-identity-concurrency` | `env THREADFLO_PURCHASE_IDENTITY_TEST_DATABASE_URL=postgresql://postgres:<local-password>@127.0.0.1:55422/threadflo_purchase_identity_isolated_20261120 node --import tsx scripts/purchase-design-identity-concurrency-tests.ts` | PASS · exit 0 | `2026-11-24T07:17:57.625343+00:00` | `final-identity-concurrency.log`, `.json`, `.source-manifest.json` |
| `final-finance-concurrency` | `env THREADFLO_PURCHASE_FINANCE_TEST_DATABASE_URL=postgresql://postgres:<local-password>@127.0.0.1:55422/threadflo_purchase_finance_isolated_20261120 node --import tsx scripts/purchase-financial-concurrency-tests.ts` | PASS · exit 0 | `2026-11-24T07:17:56.631235+00:00` | `final-finance-concurrency.log`, `.json`, `.source-manifest.json` |

The receiving repeat includes new unresolved-location, mixed-unit and legacy colour/size-summary assertions. The return-batch repeat includes object/legacy-array return-reason serialization checks. The updated PDF repeat includes corrected HSN table density plus existing exact values/bounds/pagination assertions. Its content was not accepted solely from the passing structural suite.

## Additional existing Purchase helper suites

These checks were run because they exercise draft preservation, original retention, matching, location/variant partitions and return safety beyond the required command list. They ran during the receiving/PDF working-tree edits and their JSON logs retain the complete dirty-file list.

| Suite | Exact command | Result | Started UTC | Evidence under the same local log directory |
|---|---|---|---|---|
| `extra-branch` | `node --import tsx scripts/purchase-branch-tests.ts` | PASS | `2026-11-24T06:54:52.694653+00:00` | `extra-branch.log` |
| `extra-display-regression` | `node --import tsx scripts/purchase-display-regression-tests.ts` | FAIL · unchanged baseline source assertion | `2026-11-24T06:54:52.696919+00:00` | `extra-display-regression.log` |
| `extra-duplicate` | `node --import tsx scripts/purchase-duplicate-tests.ts` | PASS | `2026-11-24T06:54:52.696074+00:00` | `extra-duplicate.log` |
| `extra-flow` | `node --import tsx scripts/purchase-flow-tests.ts` | PASS | `2026-11-24T06:54:52.694420+00:00` | `extra-flow.log` |
| `extra-home` | `node --import tsx scripts/purchase-home-tests.ts` | FAIL · unchanged baseline source assertion | `2026-11-24T06:54:52.695126+00:00` | `extra-home.log` |
| `extra-invoice-upload` | `node --import tsx scripts/purchase-invoice-upload-tests.ts` | PASS | `2026-11-24T06:54:52.695190+00:00` | `extra-invoice-upload.log` |
| `extra-journey` | `node --import tsx scripts/purchase-journey-tests.ts` | PASS | `2026-11-24T06:54:52.695092+00:00` | `extra-journey.log` |
| `extra-partition` | `node --import tsx scripts/purchase-partition-tests.ts` | PASS | `2026-11-24T06:54:52.695629+00:00` | `extra-partition.log` |
| `extra-record-lifecycle` | `node --import tsx scripts/purchase-record-lifecycle-tests.ts` | PASS | `2026-11-24T06:54:52.706697+00:00` | `extra-record-lifecycle.log` |
| `extra-return-safety` | `node --import tsx scripts/purchase-return-safety-tests.ts` | PASS | `2026-11-24T06:54:52.730758+00:00` | `extra-return-safety.log` |
| `extra-reversal-plan` | `node --import tsx scripts/purchase-reversal-plan-tests.ts` | PASS | `2026-11-24T06:54:52.760862+00:00` | `extra-reversal-plan.log` |
| `extra-worklist-summary` | `node --import tsx scripts/purchase-worklist-summary-tests.ts` | PASS | `2026-11-24T06:54:52.726179+00:00` | `extra-worklist-summary.log` |

Two existing source-text assertions fail on unchanged baseline files:

- `purchase-home-tests.ts:14` requires `<PurchaseItemSearch` before the removed `ph-start-actions` wrapper. Its remaining assertions also describe hiding purchase search/selection, predating the approved consolidated P37 home. At this execution, the checked home and test blobs were identical to PR head (captured in the blob proof); subsequent home edits require a separate recheck.
- `purchase-display-regression-tests.ts:10` expects the old PDF literal `Supplier code: ${item.supplierCode` inside `purchase-share.ts`. Generated document rendering now lives in `purchase-entry-pdf.ts`; the checked share source and test were identical to PR head at this execution. The value-preservation PDF suite is separate.

Both failures remain visible; no assertion was deleted or weakened. Exact SHA-1 blob identity evidence: `/private/tmp/threadflo-purchase-strict-tests/baseline-helper-failures-source-proof.json`.

## Local database metadata verification

Read-only SQL against the named local Supabase container recorded all 111 migration versions (001–104 and seven Purchase migrations), eight Purchase event/cancellation/evidence tables with RLS enabled and no anon/authenticated SELECT/INSERT/UPDATE/DELETE grant, and twelve Purchase RPCs with invoker security and no anon/authenticated execution. The internal `bridge_capture_purchase_adjustment` trigger is definer-security and likewise denies anon/authenticated execution; its declaration was preserved. Saved query and output: `/private/tmp/threadflo-purchase-strict-tests/local-security-metadata.sql` and `local-security-metadata.log`. This checks installed local metadata; it does not claim hosted security-advisor acceptance.

## Reviewed supplier race and evidence-target extensions

Review found a real different-request-UUID supplier creation race. The separately reviewed `20261124072348_purchase_supplier_creation.sql` adds a Purchase-only invoker RPC with a request-UUID lock, exact saved-request replay before duplicate detection, then sorted scoped supplier-name/GST locks. It preserves historical duplicate rows and adds no global uniqueness rule. The existing seven Purchase migration file blobs were checked against `16c7af60` and remain unchanged.

The guarded local CLI applied only that pending migration at `2026-11-24T07:31:08.784559+00:00`; local migration count became112. Exact command/target/file hash/original-seven proof are retained in `reviewed-local-supplier-migration.json` and `.log`. The new permanent `scripts/purchase-supplier-concurrency-tests.ts` refuses any target except `127.0.0.1/threadflo_purchase_supplier_isolated_20261124` and refuses a nonempty fixture. Its final run (`supplier-concurrency-wait`,07:35:14UTC,exit 0,0.75s) explicitly held a winner transaction open, observed the competing backend waiting on an advisory lock in `pg_stat_activity`, committed the winner, and proved the waiting READ COMMITTED transaction saw it and rejected a second row. It also passed same-GST/name races, exact same-UUID replay, changed same-UUID conflict, historical overlap replay, tenant/role denial, service-only RPC grants and no Purchase/stock/accounting effects. Source manifest: `794bd93ae091382a0fac1845d4e95e776cd3365afda3c6cd6e18cbc5a179e6a1`.

Exact native command (local password elided):

```sh
env THREADFLO_PURCHASE_SUPPLIER_TEST_DATABASE_URL=postgresql://postgres:<local-password>@127.0.0.1:55422/threadflo_purchase_supplier_isolated_20261124 node --import tsx scripts/purchase-supplier-concurrency-tests.ts
```

Review also confirmed that credit-note evidence had only supported return targets. The independently reviewed `20261124073226_purchase_credit_evidence_targets.sql` keeps existing return linkage and adds original-Purchase or actual recorded-correction targets through nullable exclusive target columns and strict purchase/business/attachment validation. It writes documentary evidence only. At 07:35:46UTC the local CLI applied this migration solely to127.0.0.1:55422; count became113, latest version20261124073226. Both new/updated RPCs are invoker-security, deny anon/authenticated execution and permit service_role. Evidence: `reviewed-local-credit-target-migration.json`, `.log` and `reviewed-local-final-security-metadata.json`. The coordinator separately reviewed the final NaN/Infinity guard. At 07:44:13UTC its exact function/grants/notify segment was applied in one local transaction without repeating installed column changes. Final migration-file SHA-256 is `f2e35535e3f895019520906fe14ca1e6e9669a366f5ff45f53736ceea3db8f3f`; executed segment SHA-256 is `b186f9708d6af7dc8a08a3699ea8be76d44d4b8716969f2ad1a32cd5398b119d`. Read-only final SQL confirms113 versions, the installed finite guard, nullable exclusive target columns/FKs, eight RLS-protected event/evidence tables with no direct anon/authenticated grant, thirteen invoker RPCs plus the retained service-only definer trigger. Exact SQL/output: [final-local-security-metadata.sql](evidence/purchase/test-results/final-local-security-metadata.sql) and [output](evidence/purchase/test-results/logs/final-local-security-metadata.log).

The final supplied PGlite target suite also passed (`node --import tsx scripts/purchase-credit-evidence-target-tests.ts`, `reviewed-credit-evidence-targets`,07:40:34UTC,exit 0,1.52s). It installs the final migration into a fresh fixture and verifies original/return/correction targets, multiple distinct correction documents, exact replay, changed/foreign/mismatched-target refusal, attachment target matching, retained supplier-reference and return-amount guards, NaN/Infinity/invalid amount/date rejection, recovery fencing, roles/entity access and unchanged full source/stock/accounting/payment/return/correction records plus supplier account. Source manifest: `3f162db777a4cac26f648814c940d0c8253376d008ff1b97dbaaf7489c0ccce2`. The separate supplier PGlite suite passed at07:39:35UTC (`reviewed-supplier-creation`,exit 0,2.13s; source manifest `a7c37733d8704ccfc9d8600664d0bfa08546a88cf06312d31112e4131e31406e`). These fixture results are complemented by the final actual Auth/API/Storage and browser-form run below.

## Build and environment evidence

`npm run build` passed in the sanitized local-Supabase production environment in `final-local-build`, `final-stable-build` and `final-acceptance-build` logs. The last of these finished07:23:41UTC with exit 0 and application/assets manifest `ad94f612c473fc0d7fe656a3be47cf60eb12c9e70cb3ffa5908d9ebc7c7d8cfb`. Later supplier transaction and original/correction credit-evidence source changes mean these are intermediate compile results. These intermediate builds are superseded by the matching final-closed build and optimized3195 execution below.

During an intervening status refresh Docker Desktop stopped serving its socket after a host ENOSPC shutdown; the local API and DB were unavailable, and the attempted confirmed-build wrapper never reached `npm run build`. With explicit coordinating-agent authorization, only the stopped/stuck Docker Desktop control-plane processes were recovered through documented status/start/restart attempts, a normal app relaunch, then termination of its stuck backend after its VM had gone. The engine recovered with existing local data intact. No individual unrelated container, volume, config or hosted resource was changed; Docker itself restored existing restart-policy containers. Exact actions and failed attempts are recorded in `local-docker-interruption.json`.

## Previous closed-source optimized build and actual local full stack

The final closed-source `npm run build` passed with exit 0 in 87.52s,07:52:50–07:54:17UTC. It used `NEXT_DIST_DIR=.next-purchase-production`, the validated local Supabase API/DB, production Node mode and memory accounting adapter, with inherited hosted/provider/ERP credentials removed. The old3195 server was replaced only after its PID/worktree were verified. A fresh optimized server used `node scripts/purchase-local-review.mjs --production --no-build`, with a source/assets manifest equality guard before launch; login returned HTTP200.

The actual full-stack command then passed with exit 0 in 16.16s,07:54:48–07:55:04UTC:

```sh
env SUPABASE_LOCAL_CLI=/Users/maadhavangupta/.npm/_npx/aa8e5c70f9d8d161/node_modules/supabase/dist/supabase.js CHROMIUM_PATH='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' node --import tsx scripts/purchase-local-e2e.ts
```

This uses real browser login, authenticated operational APIs, local Auth/Postgres and private Storage with fictional records; it substitutes no API response. The Browser plugin was unavailable, so Playwright with installed Chrome was used through the testing skill's documented fallback.

- New supplier creation, exact and uppercase-UUID replay, malformed UUID400, unchanged saved identity, historical overlapping IDs preserved/searchable by token and full punctuation name, changed payload409, name/GST duplicate409, actual concurrent HTTP same-GST/name creation with one winner, and separate item identity for a different supplier using the same printed article.
- Real saved draft → review → received-items → genuine preview → confirm → same recorded purchase; partial stock with full ₹525 liability; original invoice date/full liability in return selection; later receiving exact replay and unchanged previous pieces/costs; supplier/article grouping across colours without Item Master overwrite.
- Actual source return and replay, kept-unit correction and replay with no stock mutation, later corrected return, original invoice/history metadata unchanged, exact saved return reason, and private role/unknown-record guards.
- Existing return-backed evidence remains intact. Original and correction evidence each passed actual authenticated upload/create/replay/resolve/reload, target-specific lists, private no-store download with exact byte/SHA-256 equality, changed file/target409, both-target400, unavailable/mismatched real-purchase target404, mismatched attachment409 and retained supplier/reference uniqueness409.
- **Both original and correction browser forms** were exercised through “Link another supplier credit note”, new fictional reference/date/document amount, the real PDF file input, actual upload and Link responses, correct saved target/file identity, cleared scoped pending request, then reload and private attached-document hash verification. The actual history API's returned hrefs reopened the correct original/correction evidence sheets. No financial amount was inferred from the documentary amount.
- Before/after comparisons include complete fixture-business/entity accounting rows, payments, supplier account, inventory units/movements, financial outbox and original/return/correction rows. API and browser documentary links left these unchanged. Anonymous private-file access and read-only target-list/file access were denied; origin/stale guards passed. Browser page errors and console errors were empty; checked widths 320/360/390/430/1440 had no document overflow.

Production code was committed afterward as `7f6b402f7d8536ed9a040a50c72e5454c9e7017a` (with migration/tests commit `60aa843`). All 1,436 built application/assets files were verified byte-identical to the committed content. The commands actually started from `16c7af60` plus their recorded dirty source manifests; no execution is retrospectively attributed to the later commit.

Previous application/assets manifest: `6af2de856503f685d9604854871be895004e8448059dbf880bb67c4440e5b121`. Previous full execution-source manifest: `6f898f806e21ed7f2fd4598cd8f7b779f97b08e72e691231918050f634ffd76a`. [Previous source verification](evidence/purchase/test-results/previous-final-closed-source-verification.json) preserves that checkpoint. [Previous fixture results](evidence/purchase/test-results/previous-final-closed-fixture-results.json) contain only fictional IDs/references and uploaded-file hashes. Final outputs: [build](evidence/purchase/test-results/logs/final-closed-production-build.log) and [actual full stack](evidence/purchase/test-results/logs/final-closed-local-e2e.log).

Earlier build passes, the14.17s API/UI-view pass, and the18.24s first browser-form pass are superseded by this matching final run. The source guard also correctly refused a server start after an intervening visual edit; it was rebuilt. Their results remain in the index with their actual source hashes.

## Earlier coordinating-agent checks and retained failures

At the earlier closed-source checkpoint, the coordinator supplied [exact command/environment arrays and directly observed exit statuses](evidence/purchase/test-results/previous-coordinator-results.json). Current repeated checks retain their own entries in the execution index. No start timestamps were invented and an empty log was not used to infer success.

| Check | Exact command / evidence | Observed result |
|---|---|---|
| Explicit app TypeScript | `npx tsc --noEmit --pretty false` | PASS · exit 0 at closed-source checkpoint and again after generated Next config restore; coordinator observed restored process41123 exit 0 |
| Focused lint | `npx eslint` with the exact35-file argument array in coordinator-results | PASS · exit 0 ·0errors,21warnings |
| Full repository lint | `npm run lint` | FAIL · exit 1 ·2errors,157warnings |
| Consolidated actual-route fixture browser | `node scripts/purchase-consolidated-browser-tests.cjs`; Chrome; `RETAIL_TEST_URL=http://localhost:3194`; output `/private/tmp/threadflo-purchase-strict-final` | PASS · exit 0 |
| Dedicated retail Purchase fixture browser | `node scripts/retail-purchase-browser-tests.cjs`; same recorded local environment | PASS · exit 0 |

The full-lint errors remain in unchanged archived `design_handoff_purchase_invoice/support.js`: deprecated ReactDOM.render at198 and assignment to module at1215. [Blob proof](evidence/purchase/test-results/archived-lint-source-proof.json) verifies that file still matches baseline. Focused lint does not change the full-lint failure status. Complete coordinator output is retained in the bundle's logs, including [post-restore explicit TypeScript](evidence/purchase/test-results/logs/previous-coordinator-threadflo-purchase-strict-tsc-restored.log). The coordinator stopped only the verified fixture server 3194, restored generated `tsconfig.json`/`next-env.d.ts` to baseline (both diffs clean), and repeated TypeScript successfully; final optimized 3195 remained available.

The two legacy source-text failures were rerun on the final-copy checkpoint at07:49:30UTC and still fail: `retained-home-source-assertion` at line14 and `retained-display-source-assertion` at line10. Their source manifest was `d13802421aa39c902127677c08702e66ae5e756ff88b8888afda52d11349d6a2`. Both original failures and fresh repeats are retained; no assertion was deleted or weakened.

The earlier closed-source review found nine visual failures. Subsequent presentation corrections and independent source-frame review are recorded separately in the current matrix, with previous screenshot bytes retained. Functional tests confer no visual PASS; unobserved states and external acceptance remain NOT VERIFIED.

Real mobile camera/OS share completion, physical printer/scanner reliability, hosted OCR/provider behavior, hosted migration behavior and live ERP acknowledgment remain **NOT VERIFIED**. A fresh `CHROMIUM_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" RETAIL_TEST_URL=http://localhost:3194 npm run test:retail:browser` attempt exited1 before Purchase, timing out after60000ms on unchanged Sales `.sv-products` in `scripts/retail-browser-tests.cjs:32`. Exact output is [retail-browser-aggregate-final.log](evidence/purchase/test-results/logs/retail-browser-aggregate-final.log). The dedicated Purchase suites were run separately and passed. The aggregate is not reported as passing.

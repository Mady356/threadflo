# Phase 7 and Sales V2 integration — test report

Work date: **23 November 2026, America/Los_Angeles**. Machine artifacts use UTC and can therefore show 24 November. Checkout: `/private/tmp/threadflo-phase7`; branch: `codex/vision-phase7-real-garment-validation`.

**Controlled pilot: NO-GO. Production activation: NO-GO. Real-saree empirical evaluation: NOT RUN.** Research remains `NOT_EVALUATED — insufficient independently reviewed real-garment evidence`.

This ledger distinguishes native database execution, local actor/API acceptance, real browser writes, rendered HTTP fixtures and read-only hosted metadata. A pass in one boundary does not establish acceptance at another. All generated business records and photographs used for execution are engineering fixtures; the actual model uses the checked-in kurta image. No merchant photographs, hosted migrations, deployments, production flags, live commercial mutations or model training were used.

## Final verification checkpoint

The final selection executed 35 commands. After the documented Phase 5B expectation correction, 34 passed and one retained failure remains: the operational wrapper correctly exits 1 for `test:sales:connected`. Its Production child passes, and unchanged PR #29 reproduces the same Sales failure. The original final-selection log is retained alongside the corrected reruns; an earlier wrapper exit 0 is not treated as child-test success.

| Final command / acceptance boundary | Result | Evidence |
| --- | --- | --- |
| Final broad regression selection |34 PASS, 1 retained FAIL after targeted reruns | [Machine ledger](phase7-regression-results.json); raw `regression-00.log`–`regression-34.log` in [evidence](phase7-evidence/) |
| `npm run test:integration:migrations` | PASS, 142 canonical migrations; complete-row hashes unchanged across 277 populated/pre-existing tables | [Final canonical-chain log](phase7-evidence/canonical-migrations.log); [ordered inventory and SHA256](phase7-migration-inventory.json) |
| `npm run test:vision-phase7:review-db` | PASS, full 142 migrations; 96 commercial tables' complete rows unchanged | [Final native review log](phase7-evidence/independent-review.log) |
| `npm run test:vision-phase7:dataset` | PASS | [Final dataset log](phase7-evidence/regression-31.log) |
| `npm run test:vision-phase7-worker-db` | PASS, latest shared chain/source revision and removal refusals | [Final worker contract log](phase7-evidence/regression-29.log) |
| `npm run test:vision-phase5b` | PASS final rerun; separate missing-worker and missing-retrieval refusal/zero-denominator assertions | [Rerun log](phase7-evidence/phase5b-rerun.log); earlier failure retained in `regression-03.log` |
| `npm run lint` | PASS, exit 0:0 errors /159 warnings | [Final lint log](phase7-evidence/lint-final.log); existing warnings remain |
| `npx tsc --noEmit` | PASS, exit 0 after complete typed worker-fixture correction | [Final empty-error log](phase7-evidence/typescript-final.log); [earlier TS2352](phase7-evidence/typescript-first-attempt.log) preserved |
| `npm run build` | PASS, exit 0; compiled in 14.0s; 323 static pages generated | [Final build log](phase7-evidence/build-final.log); earlier interrupted attempt retained below |
| Tested engineering commit and draft PR | Tested engineering `17372ef04a97c90643db94f624f9136066b80d7a`; [draft PR #36](https://github.com/Mady356/threadflo/pull/36) | No merge or deployment implied |

## Existing Vision, Passport and operational regression commands

The initial broad run is recorded verbatim in `/private/tmp/threadflo-phase7-results/results.json`, with numbered logs `00.log`–`32.log`. The table below reports that run and any specifically established rerun. Several legacy scripts use in-process SQL fixtures; those results are regression evidence, not substitutes for the disposable native PostgreSQL 17 migration-chain checks in the next section.

| Exact command | Executed result and scope | Initial log |
| --- | --- | --- |
| `npm run test:vision-phase4` | PASS: identity lifecycle, role/scope refusals, immutable history and revocation | `00.log` |
| `npm run test:vision-phase4:concurrency` | PASS: accept/revoke overlap is serialized and revoked evidence cannot survive acceptance | `01.log` |
| `npm run test:vision-phase5` | PASS: split/manifest, identity-space scoring, refusal and research governance fixtures | `02.log` |
| `npm run test:vision-phase5b` | PASS final rerun after splitting missing-worker and missing-retrieval exclusions: trusted roster, current pins, report/evidence immutability and independent-label adapter | `03.log` |
| `npm run test:vision-phase3b` | PASS initially; `node --import tsx scripts/vision-phase3b-tests.ts` also passed after worker changes | `04.log` |
| `npm run test:vision-phase6` | PASS: human product binding and read-only commercial source boundaries | `05.log` |
| `npm run test:vision-phase6b` | PASS: independent Passport approval, revision safety and provenance | `06.log` |
| `npm run test:vision-real-schema` | PASS on disposable PostgreSQL 17.11: numbered migrations 001–118, synthetic capture→region→worker publication→gallery→identity→product→Passport journey; scoped roles, no unwanted operational writes and legacy queue parity. This is SQL/actor acceptance, not a signed-in browser or camera journey | `07.log` |
| `npm run test:vision-flags` | PASS: feature refusal/off behavior | `08.log` |
| `npm run test:vision-worker-stage` | PASS initially and latest delegated rerun: successful/invalid semantic subprocess output, final stage publication and resident model protocol recovery | `09.log` |
| `npm run test:sales:v2:invoice-display` | PASS | `13.log` |
| `npm run test:sales:v2:collections` | PASS | `14.log` |
| `npm run test:production:contracts` | PASS | `17.log` |
| `npm run test:bridge` | PASS | `18.log` |
| `npm run test:ops-security` | PASS locally; does not clear the hosted production findings below | `19.log` |
| `npm run test:design-fidelity` | PASS for its existing contract fixtures; not complete Figma certification | `20.log` |
| `npm run test:inventory` | PASS | `21.log` |
| `npm run test:purchase-source` | PASS | `22.log` |
| `npm run test:retail` | PASS | `23.log` |
| `npm run test:smart-capture` | PASS | `24.log` |
| `npm run test:capture-v2` | PASS | `25.log` |
| `node --import tsx scripts/passport-tests.ts` | PASS | `26.log` |
| `node --import tsx scripts/passport-binding-tests.ts` | PASS | `27.log` |
| `node --import tsx scripts/passport-stock-summary-tests.ts` | PASS | `28.log` |
| `node --import tsx scripts/passport-photo-performance-tests.ts` | PASS | `29.log` |

Targeted delegated worker/scoring commands also passed: `python3 scripts/vision-model-timing-tests.py`, `node --import tsx scripts/vision-phase7-worker-tests.ts`, `node --import tsx scripts/vision-phase5-tests.ts`, `node --import tsx scripts/vision-phase5b-tests.ts`, and `node --import tsx scripts/garment-stage-tests.ts && node --import tsx scripts/model-process-tests.ts`. The timing tests use the real monotonic clock and synchronization boundary. Fixture payload tests remain explicitly engineering-only.

## Native PostgreSQL 17 migration, permission and concurrency evidence

Native migration tests create and destroy disposable loopback PostgreSQL 17 clusters. The harness supplies the Supabase roles/default ACLs, auth/storage scaffolding and pgcrypto in `extensions`. The unrelated legacy pgvector column is represented locally by a `real[]` domain because the extension is unavailable; Phase 3B gallery vectors use JSON. This limitation is not a claim that a local cluster reproduces every hosted Supabase behavior.

| Exact command / environment | Executed result | Evidence and limits |
| --- | --- | --- |
| `node --import tsx scripts/integration-migration-chain-tests.ts` | PASS final:142 migrations, 118 numbered + 24 timestamped; historical SQL unchanged, unique versions, canonical order, Sales A absent, invoice wrapper chain intact and valid indexes | [Final chain log](phase7-evidence/canonical-migrations.log). Every complete row across 277 pre-existing public tables is unchanged, including populated order/stock/reservation/issued invoice/allocation/receipt. Vision functions remain denied to client roles; security baseline denies client `apply_stock_delta` and both owner-rights views; every client-readable public table has RLS |
| `node --import tsx scripts/integration-operational-regression-tests.ts` | Production PASS on the full canonical disposable schema; connected Sales FAIL with `customer_scope_denied` | [Final operational log](phase7-evidence/operational-rerun.log); wrapper exit 1 preserves failing child status |
| `THREADFLO_BASELINE_REPO=/private/tmp/threadflo-sales29-baseline node --import tsx scripts/integration-operational-regression-tests.ts` | Connected Sales FAIL with the same `customer_scope_denied` at the same flow on unchanged PR #29 | [Unchanged PR29 baseline log](phase7-evidence/sales29-baseline.log). This establishes a retained baseline failure; it does not make that test pass |
| `PATH=/opt/homebrew/opt/postgresql@17/bin:$PATH node --import tsx scripts/sales-v2-native-parity-tests.ts` | PASS: unit vocabulary and all six parity guarantees on native PostgreSQL 17.11; simultaneous final invoices yield one commit and one explicit `order_revision_changed` refusal | [Sales test ledger](../sales-v2/test-results.md). Native race leaves quantities `[0,2]` and zero remaining demand; no second allocation/deduction |
| `node --import tsx scripts/vision-phase7-worker-db-tests.ts` | PASS latest delegated run, including full shared chain, unavailable timing, failed-job retry, append-only history, denied direct insert/UPDATE/DELETE/TRUNCATE, cross-business denial, revised/deleted source terminal refusal and stale extracted-output rejection | No actual model required for this contract run. Changed/deleted sources retain original queued revision/hash with null timing; a source removal cannot erase or refuse its historical audit row |
| `PYTHONDONTWRITEBYTECODE=1 THREADFLO_VISION_PYTHON=/Users/maadhavangupta/Downloads/CS/threadflo/.venv-vision/bin/python node --import tsx scripts/vision-phase7-worker-db-tests.ts --actual-worker` | PASS actual pinned worker on an earlier full shared schema: first unavailable attempt, then successful leased retry with exact persisted model/checkpoint/job/attempt attestation | [Native MPS measurement](phase7-native-worker-measurement.json). Actual engineering fixture, not real-garment evaluation |
| `PYTHONDONTWRITEBYTECODE=1 THREADFLO_VISION_DEVICE=cpu THREADFLO_VISION_PYTHON=/Users/maadhavangupta/Downloads/CS/threadflo/.venv-vision/bin/python node --import tsx scripts/vision-phase7-worker-db-tests.ts --actual-worker --output=docs/vision/phase7-native-worker-cpu-measurement.json` | PASS actual explicit-CPU retry and separate observed enqueue-to-claim timing | [Native CPU measurement](phase7-native-worker-cpu-measurement.json). Retry backoff was advanced explicitly by the fixture, so this is not a retry-delay benchmark |
| `node --import tsx scripts/vision-phase7-review-db-tests.ts` | PASS final native PG17 run; all 142 migrations; 96 commercial-table complete-row hashes unchanged | Verified live source revocation on an existing manifest and refusal of a strict gallery when any frozen member lacks current evaluation authorization, before cosine scoring; append-only review/exposure/adjudication, strict publication leaf-head and frozen-roster controls |
| `node --import tsx scripts/vision-phase7-dataset-tests.ts` | PASS final engineering dataset workflow | Includes photograph/garment leakage, frozen holdout pins, unavailable roster and authoritative review checks; no real garments |
| `node --import tsx scripts/vision-phase7-scale-tests.ts` | PASS engineering size/revocation/concurrency assertions; measured local latency remains unsuitable for a pilot SLA | [Scale evidence](phase7-scale-evidence.json), `/private/tmp/threadflo-phase7-scale.log` |

The Sales unit/parity and existing fulfilment/order suites were also executed as targeted engineering regressions: `node --import tsx scripts/sales-v2-units-tests.ts`, `node --import tsx scripts/sales-v2-phase-a-parity-tests.ts`, `node --import tsx scripts/sales-v2-fulfilment-tests.ts`, and `node --import tsx scripts/sales-order-tests.ts`. Their PGlite results are separately labeled in the [Sales ledger](../sales-v2/test-results.md); the native parity suite repeats the substantive unit/parity assertions on PostgreSQL 17.

## Local actor HTTP acceptance

| Exact command / boundary | Result | What was actually verified |
| --- | --- | --- |
| `node --import tsx scripts/sales-v2-isolated-acceptance.ts` → `node --import tsx scripts/sales-v2-api-tests.ts` | PASS; API test exit 0 | Real Next routes/server authorization/tax recomputation backed by a fresh disposable native database, server at `http://localhost:3207`; hosted environment values blank. Anonymous token401, cross-origin 403, reviewed exact-piece invoice, lost-response same-SI recovery, idempotent replay, changed-payload 409, cross-entity 403, SO customer guard, scoped candidate search/cursor validation and custody replay |
| Real barcode GET and existing reserve/invoice routes used by barcode browser acceptance | PASS | Cost-free branch/business-scoped DTO, exact beyond-page lookup, not-found and unauthenticated refusal, unchanged reservation counts on reads, stale reservation 409/no partial hold, successful original reserve and invoice commands |

Evidence: `/private/tmp/threadflo-phase7-api.log` contains the API result JSON and `API_RESULT PASS exit=0`. Development tokens identify fictional local actors through the existing test adapter. This is not a current Supabase JWT/session, hosted RLS/Storage or real signed-in employee acceptance test. Token values and environment secrets are not copied into this document.

## Real browser and rendered-fixture browser evidence

The Browser plugin was unavailable. These runs used Playwright with system Chrome, `CHROMIUM_PATH='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'`. Browser screenshots are representative workflow evidence, not full-device coverage, hardware capture or complete Figma certification.

| Exact command / boundary | Executed result | Evidence and precise boundary |
| --- | --- | --- |
| `npm run test:sales:v2:live-browser` against the isolated actor/API environment | PASS final rerun | `/private/tmp/threadflo-phase7-live-browser-final.log`: actual browser→Next→native PG; anonymous customer, reviewed exact piece 1,050 UPI invoice, deliberately lost committed response, recovery of the same SI, original-operation replay, one SI/receipt/stock exhaustion. The employee uses the local actor adapter. Optional bootstrap/photo/naming/ERP reads are explicit fixtures; financial and stock commands are real |
| `npm run test:sales:v2:barcode-live` against the same disposable actor/API environment | PASS | `/private/tmp/threadflo-sales-v2-qa/barcode-live/evidence.json`; 390×844 and 1280×900, beyond-page exact barcode made selectable, missing code, stale revision refusal and refreshed reserve, ordinary checkout and one allocation/deduction. Expected console/HTTP failures are exactly one stale reserve 409 and two initial new draft 404 reads; other HTTP failures, page errors and actual framework overlays fail the harness |
| `PHASE7_UI_BASE=http://localhost:3208 node scripts/vision-phase7-review-browser-tests.cjs` | PASS final expanded reviewer/adjudication fixture run | [Committed evidence](phase7-review/evidence.json) and desktop/mobile screenshots: blind-only request usage, no predecision label/suggestion in view/payload, own uncertain judgment/description, duplicate-edit refusal, visible disagreement and explicit human adjudication. HTTP routes and source image are mocked engineering fixtures; no SQL, Supabase auth, camera or empirical validation is implied |

## Actual worker measurements and observed failure

| Execution | Actual observed value | Interpretation |
| --- | --- | --- |
| Checked-in kurta crop, standalone pinned CPU worker | 144.446959 ms model-only; 4992.117 ms subprocess including startup | [Standalone artifact](phase7-worker-fixture-measurement.json). Loading/preprocessing/transfer/IPC are excluded from the model-only interval |
| Full native leased retry, MPS | 11190.5965 ms model-only | [Native MPS artifact](phase7-native-worker-measurement.json). Cold/contended accelerator execution; one observation is not an accelerator comparison or SLA |
| Full native leased retry, explicit CPU | 57.037625 ms model-only; observed first enqueue-to-claim difference 3 ms | [Native CPU artifact](phase7-native-worker-cpu-measurement.json). Queue time is reported separately and never substituted for model latency |
| Full existing kurta pipeline | Whole-job elapsed 196,241 ms, one attempt, saved `needs_review`, 53 regions; SAM2/DINO evidence persisted | [Garment evidence](phase7-garment-worker-evidence.json). Actual existing worker on the checked-in fixture; whole-job duration is not model-only timing |
| Qwen semantic stage in that pipeline | **FAIL for semantic completion**: existing 180-second timeout, `model_timeout`, semantic unavailable, 0 proposals | Basic output and lease ownership survived; this proves bounded failure handling, not semantic/model success |
| `node --import tsx scripts/garment-integration-tests.ts` in that prepared minimal fixture | **FAIL**: original `colour.primary='green'` proposal assertion absent after timeout; later assertions **NOT RUN** | Assertion was retained. Do not equate `garment-kurta-local.ts` exit 0 with complete integration acceptance |

The actual garment run used a new minimal database prepared by `node --import tsx scripts/garment-local-db.ts`, then `node --import tsx scripts/garment-lease-tests.ts`, `node --import tsx scripts/garment-kurta-local.ts` and `node --import tsx scripts/garment-integration-tests.ts`. Setup, leases and kurta completion exited 0; integration exited 1. The lease suite passed independent-process heartbeats, simultaneous claims, expiry/recovery, stale-owner fencing, lost-response reconciliation, deadlines, killed-process partial-output preservation, cancellation, client refusal and tenant capacity. This minimal migration 031 fixture is distinct from the full-chain native worker tests above.

At 2,000 eligible synthetic references, the latest recorded native scale run measured snapshot 5,536 ms; retrieval samples5768/2340/5654/4725 ms; four concurrent queries 5,573 ms; revoked-source recheck 16 ms. The sample is small and the laptop was contended by other compilation. No hosted/API p95, realistic garment diversity or production multi-user throughput is established. Keep the existing architecture and obtain quiet target measurements/EXPLAIN before a separate performance decision.

## Hosted read-only security verification

The root used connected Supabase security-advisor and read-only catalog/migration metadata tools. This was not a shell test or a privileged-function invocation. Exact project metadata and advisor responses are preserved in [phase7-target-security-evidence.json](phase7-target-security-evidence.json), checked at `2026-11-24 06:19:41 UTC`.

| Target / probe | Status | Actual observation |
| --- | --- | --- |
| Production `hedaspnaeqwekzdeuukd`, PostgreSQL 17.6 | **FAIL — P0 rollout/pilot blocker** | `apply_stock_delta` is SECURITY DEFINER and executable by anon/authenticated; its body does not mention `auth.uid()`. Both `stock_by_location_view` and `product_current_status_view` are client-readable and lack `security_invoker` options |
| Production readable-table RLS catalog query | PASS for this narrow property | No client-readable public table without RLS was returned. This does not negate the function/view exposures |
| Production migration history | Actual discrepancy recorded | 16 entries; latest `20261119065544`, unlike the local canonical 142-migration chain. Do not reset or blindly replay that history |
| Production advisors | Findings retained |2 security-definer-view errors; mutable function paths, public extension, client-executable definer-function and leaked-password-protection warnings. See artifact for exact objects/counts |
| Staging `zfxfdnwidxkwbznmnwoy` | **BLOCKED** | Advisor returned no findings, but direct catalog probe could not access the database. Empty advisor output does not establish target safety |

No hosted functions were invoked, business rows or photos read, migrations applied, grants repaired or commercial state changed. Target-specific remediation and authenticated permission verification require a separately authorized owner plan. Disposable local baseline success does not clear current production.

## Earlier attempts retained without misclassifying final outcomes

| Earlier attempt | Observed result | Subsequent handling |
| --- | --- | --- |
| Initial `npm run test:garment-leases` without explicit local DB | Exit 1, missing service-role configuration (`10.log`) | Setup refusal; rerun against a fresh minimal loopback database passed. No hosted credentials were added |
| Initial `npm run test:garment-integration` without local DB | Exit 1 at `assert.ok(db)` (`11.log`) | Setup refusal superseded by the prepared-fixture run; that later run has the distinct retained green-colour failure |
| Initial `npm run test:production` / `npm run test:sales:connected` without local DB | Explicit-isolation assertion refusals (`16.log` / `15.log`) | Rerun with full canonical disposable schema: Production PASS; connected Sales retains `customer_scope_denied` |
| Initial `npm run test:sales:v2` | Stopped at `sales_v2_unit_validation_anchor_missing` (`12.log`) | Migration anchor corrected to the inspected private normalizer. Targeted native parity and final broad Sales V2 suite passed |
| Unit/custody fixture discovery | Existing `service` unit was absent from the first vocabulary | Classified and covered with vocabulary/custody/API regressions; no security baseline or assertion weakened |
| Initial pooled native comparison probe | Temporary-table lifetime did not match pooled connections | Changed the disposable test probe to ordinary fixture tables; subsequent native comparison passed |
| Initial lint | Exit 1, parser error in `sales-v2-phase-a-parity-tests.ts`,159 warnings (`30.log`) | Parser corrected; final lint exits0 with0 errors /159 warnings |
| SQL/source-authorization edit during development | Syntax error near reserved variable `authorization` | Renamed to `source_auth`; subsequent full native worker run passed. Later source-authorization changes still require final root review verification |
| Initial live Sales browser | Existing5-second Checkout expectation expired while the cold page still showed “Opening visit…” (`/private/tmp/threadflo-phase7-live-browser.log`) | Final unchanged-flow rerun passed; initial timing failure remains recorded |
| Initial barcode browser attempts | Cold-load timeout, ambiguous empty route-announcer alert, development-toolbar/overlay selector and optional minimal-fixture reads | Narrow application assertions and explicit optional read fixtures; final real financial/stock flow passed with exact expected 409/404 accounting |
| Initial TypeScript | `npx tsc --noEmit` exit 0 (`31.log`); delegated intermediate typecheck also exit 0 | Final attempt found a partial GarmentJob test fixture cast; corrected-fixture typecheck recorded in the final checkpoint |
| Initial production build | Exit 143 after 665 seconds (`32.log`) | Deliberately terminated to reduce contention; it is an interrupted attempt, not a completed compiler/test failure or build pass. Uninterrupted final build passed; see checkpoint |
| Final broad Phase 5B migration test | Earlier expectation required `retrieval_unavailable` despite worker evidence being unavailable | Test now separately asserts earlier `worker_execution_unavailable` and unavailable retrieval with available engineering worker attestation; both keep zero scored/novel totals. Full Phase 5B rerun passes |
| Operational wrapper result propagation | Earlier wrapper exited0 although it correctly printed a failing connected-Sales child | Wrapper now propagates exit 1; final rerun retains Sales FAIL and Production PASS. Original wrapper log is not an all-green acceptance result |
| Sandbox-only process/socket restrictions | `tsx` IPC and native cluster startup initially unavailable inside sandbox | Used existing `node --import tsx` entry points and authorized local-only execution; no hosted fallback or safety check disabled |

## Unexecuted acceptance requirements

| Requirement | Status and reason |
| --- | --- |
| Independently reviewed authorized real-saree retrieval; dataset composition/exclusions and representative accuracy/novel behavior | **NOT RUN**: no authorized real-garment dataset or actual independent reviewers supplied. Fixtures and worker timing cannot establish recognition accuracy |
| Real hardware-backed camera capture | **BLOCKED / NOT RUN**: neither fixture upload nor mocked image response verifies camera hardware |
| Current real signed-in employee journey, Supabase JWT/session role matrix and Storage policies | **BLOCKED / NOT RUN**: local development actor/native SQL checks are separately reported; historical signed-in audit evidence is not rerun evidence |
| Complete employee capture→reference→retrieval→identity→product→independent Passport approval browser journey | **BLOCKED / NOT RUN** at the required real-auth/device boundary; numbered-schema SQL fixtures cover its engineering contracts |
| Quiet representative staging/production load, latency budget, retry-delay distributions, monitoring/alerts and rollback/disable rehearsal | **BLOCKED / NOT RUN** for target acceptance; only the bounded local measurements and failure tests above were executed |
| Hosted migration approval/application, production feature activation, pilot launch or research approval | **NOT RUN and not authorized** |

Open failures are production security exposure, the connected-Sales baseline rejection and the kurta semantic/colour integration failure. None changes the human research gate or authorizes rollout.

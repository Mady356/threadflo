# Sales V2 verification results — 23 November 2026

## Cancellation and delivery continuation after local0a7bd67 — in progress

Cancellation PGlite/native19-file chain passes (`cancellation-final-domain.log`, `cancellation-native.log`). Actual local HTTP (`cancellation-api-4.log`) creates the SO/3000 advance, explicitly permits Partial delivery, invoices3 with2000 advance+1150 real recorded UPI, holds1 remaining ready unit and cancels only2 open units. It proves1000 still unapplied, exact hold release, original SI/PRD/invoiced quantities/cash/stock history unchanged and one durable Production-review obligation. No hosted writes. Early fixture failures correctly enforced current customer mobile, Together delivery and separate handover; those guardrails were not weakened.

Optimized build after correcting the retained trigger passes (`cancellation-delivery-build-2.log`). The earlier failed build remains described below; it is not substituted for visual evidence. Current native comparisons and operational state tests remain separate from compilation.

Final checkpoint checks also pass: restored-config sequential TypeScript (`cancellation-delivery-baseline-tsc.log`), lint0 errors/140 warnings (`cancellation-delivery-final-lint.log`), complete default Sales domain chain including both new cancellation/recovery suites (`cancellation-delivery-final-domain.log`), and design ownership/existing Production SQL regression (`cancellation-delivery-final-design.log`). No lint suppression or dependency change. File20 is a separate following read-projection work item, not part of this19-file tested checkpoint.

`cancellation-browser-final.log` passes native O20/O21 geometry, fonts/primary colour, loading/unavailable/stale/custody/zero-advance states, Keep open, lost committed response then reload/later403/exact identity recovery, saved result reload, both navigation actions and320px long-name handling. Actual React routes, fictional HTTP; database evidence above is separate. Direct native comparisons are under the QA root. The advance link currently opens the actual retained ledger; dedicated refund/retain/credit aftercare is not finished, and no new Order-header entry was invented.

`delivery-preference-browser-2.log` passes native411px F02/F31 Sheet, exact20px SVG,19px Manrope heading and44px controls; choice/keyboard/Cancel/Close/Escape write nothing, explicit Save only, saved reload, short viewport, corrupt recovery and lost response/stale absence/later403 preserving the original request. Whole fulfilment background remains in the next visual audit. `sales-v2-fulfilment-recovery-tests.ts` checks scoped retained identity and first-attempt-vs-later-rejection behavior. Current broad Sales domain/design regression and lint pass (`cancellation-full-domain.log`, `cancellation-design-final.log`,0 errors/140 warnings in `cancellation-lint.log`), before the later delivery-recovery helper additions. The first current build caught a second retained legacy Cancel trigger still naming the removed sheet; it now routes to the same native cancellation page. It is not reported as a passing build.

## Current continuation after local b5d8a27 — in progress

These checks cover the current source/finance/planning continuation, not all386 merchant states. They supersede older fail-closed notes only for the named implemented cases. No main push, hosted migration, deployment, merchant document upload or external inference occurred.

| Boundary | Result / local log |
| --- | --- |
| All62 Sell/checkout states | PASS `source-return-62-state-browser.log`; actual routes with fictional HTTP, not DB persistence evidence |
| Current full Sales V2 domain chain, including attachments/retained finance/plan overview/new planning/return and legacy-display helpers | PASS `source-planning-freeze-domain.log`; all new helper assertions are included, not run only as optional scripts |
| Native18-file planning fixture | PASS `demand-planning-native.log`: partial separate allocations, execution wording vs immutable original, no stock/job effect, replay/hash and default-deny |
| Native retained-unit return/correction and race | PASS `kept-corrections-native-race.log`: both directions, successive credits/returns, zero, classification/tax/paise and source locking |
| Actual HTTP/native PG attachment + Production read | PASS `attachment-planned-instructions-api.log`: verified generated original bytes, exact source/claim, separately reviewed plan wording, Production-only linked allocation read, wrong plan/item rejection and old source evidence retained after revision |
| Restricted Production employee, not owner | PASS `production-role-attachment-verified-api.log`, server3202: exact saved actor900001 has role production and one-store grant. Eligible current Make originals open before planning; full planning removes that authority and the exact saved allocation remains readable. Wrong store403, wrong line/plan/item404, general Sales and upload401. Server-only fixture role selection cannot be supplied by a browser or activate against hosted/production configuration |
| Actual HTTP/native PG retained-unit correction | PASS `kept-correction-api-3.log`: original3150 = returned1050 + ADJ100 + later returns2000; exact replay, no duplicate stock effect, unchanged SI |
| Operational native planning UI | PASS `demand-planning-canonical-browser.log`:390×844, six native-state captures, selection/deselection, compatibility, partial quantities, staged execution instructions, draft reload, lost response then403 then exact-op recovery, real Job Issue entry. HTTP responses are fictional; SQL is independent |
| Actual browser / real local HTTP transport / native PG correction + zero physical return | PASS `kept-correction-zero-return-live-2.log`: review shows two kept units/2100→2000, explicit eligibility, dropped committed response/reload/read recovery; a further explicit full credit then both units physically returned with no new payment/payable and no render crash. Source issuance is synthetic SQL setup, not checkout UI evidence. Bootstrap/optional non-Sales reads alone are fictional |
| Existing refund browser regression | PASS `return-value-refund-browser-2.log`: review/cancel/credit, payable, partial/split actual refunds, lost response/reload/later403/exact replay, no second physical return;390/320px |
| Current order UI and private evidence controls | PASS `source-return-order-browser.log`: native saved/partial/full/ready-only next actions, original instructions and four media kinds, invalid/retry/retained-file and short-screen controls, revision/impact guards and zero unexpected console errors. Fictional HTTP, not database persistence |
| Design ownership + existing Production SQL regression | PASS `source-planning-design-fixed.log`; new action appearance moved to canonical approved.css rather than suppressing the audit |
| Build | PASS `source-planning-final-build-2.log`, optimized source compilation, lint/types/static routes after the return/display and scoped Production changes. The earlier failed build caught a real duplicate-spread TypeScript assumption in legacy display defaults; explicitly partial input types fixed it |
| TypeScript | PASS `source-planning-baseline-config-tsc.log` after restoring the original tracked config. An earlier concurrent check raced Next rebuilding its generated route files; that TS6053 log is not a source failure or a pass. Typecheck is now sequential after build |
| Lint | PASS `source-planning-final-lint.log`,0 errors /140 warnings; no rule suppressed |

Failed attempts remain visible: planning first cold compilation timed out; the task's UI server alone was restarted with a separate cache/bounded heap. Missing shared task CSS and a textarea accessible-name mismatch were real UI bugs and were fixed. The first broad design audit caught action appearance outside its canonical owner; definitions were moved, not allowlisted. The live source fixture exposed a real missing-browsing-fields crash after recovery; display defaults now preserve the untouched original invoice/tax/history and original timestamps/operator without inventing financial facts. An incorrect fixture active store caused a correctly denied403 and was corrected in the fixture, not bypassed or hidden. Early API assertions used a nonexistent event_id movement column and the wrong nested basis field; the corrected real-schema assertions passed.

Full PDFs/device/physical printer, all correction/result frames, remaining Sales families, staging restore/schema drift and the separate app-wide audit remain open. See acceptance.md and visual-review.md; these tests are not a release declaration.

Earlier pushed functional commit: **`48e92b52fdf8cb91e6fc217579a78eae73a9a939`** (native Collections, immutable linked receipts, protected export/print). Earlier `4c661db` invoice-index/details/lint evidence and earlier `bea5e2c` / `5529ac4` evidence remain scoped below. Documentation/evidence is committed afterward. Main baseline `8a84da0cf467e9940937805f78420a1aab0f3da0` was checked again; Production dependency `fe7cf6d6dcd611307e7bc79a4dcfda2c7269bc7c` (PR #23). This is a draft implementation, not a release declaration. No earlier failure is treated as a final pass.

## Collections follow-up at48e92b5

| Command / scope | Result and local log |
| --- | --- |
| `npm run build` at the functional commit | PASS, `collections-build-tested-commit.log` |
| `tsc --noEmit --pretty false` | PASS, `collections-tsc-freeze.log` |
| `npm run lint` | PASS,0 errors /134 warnings, `collections-lint-freeze.log` |
| `npm run test:sales:v2:collections` | PASS, `collections-suite-verified.log`: actual-money unit/PDF checks, PGlite finance and privilege regressions |
| Finance on fresh native PG fixture `_collections_o` | PASS, `collections-finance-native-o.log`: Meera32000−100−12000−8000−11900=0, actual receipts31900; two authorised collectors race at the same reviewed revision, one commits, stale loser leaves no receipt/sequence; unchanged replay returns the same immutable receipt; no original-invoice/stock rewrite |
| Privileges on fresh native PG fixture `_collections_n` | PASS, `collections-security-native-n.log`: RLS/default-deny, immutable source, no service-role legacy bypass; no hosted advisor claim |
| Mocked-HTTP actual UI browser | PASS, `collections-browser-freeze.log` plus stronger `collections-browser-console.log`,390×844/320×720; explicit amounts, overcollection gate, split/ref draft retention, review cancel with no write, reload after lost committed response opens the exact RC, receipt/detail/share/preview/history, stable explicit Bridge print retry, native-share cancellation; exact asset/field/review geometry and console-health assertions. **Not** database persistence evidence |
| Actual browser → real Next API → native PostgreSQL | PASS, `collections-live-freeze.log` plus strict-console `collections-live-console-verified.log`: named1050 invoice + actual initialUPI200, Cash/Bank600 collection, Bank250 final; dropped committed response + exact replay;2 RC documents,4 real method rows, due0; one original sale/stock exhaustion; real PDF, absent receipt404 and unauthorised401. Bootstrap/optional photo/naming-rule/ERP status reads alone are fixtures |
| Existing invoice browser | PASS, `collections-invoice-regression.log`; old payment-sheet expectation deliberately replaced with native full-page/blank actual amount/disabled-zero/back/no-write assertions, not weakened |
| `npm run test:sales:v2:invoice-display` | PASS, `collections-display-regression.log` |
| `npm run test:design-fidelity` | PASS, `collections-design-tested-commit.log`; static shared-control checks and existing final-redesign/Production SQL; not all-screen parity |
| Registry | PASS, `collections-registry.log`:37 merchant representatives with documented deviations,349 unverified,10 reviewer-only exclusions; zero fully certified merchant states |

Reference/App screenshots add9 comparison pairs (24 total) in `visual-review.md`. New layouts reuse canonical shared controls and exact native assets. Measured amount field x18/y299/w354/h52, header74, footer y721/h123, review y414/h430. No hosted migration/deployment, Figma/Drive write, external accounting send or model call.

Earlier failed attempts are retained, not relabeled: `collections-live-first.log` caught an omitted fixture customer phone (fixed fixture, unchanged customer guard); `collections-browser-focused-first.log` matched both page and section headings (scoped locator); `collections-browser-final.log` / `collections-browser-debug.log` caught a real grouped-currency focus/editing bug (fixed without changing expected8000); initial PDF subset render dropped glyphs despite valid extracted text; the Indic-only run exposed the missing already-installed generator runtime. Full fonts/runtime fix were rerendered, including Hindi/long references. PDF light-axis/static-weight template fidelity remains explicitly open, not passed by text extraction. Staging restoration, real phone share, physical paired printer, role/load matrix and the remaining349 states remain unverified.

The stricter `collections-live-console.log` run also exposed two503 responses from the optional global `/api/item-naming` read outside the minimal Sales fixture. That exact GET now has an explicit naming-rule fixture; no real Sales response or console error is blanket-suppressed. `collections-live-console-verified.log` is the final passing run with `consoleErrors: []`.

Full command logs: `/private/tmp/threadflo-sales-v2-qa/logs/`. “Passed” is limited to each test's assertions. A successful build/static inventory is not visual parity. No hosted credentials, documents, migration writes or model requests were used.

## Native invoice-index/details and lint follow-up

The owner rejected the proposed Other actions entry after viewing it. It is
removed entirely from the ordinary invoice-history screen, not silently approved.
The source template runtime's obsolete render fallback/module variable and stale
memo were fixed without suppressing ESLint rules. React18/CommonJS behavior is
separately exercised with local modules and no external network.

| Command / boundary | Actual result | Log |
| --- | --- | --- |
| `npm run build` at `4c661db` | PASS, optimized build plus lint/type/static route validation; existing warnings remain | `build-approved-final.log` |
| `npm run lint` | PASS, exit0;0 errors /135 existing warnings | `lint-removed-actions-final.log` |
| Direct `tsc --noEmit --pretty false` | PASS | `tsc-approved-final.log` |
| `npm run test:sales:v2:invoice-display` | PASS, original source amount/credit projections plus new invoice-only read/pagination/scope fixture | `invoice-display-approved-final.log` |
| Native PostgreSQL invoice-index fixture | PASS,26 original sources, unpaid beyond first20, All/Outstanding/Paid before paging, literal input, original source records separate, actor/entity/default-deny and no read-side writes | `index-native-parity.log` |
| Actual invoice/browser contract | PASS,390×844 and320×720; Manrope actually loaded; task heading18px/600/normal tracking;19px index heading;18px gutters,44px search,88px row,123px footer; exact assets; I05/back/preview links; no Other actions/extra scan/draft entry; populated/empty/loading/error/retry and no command writes | `invoice-approved-final.log`; `invoices/results.json` |
| Actual browser→Sales API→native PG | PASS, one reviewed1050UPI SI, dropped committed response and same-source recovery/replay; native invoice history search and Paid/Outstanding use real read API, no list HTTP stub | `live-browser-parity.log` |
| Shared foundation browser regression | PASS, workers/suppliers/customers/employees/godowns/items creation/editor/cancel, source search and loading/error, Settings/admin/logout, Sales real-data edge states and restored staged filter sheet; no runtime errors or mocked command writes | `foundation-browser-parity-final.log`; `shared-foundation-final/results.json` |
| `npm run test:design-fidelity` | PASS after correcting a newly introduced action-appearance ownership rule; original regression assertion retained | `design-parity-rerun.log` |
| `npm run test:sales:v2:registry` | PASS,28 implemented-deviates /358 unverified /10 reviewer exclusions; zero merchant parity certification | `registry-parity-final.log` |
| Archived invoice-preview browser runtime | PASS, React18 createRoot and CommonJS exports; no external network/runtime error | `handoff-runtime-parity-final.log` |

Earlier attempts are retained: `design-parity.log` caught a new recovery-button
min-height rule outside the canonical appearance owner; the rule was corrected.
`index-browser-parity.log` caught an ambiguous alert assertion also matching
Next's route announcer; the assertion now targets the application's alert.
`invoice-final-parity.log` timed out on a workspace load during concurrent local
compilation. An initial broader browser run was canceled, then rerun successfully
alone. Two final-start attempts hit the local server restart/sandbox port-binding
failure, not a successful verification. The permitted server and unchanged final
interaction assertions passed afterward. No failed run is presented as passing.

Four new native/app pairs bring the review ledger to15. They do not establish full
396-state acceptance. All seven forward migrations were installed in a fresh native
invoice-index fixture; the API fixture received only the new read RPC. No hosted
schema/merchant data write, main merge or deployment occurred. Current open items
remain in [acceptance.md](acceptance.md); the earlier27-point audit remains separate.

## Drive-authority / issued-invoice follow-up

The owner supplied the accessible Drive Brain to replace unavailable Notion.
Relevant native sources were read; `AGENTS.md` and [source-authority.md](source-authority.md)
now record that choice and scoped V1/V2 precedence. No remote Brain edit occurred.

| Command / boundary | Actual result | Log |
| --- | --- | --- |
| `npm run build` at `bea5e2c` | PASS, including TypeScript; existing warnings only | `build-drive-invoices-tested.log` |
| `node node_modules/typescript/bin/tsc --noEmit --pretty false` | PASS after correcting missing fields in the new test fixture | `tsc-drive-invoices-final.log` |
| `npm run test:sales:v2:invoice-display` | PASS; source gross vs settled bill-discount basis, no current-rate substitution, unknown original stays unknown; actual money/credit/advance/refund separation, persisted-event grouping and paise sums | `invoice-display.log` |
| `node scripts/sales-v2-invoice-browser-tests.cjs` | PASS at final code; 390/320px, native assets/geometry, split event, adjusted due, advance application distinct from cash, unpaid/long name, preserved Return/Correct links, no writes on view/history/Share/details/payment draft | `invoice-browser-final.log` |
| `npm run test:sales:v2:live-browser` | PASS at committed snapshot; actual browser→API→native PG, one SI/UPI/stock deduction, dropped committed response and exact original-operation recovery | `live-browser-drive-tested.log` |
| `npm run test:sales:v2` | PASS during follow-up; unchanged local SQL/security suites, all six migration sources; display helper has its separate final test above | `sales-v2-drive.log` |
| `npm run test:sales:v2:browser` | PASS all four suites during follow-up. The invoice suite was rerun after final bill-discount/source-fixture refinements; other three do not exercise that new wholesale-only helper | `sales-v2-browser-drive.log`, `invoice-browser-final.log` |
| `npm run test:design-fidelity` | PASS, including final-redesign and actual Production SQL assertions | `design-fidelity-drive-tested.log` |
| `npm run test:sales:v2:registry` | PASS;24 implemented-deviates,362 unverified,10 reviewer-only exclusions; no merchant certified parity | `registry-drive.log` |
| Focused ESLint on changed invoice/helper/tests | PASS, no errors; shared UI still has its existing native-image warnings | `lint-drive-changed-files.log` |
| `npm run lint` | FAIL, same two pre-existing support.js errors and136 warnings | `lint-drive-invoices.log` |

One first real-browser attempt timed out at its existing5s Checkout assertion
while the development server was opening/compiling; no invoice was issued by
that failed attempt. The unchanged test passed on a warm rerun and again against
the committed snapshot. Initial failure remains in `live-browser-drive.log`;
rerun in `live-browser-drive-rerun.log`. No assertion was removed or weakened.
The new browser initially could not launch Chrome inside the sandbox; the
permitted local execution passed afterward. These environment failures are not
presented as successful runs.

Three additional native/app pairs are in [visual-review.md](visual-review.md).
The retained action disclosure, native I05 details, receipt detail/share and
remaining Collections states remain incomplete. No new migration, hosted
schema/data write, inference, merge or deployment was performed in this follow-up.

## Earlier operational baseline (retained evidence)

| Exact command | Result | Log |
| --- | --- | --- |
| `npm run build` | PASS; existing Browserslist/Edge Supabase warnings | `build-latest.log` |
| `npx tsc --noEmit` | PASS | `tsc-current.log` |
| `npm run lint` | FAIL: two existing `design_handoff_purchase_invoice/support.js` errors (ReactDOM.render, assigning module), 136 warnings across existing app/native-image usage | `lint-latest.log` |
| `npm run test:design-fidelity` | PASS, canonical action stylesheet ownership retained | `test-design-fidelity-latest.log` |
| `npm run test:final-redesign` | PASS, including existing Production actual SQL | `test-final-redesign-latest.log` |
| `npm run test:workflow-corrections` | PASS | `test-workflow-corrections-latest.log` |
| `npm run test:workspace-navigation` | PASS | `test-workspace-navigation-latest.log` |
| `npm run test:sales-refunds` | PASS | `test-sales-refunds-latest.log` |
| `npm run test:implementation-package` | PASS; reports unverified existing coverage, not completion | `test-implementation-package-latest.log` |
| `npm run implementation:acceptance` | FAIL: 606 unverified, 22 missing, 2 partial / 630 app states | `implementation-acceptance-latest.log` |
| `npm run test:inventory` | PASS | `test-inventory-latest.log` |
| `npm run test:ops-security` | PASS | `test-ops-security-latest.log` |
| `npm run test:sales:v2` | PASS: cart identity, planning, finance, fulfilment, custody, references, original upload protocol, RLS/privileges | `test-sales-v2-latest.log` |
| `npm run test:sales:v2:registry` | PASS: 396 states, ten reviewer exclusions, existing tests for named representatives | `registry-latest.log` |
| `npm run test:design-fidelity:browser` | PASS, actual components with fictional HTTP fixtures | `test-design-fidelity-browser-latest.log` |
| `npm run test:sales-refunds:browser` | PASS, updated from rejected V1 to stronger minimal V2 assertions; no financial/recovery/QC assertions removed | `test-sales-refunds-browser-latest.log` |
| `npm run test:customer-accounts:browser` | PASS, fictional HTTP fixtures | `test-customer-accounts-browser-latest.log` |
| `npm run test:implementation-browser` | FAIL at existing Purchase heading expectation; stops before Sales | `test-implementation-browser-latest.log` |
| `npm run test:sales:v2:browser` | PASS: 390/320px core, aftercare and order flows; explicit payments, no default Cash receipt, reachable native intake primary | `test-sales-v2-browser-latest.log` |
| `npm run test:sales:v2:api` | PASS: real HTTP/authorization/recomputed tax/native PG; actual received-item search, cursor/length/unauthenticated validation | `api-i.log` |
| `npm run test:sales:v2:live-browser` | PASS: real browser/Sales APIs/native PG; anonymous unpaid issue blocked, explicit UPI, deliberately lost committed response → same SI, one receipt/stock exhaustion, exact replay | `live-browser-final.log` |

Browser commands used `CHROMIUM_PATH='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'`. UI fixtures used `FINAL_TEST_BASE=http://localhost:3198` or the existing suites' `THREADFLO_PACKAGE_TEST_BASE=http://localhost:3198`. Native HTTP/live browser used `SALES_API_TEST_BASE=http://localhost:3199`, the non-production loopback-only `THREADFLO_SALES_TEST_DATABASE_URL`, and a fictional test-token value. The Browser plugin was unavailable; regular Playwright was the recorded fallback.

## Native Postgres and concurrency

Loopback PG17 on port55498, empty databases with an explicit `threadflo_production_fixture_*` prefix. Fixtures abort if populated or not loopback. No existing database was cleared. Final six-migration API fixture was a **new** copy named `threadflo_sales_v2_test_i`; production mode rejects this adapter. The earlier g fixture is retained.

- Planning: original SQL backfill and 093 unique-index replacement; 6+4, 2+3, exact replay, stale/source/role checks, two actors competing for quantity. `scripts/sales-v2-planning-tests.ts` native planning run and later PGlite reruns.
- Finance: `finance-native-g.log`; Meera original32,000, ADJ100, actual12,000+8,000+11,900 =31,900, due0; immutable SI; equal-time successive corrections ordered by source revision. Paid correction settlement exclusivity, SC1,050+UPI900=1,950, two-actor grant conflict; exchange stock conflict rolls back original return and payouts.
- Fulfilment: `fulfilment-native-f.log`; explicit holds, together/partial gates, real PRD/allocation/JR **fixture lineage**, exact barcode race, advances allocated once, actual Purchase inward/receipt bridge. Does not claim full multi-SO Job Issue/Receive browser E2E.
- Customer custody: `custody-native-f.log`; photos/source line retention, generic SO edit blocked, explicit physical transitions, service SAC SI1,200 and UPI, separate handover, no merchant stock/barcode/jobs.
- Reference/overview safeguards: `references-native-h.log`; scoped original photos/size/version, exact affected-plan review, immutable PRD, old photo cleanup blocked, customer cannot switch after planning, original planned units retained, quantity cannot shrink below existing allocation. Final full suite uses the same migration files.
- RLS/privileges: `security-native-g.log`; every new source table RLS/default-deny, browser RPC execution denied, service legacy bypass revoked, immutable source tables lack service UPDATE/DELETE; public Product DTO excludes cost/private metadata. New h safeguards do not change that privilege model.
- Original-photo storage: `reference-upload-current.log` uses mocked private storage and in-memory image bytes; target/user binding, same-ID reserve/finish, no overwrite, type/size/hash, quota and no inference. **Not a hosted Storage integration test.**
- Received candidates: `candidate-paging-native-j.log`, native `sales-v2-candidate-paging-tests.ts`; actual 205-piece receipt, 100/100/5 pages, no overlap, beyond-page literal barcode search, bound input, current reservation filtering, missing receipt and tenant/role denial, no search stock movement. New read grant is denied to browser roles. HTTP boundaries in `api-i.log`; aftercare browser verifies remote search, failed next page/original retry, no-results and no command writes. Optional ERP connection status is stubbed in the live browser because this fixture has no external ERP; no accounting export is claimed. Invoice, actual receipts, stock and source balance endpoints remain real.

## Local rerun safety

Use an empty explicitly named native fixture database with `THREADFLO_PRODUCTION_FIXTURE_DATABASE_URL` for one suite at a time. Do not reuse the same populated fixture for another initializer. Without that variable, the SQL fixtures use isolated PGlite.

Real API tests require a new local copy of the initialized fixture, a non-production Next server with hosted Supabase environment values blank, and the loopback Sales test adapter/token. The API seeder refuses to reseed its fictional business. The live-browser test adds fresh uniquely identified fictional stock/visit records and never clears earlier evidence. Staging requires the separate schema/history reconciliation in [migrations.md](migrations.md).

Remaining blockers and unsupported combinations are listed in [acceptance.md](acceptance.md). No failed gate is skipped, relabelled green or treated as full-system parity.

## Continuing full-state verification — worklist checkpoint, not a final handoff

The first 26 native Sales states now have individual captures and exercised operational-route journeys in `/private/tmp/threadflo-sales-v2-qa/worklist-states`. All 26 references were inspected from native Figma contexts, not reconstructed prototype pages. The browser suite additionally exercises loading, zero results, retained local drafts during a503, explicit403 cache privacy, retry, and320px layout. Successful journeys have zero console warnings/errors and zero uncaught exceptions. The error journeys contain only their deliberately injected403/503 HTTP resource messages. This does **not** certify the remaining360 merchant states or turn the whole registry green.

Executed on the current worklist changes:

- `npm run test:sales:v2:worklist`: PASS cart identity/variant/price separation; source-derived order filters before40-row paging; private parked drafts25/7 paging/count/replay/rename/restore; exact-variant checkout rollback/replay. `logs/worklist-all.log`.
- `scripts/sales-v2-worklist-browser-tests.cjs`: PASS26 native-state captures plus loading/outage/privacy/retry states. `logs/worklist-browser.log` and `worklist-states/results.json`.
- Native PostgreSQL17 fresh `threadflo_production_fixture_sales_variant_20261123a`: PASS wrong size/unit rolls back invoice, receipt, stock and visit; successful exact issue and immutable same-event replay after source metadata changes. `logs/worklist-variant-native.log`.
- Existing finance/fulfilment/security suites: PASS against the full ten-file forward chain in fresh PGlite fixtures. `logs/worklist-finance-regression.log`, `worklist-fulfilment-regression.log`, `worklist-security.log`.
- Existing actual-route browser regression: PASS nonblocking cart, quantities, exact-piece gate, reviewed-tax fail-closed, together/partial and320px overflow. `logs/worklist-baseline-regression.log`.
- TypeScript: PASS. Build: PASS (`.next-state-build`, isolated from running dev servers). Full lint: zero errors,139 warnings; native unoptimized icon-image warnings and pre-existing hook warnings are not hidden. `logs/worklist-tsc-final.log`, `worklist-build.log`, `worklist-full-lint.log`.

Measured first-family corrections include the approved77px cart dock/button46px at appy701, removal of the legacy hardcoded80px navigation subtraction,104px draft rows,372/358px safeguard/rename sheets,582/410px filter/sort sheets, and350×280px product photo. Native outlined cancel/reset instances reuse the navigation role; the Ajrakh-soft Secondary component remains unchanged. Every financial claim above belongs to its SQL/native suite, not mocked browser HTTP.

## Continuing verification — checkout, receipt prices and instruction revisions

This is an intermediate evidence checkpoint, not completion of386 merchant states or the separate27-point whole-app audit. The registry is deliberately not certified green.

- `scripts/sales-v2-worklist-browser-tests.cjs`: latest PASS26 Sell/worklist +36 cart/checkout native-state captures, additional missing-price manager review, short-height reachability, cancelled changes, source/tax conflicts, customer picker, lost-response/permission-denied recovery and no unexpected console errors. Actual React routes with fictional HTTP records, **not** database E2E. Evidence: `worklist-and-checkout/results.json`, `logs/receipt-price-full-browser.log`.
- `scripts/sales-v2-order-browser-tests.cjs`: PASS native Make/Source editors, contact guard and full-page O17→O18→O19 instruction revision.74px task header,123px footer,48px actions and no bottom navigation are measured. The owner-rejected Order-header entry is not invented. `logs/order-revision-browser.log`; `orders/2464-14490-edit-instructions-390.png`, `orders/production-impact-review-390.png`, `orders/2464-14557-revision-saved-390.png`.
- `npm run test:sales:v2`: PASS all planning/finance/fulfilment/custody/reference/security/paging suites plus atomic initial advance and receipt-price tests with the full13-file chain in PGlite. `logs/latest-sales-domain.log`.
- `scripts/sales-v2-order-impact-api-tests.ts`: PASS real HTTP/native PG,101 exact linked JI fixtures paged; excludes sibling planned items, unissued drafts, other entities, private worker rates/notes. Explicit revision2/replay preserves original JI snapshots and inventory. Job rows are read fixtures, not physical handover proof. `logs/order-impact-native-api.log`.
- `scripts/sales-v2-receipt-price-api-tests.ts`: PASS real HTTP/native PG. Unpriced/1100/1000 cohorts remain distinct; stale cheap catalogue preview is rejected; exact1100 receipt creates one SI/receipt; retry after a preset change returns original SI; Master price unchanged. `logs/receipt-price-native-api.log`.
- `scripts/sales-v2-receipt-price-tests.ts`: PASS PGlite and native PG. Missing-price and permission failures roll back stock/receipt/invoice/visit; deliberate manager rate is transaction-only; actual concurrent receipt-price edit blocks checkout on its stock lock, then stale confirmation rolls back. `logs/receipt-price-sql.log`, `logs/receipt-price-native-race.log`.
- `scripts/sales-v2-initial-advance-tests.ts`: PASS native PG through13, including concurrent exact retry, preserved actual received date and rejection of a later request copying the initial-save operation. `logs/initial-date-boundary-native.log`.
- Actual paged worklists + initial-advance HTTP regression through13: PASS. `logs/latest-worklist-real-api.log`. Previous API fixture`_i` remains older; current evidence uses isolated`_j`.
- TypeScript: PASS. Production build `.next-sales-state-build`: PASS. Full lint: zero errors,140 warnings (existing hook/native image warnings remain visible; no suppressions). `logs/latest-tsc.log`, `logs/latest-state-build.log`, `logs/latest-full-lint.log`.

The new tests do not establish hosted storage, real device sharing/printing, every remaining SO/aftercare/custody state or the full physical multi-SO Production journey. These remain in the active acceptance work, not silently certified from mocked screenshots.

# Sales V2 verification results — 23 November 2026

Latest functional commit: **`48e92b52fdf8cb91e6fc217579a78eae73a9a939`** (native Collections, immutable linked receipts, protected export/print). Earlier `4c661db` invoice-index/details/lint evidence and earlier `bea5e2c` / `5529ac4` evidence remain scoped below. Documentation/evidence is committed afterward. Main baseline `8a84da0cf467e9940937805f78420a1aab0f3da0` was checked again; Production dependency `fe7cf6d6dcd611307e7bc79a4dcfda2c7269bc7c` (PR #23). This is a draft implementation, not a release declaration. No earlier failure is treated as a final pass.


## Consolidated PR #35 parity and barcode stabilization

Current code-freeze and full regression outcomes are in the [Phase7 test ledger](../vision/PHASE7_TEST_REPORT.md). The exact [canonical inventory](../vision/phase7-migration-inventory.json) contains142 migrations; the populated migration witness preserves every complete row across277 pre-existing public tables. Current [barcode browser evidence and screenshots](evidence/phase7-barcode/evidence.json) are committed for review.

Current integration work starts at PR #34 `d7ab9fb` and preserves the auditable PR #35 cherry-pick `b04b7d5` (upstream `5344381`). Original PR #29/35 branches remain untouched. Earlier evidence and failures below remain historical and are not relabeled.

| Command / boundary | Result |
| --- | --- |
| `node --import tsx scripts/sales-v2-units-tests.ts` | PASS, PGlite: all 10 discrete/12 continuous vocabulary tokens, uppercase/whitespace, integer/fractional allocations and actual order saves, null/empty/unknown refusal and source-family mismatch/alias tests |
| `node --import tsx scripts/sales-v2-phase-a-parity-tests.ts` | PASS, PGlite: six guarantees including database-boundary immutable source linkage, exact stock/demand caps, immutable matched history, scoped read-only barcode beyond first page, stale/duplicate reserve atomicity and subsequent ordinary invoice allocation |
| `PATH=/opt/homebrew/opt/postgresql@17/bin:$PATH node --import tsx scripts/sales-v2-native-parity-tests.ts` | PASS, disposable PostgreSQL 17.11: identical unit/parity suites plus simultaneous final invoices by two scoped fixture actors on two different lots; exactly one commits, loser explicitly rejects `order_revision_changed`, quantities `[0,2]`, remaining demand zero |
| `node --import tsx scripts/sales-v2-fulfilment-tests.ts` | PASS, existing holds/replay/stale/together/partial/real-JR-lineage/advance/handover regressions |
| `node --import tsx scripts/sales-order-tests.ts` | PASS, existing demand/authority/revision/role/entity and zero stock/money side effects |
| `npm run test:sales:v2:barcode-live` with disposable API-fixture environment and system Chrome | PASS, actual browser → Next → native PostgreSQL at `http://localhost:3207`, 390×844 and 1280×900. Exact beyond-page barcode becomes first selectable result; missing code, stale revision explicit409/no hold, refreshed existing reserve, partial delivery preference, ordinary catalogue/invoice checkout, one allocation/deduction and reservation status `invoiced`. Evidence: `/private/tmp/threadflo-sales-v2-qa/barcode-live/evidence.json` and four screenshots |

Barcode HTTP evidence is separate from browser presentation: real GET lookup returns only the intended branch's cost-free DTO, missing returns `not_found`, no test token returns401, and a lookup leaves reservation counts unchanged. The browser uses the development token adapter; bootstrap and optional naming/photo/ERP reads alone are explicit fixtures. No Sales fulfilment, catalogue, invoice, stock or financial endpoint is mocked. Browser plugin is unavailable, so Playwright with system Chrome was used. No page errors or framework error overlay occurred. Console status failures are accounted for precisely: one expected stale-reserve409 and two initial404 reads for the new local checkout draft before it is saved. All other HTTP/console failures fail the harness.

Browser attempt history remains explicit: first cold app compilation exceeded Playwright's default5s expectation; a later assertion was ambiguous with Next's empty route-announcer alert; another counted the normal Next development toolbar as an error overlay; strict console review exposed optional photo/naming reads outside the minimal fixture, now explicitly stubbed. Final assertions target the application alert/actual overlay, account only for the expected409/new-draft404, and the complete flow passes. Screenshots are representative workflow evidence, not full Figma certification.

All mutations above use new fictional local databases. Native actor IDs are authorized through the existing trusted server-command actor checks; these are not hosted Supabase JWT/session tests. Read-only barcode snapshots compare all fixture Sales/order, stock, Purchase and accounting rows; stale and duplicate reservation requests leave them unchanged. Authorized beyond-page reserve/invoice uses the original commands and creates exactly its intended held record/allocation/deduction.

Earlier attempts are retained in the work log: the `tsx` CLI IPC pipe was blocked by the sandbox (the existing `node --import tsx` scripts run correctly); an initial unit migration anchor targeted an outer wrapper and failed closed, then was corrected to the inspected private normalizer; the new test probe initially used temporary tables with a pooled native connection and was corrected to ordinary tables in its disposable database. Custody intake exposed the missing existing `service` unit, which is now classified and covered by the vocabulary suite and existing custody/API regressions. No security baseline was weakened.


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

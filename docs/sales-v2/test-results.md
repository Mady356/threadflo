# Sales V2 verification results — 23 November 2026

Tested functional commit: **`5529ac46c08d0fc2077f575e76a9ed898449280b`** (received-item server search/paging), following **`bb8f858e2eadd28115badb710c0494b417b877b9`** (final dependency/evidence safeguards), **`0a1b222bc29c224ce9e2feaa93b220d6ceec8315`** (native service UI) and **`5c720d7a4c541a56daaee83a309a0180e54dd40a`** (explicit receipts/credit guard). Documentation/evidence is committed afterward. Main baseline `8a84da0cf467e9940937805f78420a1aab0f3da0`; Production dependency `fe7cf6d6dcd611307e7bc79a4dcfda2c7269bc7c` (PR #23). This is a draft implementation, not a release declaration. Final build/tsc/Sales browser results and six-migration native paging/HTTP/live-browser checks are recorded below. Earlier unchanged native operational results identify their specific fixture. No earlier failure is treated as a final pass.

Full command logs: `/private/tmp/threadflo-sales-v2-qa/logs/`. “Passed” is limited to each test's assertions. A successful build/static inventory is not visual parity. No hosted credentials, documents, migration writes or model requests were used.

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

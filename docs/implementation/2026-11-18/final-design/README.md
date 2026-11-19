# Final approved entry redesign — implementation and acceptance record

Authority: [supplied contract](CONTRACT.md), Figma file `ecM1Kq4dgHe4s4uuesqtK7`, final board `2252:10808`. The original contract is retained verbatim. Latest main was fetched and checked as `b620d0fcb6971db0ded65dc2ee040ddb1882990b` before implementation. No new Notion HQ decisions could be read (the connected HQ page returned 404); no business rules have been inferred from inaccessible material.

## Branch scope and release gate

Branch: `codex/final-approved-redesign`. Isolated worktree: `/private/tmp/threadflo-final-redesign`. The original dirty `experiment/jev-design-match` worktree was not modified or staged. This branch deliberately includes the three earlier approved but unpushed dependency commits `81c2534`, `aa0f5bc`, `76ba71e`; review these separately from the final redesign commit. They introduce the previously reviewed workflow corrections, shared customer/account services and deferred refund payments. Compared with current main, the complete PR includes migrations 093–104, not just 104.

**No production deployment, live schema migration, accounting write, live invoice upload or real customer transaction was performed.** Apply reviewed missing migrations in numerical order in a staging database first. New multi-issue receiving specifically requires `104_production_receive_batch.sql` and the existing grouped-receive RPC. Missing capability fails closed with the draft retained; there is no unsafe sequential-write fallback. Main is not changed by creating this PR.

## Changed operational routes and states

| Area / Figma | Real route → components | Data / effects | Implemented | Functionally verified | Visually verified / limits |
|---|---|---|---|---|---|
| Purchase `2188:30573`, history `2188:12584` | `/purchase`, `/more/purchases` → `PurchaseHome`; More link; existing `/purchase/purchase-entry?draft=…` | Existing scoped worklist/durable drafts; normal workspace requests only draft stage; records requests received/posted | Yes: unfinished-only, no redundant stage headings, fixed New purchase, correct resume, old recorded query redirects to More; completed local receipts excluded | Browser: unfinished list, correct saved draft and real history destination; durable-draft/share regression. Existing preview/confirmation/receipt services retained, not replaced | 390×844 list manually compared; task header, search, row and footer corrected. Newly-confirmed result and full original/return journey are **not newly accepted** by this task |
| Production `2251:197/230/263`, `2252:8389`, single `2188:37758/38352`, multi `2252:10635/10721/10759` | `/production` → `ProductionWorkspace`, `JobListCard`, `JobReceive`, `MultiIssueReceive` | Existing issue/detail/domain preparation; new `/api/production/receive-batch` and service-only atomic SQL wrapper | Yes: same-list zero/one/multiple selection, deselect, Cancel, correct source editor, per-issue staging/review, destinations, original-unit balances, retained request and recorded result | Browser selects both sources, deselects to the correct single editor, stages independent pieces/metres, review causes no write, lost acknowledgement → refresh → identical-request retry. PGlite uses actual existing committer + 104: whole-batch rollback, exact replay and no duplicate stock/receipts. Existing native PostgreSQL Production suite also passes | 390×844 normal/selection, single receipt, multi editor/review/result inspected. Per-source details/output screens reuse existing editors; not every WIP/hold/legacy-output visual variant has been accepted |
| Sales `2251:296/396/496/596`, chooser states `2252:5602`–`2252:7730`, numeric `2235:98` | `/sales`, `/sales/orders` → shared `SalesNavigator`, `SalesCatalogue`, `CatalogueFilters`, `SalesOrders` | Real scoped catalogue route/service; same-variant facts, channel-aware price before filter/page; existing visits/cart, real Sales Orders API | Yes: Sell/Orders, seven dynamic multi-choice facets, anchored staged popover, clear, numeric prices, sort, source-preserving stock-location browsing, missing price handling | Browser: actual route/components with fictional HTTP and local-store fixtures; all facets, OR/AND, no false Navy/L, cart survives filters/sort/Orders/detail/Sell; bounds at 360/390/412/1440 and short keyboard-height viewport. Domain tests independently cover Wholesale context, held/missing stock semantics and unknown prices. **No connected Supabase catalogue acceptance claimed** | 390×844 Sell, anchored filters, price chooser and Orders inspected. Reference sample images replaced by real-data photos or existing missing-photo placeholder; no hardcoded sample products. Intentional touch-target difference below |
| Godowns `2188:12598/18158` | `/more/locations`, `/more/locations/:id` → `Godowns`, existing `LocationMasterDetail`, `GodownEditor` | Existing scoped location API and CAS edits; detail now reads the authoritative location rather than a stale global snapshot | Yes: Back/title/header New, no body Add, existing detail/edit retained; branch change clears old list | Browser New → save → freshly-created detail → edit note → return list; ID unchanged and no inventory command. Existing 094 SQL tests verify stable identity and zero-stock creation | List/New manually compared at 390×844. Full detail/Stock/history composition is retained, not newly certified as exact parity |

## Screenshot comparisons

All working screenshots are from **actual operational routes**, Chromium at 390×844 with fictional fixtures; not `/design-review`. Device-only Figma status chrome is not reproduced in app layout. Reference PNGs are direct Figma exports. See [visual comparisons](VISUAL_COMPARISONS.md) and the adjacent `screenshots/` and `figma/` directories.

Repairs made from visual inspection include task-header sizing, compact search framing, card spacing/radii, correct exported icons, selected circles, one-material issue density, dark primary/cart text, fixed footer offsets, Orders module navigation and Godown New geometry. Screenshots wait for Manrope and visible images before capture.

Intentional differences, not a claim of pixel-perfect completion:

- The reference filter summary rows are approximately 37px tall, conflicting with the contract's minimum 44px target. The implementation uses 44px rows and a taller, scroll-bounded popover; it remains anchored without reflow and does not cover the cart. Sell/Orders targets are also at least 44px.
- Orders retains a contextual New Sales Order action because removing access to the approved creation workflow would be a regression. The list does not substitute visits for committed customer demand.
- Counts, names, dates, balances, location summaries and images come from actual data. Different fixture content does not imply a layout match for every production data shape.
- No fake device clock/status bar, hardcoded stock, example transaction, synced acknowledgement or successful payment state is shipped.

## Verification results and reproducibility

Environment: macOS, Node/installed dependencies, Next.js 15.5.19; local dev at loopback port 3185 (`npm run dev:test`), separate old-code baseline at 3184. Browser plugin unavailable, so installed Playwright/Chromium was used without downloading dependencies. External requests were blocked by the browser fixture. Browser evidence is **mocked integration**, distinct from database/service tests.

Executed successfully:

- `npm run test:final-redesign`: variant/facet/source/channel/unknown-price/clear and receipt eligibility/original-unit tests, plus actual SQL multi-issue transaction tests in `test:production:planning`.
- `npm run test:final-redesign:browser`: 390×844 screenshots, selection and recovery, all seven filter interactions, sorting and cart preservation, Orders/detail/Sell, responsive/keyboard bounds, Godown create/detail/edit/list. See `browser-results.json`.
- `node --import tsx scripts/purchase-flow-tests.ts`: isolated non-mutating draft resumption, share payload, bounded background queue and retry.
- `npm run test:implementation-package`, `npm run test:retail`, `npm run test:workflow-corrections`, `npm run test:reviewed-gst`, `npm run test:sales-refunds`.
- `THREADFLO_PRODUCTION_TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55439/threadflo_production_isolated_corrections_20261118 npm run test:production`: existing real local PostgreSQL service tests for partial/held material, mixed units, concurrent/idempotent receives, role/entity fences and instructions. No hosted database used.
- `npx tsc --noEmit --pretty false`; scoped ESLint: **0 errors, 26 warnings** (primarily existing/raw SVG image warnings and existing hook warnings); `git diff --check`.
- `NEXT_DIST_DIR=.next-final-build npm run build`: optimized production build passed, including route generation. Existing warnings include Supabase's Node API use in the Edge middleware import and stale Browserslist data; these were not suppressed.

Repository-wide `npm run lint`: **2 errors, 135 warnings**. Both errors pre-exist in the unchanged archive `design_handoff_purchase_invoice/support.js` (`ReactDOM.render` at 198; assignment to `module` at 1215). These were not suppressed or misreported as passing. The exact final tested commit is recorded in the PR verification section after the final run.

## Remaining verification / issues

1. Staging migration and authenticated browser → API → Supabase acceptance are still required, particularly catalogue authorization/pagination and the new batch RPC. New SQL behavior was exercised with PGlite; the existing service regressions used real isolated PostgreSQL. Neither is a hosted end-to-end claim.
2. Catalogue filtering covers the authorized dataset before pagination by reading it in bounded chunks, rather than silently filtering just the first page. Very large catalogue load/latency and query-pushdown/index tuning remain to be benchmarked; no scale/performance guarantee is made.
3. Real-device camera, scanner, attachment recovery, native share/print, connected Tally/Bridge acknowledgements, customer-owned alteration end-to-end and complete cross-module Order fulfilment were not reverified here.
4. Batch receiving is bounded to 20 distinct issues per request; individual issue material/output/history identity remains separate. Unknown outcomes keep the original request frozen for retry rather than permit a new posting identity.
5. The separate [27-finding checklist](../CORRECTION_MATRIX.md) still contains implementation and acceptance work. The original 630-state registry is unchanged; these new-state checks do not certify full-system parity.

No task is considered complete merely because compilation succeeds. Implementation, fixture functionality, SQL behavior, visual inspection and hosted acceptance are reported separately above.

# Threadflo redesign foundation

Audit date: 1 November 2026. Base: `20466aa` (`origin/main` when this branch was created).

## Decision hierarchy and scope

Read the live **Threadflo Redesign — Decision Questionnaire**, updated 1 November,
including Purchase V7, Production V2/V3 and B1 corrections. References:
[questionnaire](https://docs.google.com/document/d/1WIb9viKxZhWlXL1tKjCC0oy1Tfkk5Y06vgZKmRAthe0/edit),
[Purchase V7](https://threadflo-purchase-design-prototype-satvaseekr.vercel.app),
[Production V3](https://threadflo-production-design-prototype-satvaseekr.vercel.app).
The live Purchase prototype contains a second, lighter root palette; the exact
palette supplied in this task takes precedence. Prototype records are fictional.
No prototype state, accounting, inventory or backend is copied into the app.

This change establishes the shared foundation and read compatibility. It does not
activate the variant inventory cutover or pretend the current worker-centric job
model implements the approved multi-PRD architecture.

## Current → target architecture audit

| Area / evidence | Reuse | Conflict / obsolete behavior | Target / integration gate |
|---|---|---|---|
| `Shell.tsx`, `ui.tsx`, `threadflo.css`, `retail/retail.css`, `workflows.css` | Auth guard, canonical routes, store context, Sheet focus trap, real controls | Five tabs, blue/navy overrides, repeated 390/480/540px caps, serif operational headings, multiple dock offsets | One semantic token source, four tabs, shared header and action bar, responsive content |
| `purchase-entry/PurchaseEntry.tsx`, `PurchaseHome.tsx`, `ScanPages.tsx`, `PurchaseCamera.tsx` | Durable local drafts, source retention, ingestion, camera fallback, editable extraction, private media | Home/review styling predates V7; retail review's receipt confirmation is not the complete V7 location/colour quantity editor | Keep real ingestion and identities; compose redesigned review over same lifecycle |
| `retail/PurchaseReview.tsx`, `purchase-invoices/lifecycle`, `retail-purchase.ts`, migrations 026/067/076 | Invoice quantity distinct from received/held, total checks, exact supplier matching, receive→post and same-row valuation | 076 creates `UF-<uuid>` rows of quantity one for countable receipts; outstanding delivery follow-up incomplete | Receipt cohorts by variant, location, condition and cost; one barcode registry; no serial generation for new garments |
| `inventory_units`, 019/062/063/076/077, `retail-stock.ts` | Existing stock authority, quantity/status/location, movements, tenant checks | Old aggregate rows coexist with immutable serialized rows; 076 guard blocks generic deduction of serialized stock | Compatibility reads explicitly distinguish historical serial, legacy lot and future variant cohort; never merge unknowns |
| `business-product-codes.ts`, `threadflo/item-naming.ts` | Configured business rule, supplier-design matching, immutable issued codes | Display fallbacks expose internal UUID/generated short codes; legacy serial helpers remain for old callers | Code pending for missing business code; stable internal IDs stay distinct; no universal naming format |
| `production/`, `lib/production/workspace.ts`, `server/production-workspace.ts`, 033/048/066/080 | Exact stock locks, command effects, durable recovery, worker directory, partial historical receives, custody, output holds, cost finalization | Current job combines plan/issue/receive; current single-receipt mode cannot express all V3 partial multi-order returns | Add PRD/items, JI groups, JR output provenance and instruction versions before enabling new module navigation |
| `retail/PiecePicker.tsx`, `sales-workspace.ts`, 077, `sales-visit.ts` | Availability checks, current-store authorization, revision and original-sale linkage | Requires exact piece/lot; serialized qty=1; scan cannot yet allocate variant FIFO cohorts | Variant scan→review qty→server FIFO allocation; unknown oldest price requires review; preserve legacy returns |
| `retail/StockColours.tsx`, `api/retail/colours`, 076/077 | Audited colour corrections and original identities | Per-piece colour editor is legacy, not variant quantity receiving | Keep old records editable via old rules; new size/colour identities resolved explicitly |
| `api/retail/purchase-labels`, `PurchaseLabels`, Bridge printing, share adapters | Private media, explicit dispatch, durable print key, immutable documents | Label API enumerates original UF serials; business display code is not barcode authority | Variant label with copies per confirmed quantity; old labels and financial document snapshots retained |
| Item Master/passport, Intelligence/reports, `worker-item-details.ts`, `os-store.tsx` | Quantity totals, access checks, provenance, historical records | Some views imply exact piece identity; cataloguing/grouping cannot invent size/colour | Add explicit identity kind and variant relationship; retain history and sums without counting alias rows |
| Operational `authz.ts`, `mutations.ts`, Production/Sales RPCs | Tenant/store/role checks, payload hash, operation identity, optimistic revisions, row locks, transactional effects, outbox | Prototypes have none of these production guarantees | All redesigned actions invoke existing services; extend transactions before UI cutover |

Dependency search: `physicalIdentityVersion`, `pieceSerialized`, `stockBarcode`,
`retail_piece_events`, `UF-` across app/components/lib/migrations/tests. All hits:
retail colour/label APIs; ProductionEditors; retail Cart/PiecePicker; SalesWorkspace;
os-store; operational mutations; retail-stock; sales-workspace; retail-workflow;
sales-visit; worker-item-details; migrations 076/077; retail/worker test suites.
Quantity consumers without literal serial fields also include stock transfers,
Purchase reversal (074), valuation (067), label/PDF adapters and reporting RPCs.

## Proposed additive inventory migration (not activated)

1. Add a tenant-scoped variant registry referencing existing `products`, with
   explicit supplier/design/size/colour/distinct-attribute identity and a separate
   immutable barcode. Unknown attributes remain unresolved; NULL is not a wildcard.
   Use unique constraints for resolved identities and tenant barcode uniqueness.
2. Add nullable `variant_id` and provenance/price-cohort references to existing
   `inventory_units`; retain each stock row, ID, quantity, costs and statuses.
   Add a legacy barcode alias relation pointing to old stock identity and, only
   when reviewed, a resolved variant. Aliases contain NO quantity.
3. Introduce versioned transactional receive/sale/return/transfer RPCs behind a
   per-business capability. New confirmed receipts insert quantity cohorts on
   `inventory_units`; no parallel stock table. Draft Item Master inserts no stock
   and no issued barcode. Preserve 076's guards for historical serial rows.
4. New sale allocation locks eligible source rows at the actual location in FIFO
   order and records quantities per receipt-price cohort. A barcode identifies
   a variant, never a particular receipt. Return/Adjust explicitly selects the
   original purchase/sale and validates quantities against source and availability.
5. Preserve historical `retail_piece_events`, snapshots, issued labels and links.
   Backfill relationships only after identity review, in batches with unique
   source mapping and a reconciliation audit: quantity/value by tenant, product,
   location and status before == after. No quantity insert during backfill.
6. Expand PRD planning separately from physical JI/JR: PRD items reference SO lines;
   JI groups reference PRDs and immutable instruction versions; JR references one
   JI and creates each physical output once. Shared outputs have association rows,
   not duplicated inventory. Mixed units stay separate; unknown allocation/cost
   remains shared/unallocated. Custody for customer garments is not owned stock.

Reversibility: keep old RPCs and history. Disable new writes by capability first;
new cohorts remain readable through quantity-compatible adapters. Do not drop the
registry or convert quantity rows into fake historical serials on rollback.
Schema removal is only possible before new writes, otherwise use a forward fix.
Production joins and barcode constraints require indexed tenant keys and existing
RLS/server scope checks. Approval of schema alone is not acceptance of transaction
cutover. No executable migration is included until these consumers are integrated.

## Shared component and service ownership

AppHeader/ModuleNavigation/PrimaryActionBar are shared compositions. Existing
SearchInput, Row, Photo, Field, Badge and Sheet remain the SearchField, RecordCard,
Photo, FormField, StatusIndicator and dialog foundations; aliases avoid a second
implementation. RecordList, QuantityInput and LocationPicker add only missing
semantics. Keep ItemPicker in ProductionEditors/PurchaseItemSearch; BarcodeScanner
in ProductCodeScannerDialog; CameraCapture in PurchaseCamera; gallery/attachments
in the existing passport and capture components; confirmation in Sheet plus
existing workflow dialogs; ShareSheet in `components/share`. These own permissions
and device behavior; the foundation does not duplicate them.

## Preserved invariants and integration gates

- Physical commands alone move stock; saving a draft, reviewing OCR or printing
  never receives stock. Existing physical receipt confirmation remains required.
- Existing auth, membership/current-store checks, roles, operation IDs, hashes,
  revisions, recovery, stock locks, private storage, audit, accounting outbox and
  Bridge contracts remain authoritative. No client grouping becomes stock authority.
- Intelligence routes/backend remain available through More. Masters stay in More.
- New PRD/JI/JR subsections are a future transaction integration gate, not inert tabs.
  B1 scan/add-line controls must resolve actual stock and review Send quantities;
  repeated scans focus the same source within its PRD and must not double-deduct.
- No hosted migrations, merchant writes, ERP posting, print dispatch or deployment.

## Verification

Foundation screenshots use isolated/mock reads, not merchant records. Browser
plugin skill unavailable; used Playwright Chromium. Local preview:
`PORT=3031 node scripts/dev-test.mjs` (all Supabase credentials disabled).

| Check / command | Actual outcome |
|---|---|
| `npx tsc --noEmit --incremental false` | Passed; first attempt exposed missing installed Leaflet dependencies from the older checkout; rerun with the current checkout's lockfile-matching dependencies passed |
| Targeted `npx eslint` on changed TS/TSX/tests | Passed, zero errors; two existing `no-img-element` warnings in Photo and PurchaseReview |
| Local production build, hosted credentials empty, `NEXT_DIST_DIR=.next-foundation-build npm run build` | Passed: compilation, lint/types and all 258 static pages; existing repository hook/image warnings and Supabase Edge-runtime warning remain. Final desktop-width and debounce corrections subsequently checked in the browser and TypeScript |
| `node --import tsx scripts/design-foundation-tests.ts` | Passed: legacy serial wins over a future variant relationship, unresolved lot remains unresolved, no mutation, Code pending, issued barcode unchanged |
| `node --import tsx scripts/retail-purchase-tests.ts` | Passed: current receipt/replenishment, replay/hash, shortages/held, original payable, fractional lots, immutable historical barcode |
| `node --import tsx scripts/retail-sales-tests.ts` | Passed: exact legacy allocation, replay, competing/duplicate denial, returns, customer-verification tenant/retry guards |
| `node --import tsx scripts/retail-production-tests.ts` | Passed: original identity/cost/colour, one active copy, move replay, stale stock, held/reserved stock restrictions |
| `node --import tsx scripts/business-naming-tests.ts` | Passed: configurable naming, JS/SQL parity, tenant/role/revision, issued snapshots and duplicate rejection |
| `node --import tsx scripts/production-response-tests.ts` | Passed: committed snapshot/replay, changed payload and stale stock denial, service-only RPC |
| `PLAYWRIGHT_BROWSERS_PATH=<existing browsers> node scripts/design-foundation-browser-tests.cjs` | Passed at **320, 360, 390, 430, 1440**: four tabs, state filters, worker details/sheet/return, More→Intelligence, palette, desktop width, zero horizontal overflow, zero page/console errors |
| `RETAIL_TEST_URL=http://localhost:3031 RETAIL_TEST_OUTPUT=/private/tmp/threadflo-foundation-purchase PLAYWRIGHT_BROWSERS_PATH=<existing browsers> node scripts/retail-purchase-browser-tests.cjs` | Passed: real editable review, corrected supplier code/name/quantity, physical receipt check, shortage/held inputs, one mocked record, same mocked print request on reopen, missing-naming retry recovery. All dispatch endpoints intercepted |
| Same local env with `scripts/retail-browser-tests.cjs` | Passed: existing Sales catalogue→piece/colour→checkout and lost-response recovery; expectations updated only for four tabs and approved colours |

The browser pass first exposed a sticky receipt footer overlapping the Short or
held delivery button. Fixed by keeping the dock in the bounded flex layout and
scrolling the review body; the complete Purchase regression then passed. A later
desktop comparison found a higher-specificity 480px Production cap; removed its
effect and added an explicit >=1000px content-width assertion at 1440px. Rapid
worker→details→back exposed an existing debounced query loading flag that remained
set when its timer was cancelled. Loading now starts with the actual request and
obsolete callbacks cannot clear newer query state. The final five-width test
waits for completed loading and actual Intelligence content, and passed. No
framework overlay or blank screen remained on the tested routes. No live merchant
data, inference, messaging, ERP operation or actual print request was sent.

Screenshot evidence (outside Git): `/private/tmp/threadflo-foundation-qa/` contains
Purchase, Production, worker sheet and More at every requested width, plus
Intelligence at 1440px and computed layout/token measurements. Additional Purchase
editing, shortage, recorded receipt and label-recovery screenshots are in
`/private/tmp/threadflo-foundation-purchase/`; Sales evidence is in
`/private/tmp/threadflo-foundation-sales/`.

### Fidelity ledger and intentional boundaries

Compared the live Purchase V7 and Production V3 screenshots with rendered app
screens using `view_image`. Inspected palette, sans typography, wordmark/store
header, four navigation labels/selected state, warm thin borders, compact record
rows, primary actions, sheets and phone/desktop width. The approved supplied
palette takes precedence over the Purchase prototype's second root palette.
Existing Lucide icons remain; the prototypes' alternate Production/More glyphs
were not introduced as a second icon system. No generated raster assets needed.

Allowed visible copy remains the existing real workflow copy and the requested
Intelligence entry in More; no fictional prototype records, KPI/dashboard blocks
or explanatory UI panels were added. Redundant module headings are visually
hidden with semantic headings retained. Existing Purchase state filters and its
Scan invoice / Upload / Enter manually actions intentionally remain operational.
Production remains the working worker directory rather than exposing unsupported
PRD tabs. These are foundation integration boundaries, not claims of full V7/V3
screen fidelity or completed inventory cutover. No design drift remains in the
shared foundation under the tested states; real camera permissions, hardware
barcode capture, actual iOS keyboard/safe-area behavior and hosted transactions
still require device/integration acceptance.

### Files changed and rationale

- `app/globals.css`, `app/layout.tsx`, `tailwind.config.ts`: canonical palette,
  old-name aliases, Inter/Devanagari support and browser theme colour.
- `foundation.tsx`, `foundation.css`, `ModuleNavigation.tsx`, `Shell.tsx`, `ui.tsx`:
  reusable header/navigation/list/action-bar/quantity/location contracts; shared
  control aliases; four tabs and consistent safe-area/desktop layout.
- `WorkflowBrand.tsx`, `PurchaseHome.tsx`, `More.tsx`, `SalesWorkspace.tsx`:
  use shared header, retain existing location workflows; Intelligence in More.
- `retail/PurchaseReview.tsx`, `production/ProductionEditors.tsx`,
  `production/ProductionWorkspace.tsx`: shared quantity/location/action controls,
  retain exact commands and receipt invariants, remove redundant heading.
- `production/useProduction.ts`: prevent abandoned debounce timers from leaving
  the worker directory in a permanent Updating state; transaction code untouched.
- Existing threadflo/workflows/navigation-feedback/masters/retail/Production and
  Purchase-entry/Sales/Intelligence CSS plus retail token manifest: replace audited blue/navy values
  with semantic aliases and remove the obsolete five-column/390px shared rule.
- `lib/inventory/stock-identity.ts`, `lib/server/retail-stock.ts`,
  `lib/threadflo/retail-workflow.ts`: additive read identity metadata; no stock
  aggregation, rewritten IDs or new writes.
- `lib/business-product-codes.ts`: missing business codes read Code pending;
  existing configured codes and issued barcode values retained.
- `scripts/design-foundation-*`, `scripts/retail-browser-tests.cjs`: meaningful
  compatibility and real-route UI regression coverage and updated theme contract.

No executable migration is necessary for this foundation. The additive inventory
and Production migration proposal above remains the gate for full module cutover.

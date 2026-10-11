# Record-context Production, Sales and Stock workflows

Implemented locally on 11 October 2026 against the supplied Production and Sales board. The second stock reference mentioned in the brief was not attached; stock uses the written requirements and the existing Purchase visual tokens. No hosted migration, deployment, live shop write, printer job or message was performed. Existing vision-model changes and prior session-persistence work were preserved.

## Functional screen/action matrix

| Surface | Behavior | Persistence / reuse |
| --- | --- | --- |
| Production home | Compact New job; search worker, job or item; Active/Overdue/Completed; canonical photos, sent/received/outstanding; contextual receive/rework/hold/reconcile | Paginated existing Production projection, extended in migration 059 |
| New job | Existing one-page editor, contextual worker creation, autosaved meaningful drafts; no new wizard | Existing production command service and revision checks |
| Job details / receipt | Stable job URL; fresh authorized detail before opening receipt; quantities blank; explicit Receive all remaining; held versus accepted quantities preserved | Existing receipts, events, custody, quality and ledger operations |
| Job slip scan | Exact THREADFLO JOB reference or job URL lookup; authorized server lookup; item-code search never silently chooses a job | Existing scanner component with contextual title / manual-entry placeholder |
| Sales home | Small New sale, only In progress and Completed buttons; customer/cart/total/action cards; device draft recovery; legacy records secondary | Existing persisted visits; shared SQL lifecycle classifier |
| New sale / bill | Existing catalogue, scanning, unique-piece controls, customer optional, bill and confirmation | Existing sales workspace / canonical catalogue; no parallel cart or ledger |
| Existing sale | Collection, payment and work remain separate; return/exchange belongs to its original sale | Existing collection, payment, return and production-link services |
| Item Master Stock | Move stock opens from shared Product Passport stock context; exact source partitions, multiline units, location validation, held/reserved semantics | Existing MoveEditor and durable production move command, not a new transfer engine |
| Legacy transfer links | /transfer and /production/godown-transfer resolve to /more/products/stock-move | Existing legacy routing mechanism |

Purchase, Intelligence and bottom navigation were not redesigned. Their existing behavior was preserved, not exhaustively recertified by this task.

## Read APIs and migration

- Modified GET `/api/production/home`: internal All filter supports exact slips across active/completed work; projection includes relevant products/photos and custody stock. Worker-name search is server-side.
- Modified GET `/api/sales/home`: In progress / Completed filter contract with compatibility for internal All and older consumers.
- Existing mutation APIs `/api/production/workspace` and `/api/sales/visits` remain the write authority. No new mutation endpoint.
- New UI route `/more/products/stock-move`.
- `supabase/migrations/059_record_context_workflows.sql` replaces read-only projections and adds `sales_workflow_state`. It does not replay or rewrite transactions. Applied only to named local fictional databases. Deploy this migration with the application before expecting the new home projections to work on hosted data.
- Completed means confirmed, fulfillment resolved, and either no balance or an existing committed confirmation event authorizing credit. A draft or unresolved fulfillment remains In progress. This does not invent new credit permission; it consumes the existing authorized confirmation event.

## Safety / recovery

Server tenant, role, branch and stock validation remain authoritative. The UI cannot grant access by supplying a QR URL. Moves retain the existing durable operation identity and exact retry payload. Recovered moves hide the previous form. Paginated job cards retain their associated products and stock; late searches from a previous scope cannot populate the new branch. Newly created workers remain selected after the older-RPC refresh fallback. Device-local sales draft recovery is retained. Loading a job does not replace subsequently edited or newer state.

PDF/vision datasets, model outputs and Product Passport truth were not changed by this task.

## Actual verification

Persisted suites run against loopback PostgreSQL port 55440, not mocks or hosted shop data:

- `scripts/production-workspace-tests.ts`: passed; partial receipts, held/rework, mixed units, reconciliation, moves, concurrency, idempotency and permission/tenant isolation.
- `scripts/sales-connected-tests.ts`: passed; Sales → Production → readiness, separate collection/payment, return/replacement settlement, competing sales/returns and tenant isolation.
- `scripts/record-context-workflow-tests.ts`: passed; 20 issued → 12 received → 5 received including 1 held = **17 physically returned, 16 accepted, 1 held, 3 outstanding**; saved worker search/photos/custody; exact slip parsing; SQL lifecycle and foreign-business isolation.

Chromium acceptance suites, real local API responses (fault injection drops a response only after the real commit):

- `e2e/production-workspace.spec.ts`: passed; draft worker creation/autosave, partial and held receipt forms, persisted receipt, reconciliation, Item Master move destination validation, phone/desktop, interrupted-save recovery.
- `e2e/sales-connected.spec.ts`: passed; two home filters and compact action, context/catalogue/bill, real confirmation with dropped response/recovery/reload, collection and return/exchange navigation.
- `e2e/record-context-navigation.spec.ts`: passed; exact printed-slip value opens correct job; branch switch updates URL and empties old rows; 360/390/430/1440 widths, no horizontal overflow, five bottom links.
- `e2e/stock-context-workflow.spec.ts`: passed; actual stock-context form commit changes source by −1 and destination by +1, hides submitted form, reload does not repeat it.

Typecheck: `npx tsc --noEmit --pretty false` passed after replacing Set spread with ES5-compatible Array.from. Targeted ESLint passed with zero errors; existing SharedPassport img warnings remain. The production build passed, generating 233 static pages; existing repository hook/image warnings and the Supabase Edge-runtime warning remain. The first build exposed the Set iteration compatibility issue and it was fixed.

Local fixture communications tables are absent, so receipt/issue communication hand-off logged deferred work. Outbound communications and capture-profile availability were not verified. Older fixture RPC responses require one authoritative refresh; tests permit that existing fallback instead of falsely asserting zero GETs.

## Screenshots / visual fidelity ledger

Screenshots are local generated evidence under `/private/tmp`, not raw datasets or committed assets:

- `workflow-final-production-{360,390,430,1440}.png`
- `production-draft-390.png`, `production-partial-390.png`, `production-receipt-390.png`, `production-held-review-390.png`, `production-uncertain-390.png`
- `sales-home-{360,390,1440}.png`, `sales-catalogue-390.png`, `sales-bill-390.png`, `sales-confirmed-390.png`, `sales-collection-390.png`, `sales-return-review-390.png`, `sales-exchange-390.png`
- `item-master-transfer-390.png`, `item-master-move-390.png`

Compared rendered screenshots to the supplied board: (1) serif title/navy typography, (2) warm-white background and muted blue primary actions, (3) compact New job/New sale in title row, (4) record cards and contextual actions rather than launcher grids, (5) persistent five-tab phone navigation, (6) centered phone shell on desktop. Existing advanced hold, unit and reconciliation controls are intentionally retained; these are not pixel-identical simplified mockups. Fictional fixture records may lack photos, shown as honest placeholders; no demo photo is inserted into a real product.

## Measured local performance

Ten sequential authenticated requests per endpoint during concurrent development compilation:

| Endpoint | Mean | p50 | p95 | Response size |
| --- | ---: | ---: | ---: | ---: |
| Production home | 1093 ms | 562 ms | 2769 ms | 47,432 characters |
| Sales home | 1750 ms | 218 ms | 13,498 ms | 5,665 characters |

These are development wall-clock observations, include cold compilation/resource contention, and are not production latency or improvement claims. Both homes page 20 records; server projection caps at 50. Photos and custody context increase Production response size relative to an empty-products projection. No new model or external service dependency was added.

## Changed files (this workflow task only)

- `components/threadflo/{WorkflowBrand,StockMoveWorkspace}.tsx`, `components/threadflo/workflows.css`
- `components/threadflo/production/{ProductionWorkspace,ProductionEditors,useProduction}.tsx` (hook extension is `.ts`)
- `components/threadflo/sales/{SalesHome,SalesWorkspace,SalesReturns}.tsx`
- `components/passport/SharedPassport.tsx`, `components/os/ProductCodeScannerDialog.tsx`
- `app/more/products/stock-move/page.tsx`, `app/api/{production,sales}/home/route.ts`
- `lib/production/presentation.ts`, `lib/server/{production-workspace,sales-home}.ts`, `lib/threadflo/{routes,sales-visit}.ts`
- migration 059, the five test files listed above that are new/updated (the existing two persisted suites were run without changes), this document, generated-test-output ignore rule.

## Deployment / remaining verification

No commit or push was performed. Migration 059 requires normal hosted migration approval and deployment. Physical camera/QR scanner, printer, hosted authentication/session longevity, production-scale query plans and hosted communications remain unverified. Mobile checks used Chromium viewport sizes, not real iOS Safari hardware. There is no fabricated hosted reliability or performance claim.

For reruns, provision the existing fixture migration chain and run the established Production/Sales seed suites first. The additional persisted test deliberately refuses any Production database not named `threadflo_production_isolated_workflows_20261011`; its Sales target is the loopback `threadflo_sales_20261001` fixture. Point Playwright at the matching development-only test server with `PLAYWRIGHT_SKIP_WEBSERVER=1`, the appropriate test token and `PLAYWRIGHT_BROWSERS_PATH=.playwright-browsers`.

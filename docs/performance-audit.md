# Threadflo performance audit — 2026-09-30

## Executive summary

The dominant architectural cost is a whole-business operational snapshot feeding a large, frequently changing client context. Opening a small screen can depend on products, history, inventory and accounting unrelated to that screen. Successful financial mutations then refresh that snapshot. Repeated record reconstruction and search indexing compound the cost. Development also forcibly warmed twelve routes, competing with the interaction being tested.

This patch implements bounded, low-risk improvements, not a replacement data architecture: indexed record/search computation, authenticated and identity-scoped hydration, restrained prefetching, paginated master-picker search, parallel independent bootstrap work, and opt-in timing diagnostics. Accounting transactions, stock rules, authorization and confirmation gates remain unchanged. The larger screen-specific API migration is still required; the interaction targets are **not yet established for production**.

## Evidence and measurement limits

Audit covered routes/layouts, middleware, providers, operational query/mutation services, masters, Sales/Purchases/Production, Intelligence, search, record views, capture/OCR/upload/vision, assets and configuration before making changes. No production deployment, database migration, paid AI call or live financial mutation was performed.

CPU baseline was taken before edits, using nine runs on a synthetic fixture: 1,000 products, 1,000 purchases and 5,000 purchase lines. Serialized fixture size is 1,291,450 bytes; this is **not a measured API payload**. Median and maximum (nearest-rank p95 with only nine samples) are reported. The benchmark is reproducible with `node --import tsx scripts/performance-benchmark.ts`. Original implementations were bundled outside the repository before changes; output equivalence was checked against synthetic and seeded data, including five search roles. Random generated UUIDs were normalized for comparison.

| Action / route | Observed before | Observed after | Interpretation |
|---|---:|---:|---|
| Reconstruct records, fresh snapshot | 92.65 ms median / 145.17 ms p95 | 6.02 / 13.62 ms | Synthetic CPU, not route latency |
| Reconstruct records, unchanged snapshot | 102.35 / 125.74 ms | 5.06 / 6.78 ms | No persistent result cache |
| Build master search index | 38.99 / 154.96 ms | 6.11 / 36.67 ms | Synthetic CPU, not network search |
| Initial app load | Not measured against live backend | Instrumented | Requires authenticated production-like run |
| Sales / sale form | Not measured against live backend | Instrumented | Same limitation |
| Purchases / purchase form | Not measured against live backend | Instrumented | Same limitation |
| Production / Intelligence / masters | Not measured against live backend | Instrumented | Same limitation |
| Existing record / transaction save | Not measured against live backend | Instrumented | No live mutation used as a benchmark |

Do not interpret missing observations as zero latency. Development compilation and mocked browser tests cannot validate the <100 ms navigation, <300 ms form, <500 ms record or <1 second save targets.

## Request and data-flow map

All operational pages inherit AuthProvider → PhaseProvider → OSStoreProvider → ThreadfloShell. Most operational interfaces are client-rendered. Below, “snapshot” means the shared operational request, not a screen-specific projection.

| Screen/action | Requests and sequencing | Volume / irrelevant data | Browser work and blocking |
|---|---|---|---|
| Initial load | Middleware session validation; browser session → auth/me; authenticated workspace → snapshot | Snapshot spans business products, stock, purchases, sales, production, parties, media and accounting | Hydration, item-master rebuilding and context updates; seed/local and remote transitions |
| Sales | Snapshot → visits request; legacy sales also come from snapshot | Visits endpoint can return 200 full visits; unrelated global domains still loaded | Search/filter/totals in browser; no full historical pagination |
| Sale form | Shared snapshot, visit/draft APIs as needed | Catalogue and stock derive from global state | Local editing is immediate; durable posting still waits for backend |
| Purchases | Shared snapshot; purchase record projection | All operational domains, not just recent purchases | Previously reconstructed all documents twice for one launcher render; now once |
| Purchase form | Snapshot, lifecycle/draft calls; master picker on demand; capture only when requested | Picker formerly fetched 200 records; now 25 visible rows plus sentinel | Draft/manual editing independent of AI; cloud save has explicit failure/recovery states |
| Production | Snapshot and job-specific interactions | Products/history and unrelated domains included | Job filtering and record projection client-side |
| Product/global search | Snapshot → local index | Whole datasets used to return at most 70 displayed results | Repeated linear lookups nested in index construction; now indexed, but still client-side search |
| Item master | Snapshot plus accepted profile queries in batches of 100 | Profiles can be loaded through all batches | Per-card inventory scans; substantial context-driven recomputation remains |
| Customer/supplier master | Snapshot | All parties; not a server-paginated directory | Client filter/render; separate purchase picker is now paginated |
| Intelligence | Home and debounced thread requests, plus global context | Thread list bounded at 40; home domain limits around 200 | Home/thread requests may overlap; thread authorization is serial N+1; bounded home limits are not pagination |
| Existing record | Snapshot → reconstruct records → find ID; purchase lifecycle request | Most reconstructed records discarded | Indexed reconstruction helps; direct authorized record endpoint remains needed |
| Normal transaction save | Actor authorization → ownership checks → idempotency/atomic commit → accounting work → snapshot refresh | Full snapshot refresh after a targeted write | No optimistic financial success; refresh contributes to perceived save latency |
| Stock / owner analytics | Global data and client aggregates | History and stock movements transferred | Aggregation should move to tenant-scoped database queries |

### Operational snapshot waterfall

`requireOperationalActor` validates user/profile/business and group. Eleven parent-table requests then run in parallel; dependent child-table requests follow in bounded chunks (80 IDs, concurrency four). The group-name lookup now runs concurrently with parent requests instead of preceding them. Child queries must remain dependent on validated parent IDs.

Configured parent caps total 35,700 rows: products 5,000; units 10,000; movements 5,000; purchases/sales/jobs each 2,000; locations 500; parties 2,000; entities 200; accounting 5,000; media 2,000. Child caps total another 28,000 rows. These are configured ceilings, **not observed row counts or a promise that Supabase will return that many rows**. `select('*')` also carries metadata/JSON. Existing completeness checks are important, and underlying PostgREST row caps need verification. Simply reducing these caps would silently damage downstream completeness assumptions.

## Top 10 bottlenecks

Ranking uses estimated impact × frequency × confidence. Unmeasured network costs are not presented as milliseconds.

| Rank | Path / cause | Impact and frequency | Confidence | Fix / difficulty / risk |
|---|---|---|---|---|
| 1 | Global snapshot and post-save full refresh | Very high potential transfer/query cost on entry, focus refresh and commits; live bytes/time unknown | High code evidence | Split bootstrap and screen reads, targeted invalidation; high difficulty/risk because consumers assume complete data |
| 2 | Monolithic OSStore/context and item-master rebuilding | High potential main-thread and rerender cost on most updates; profiler measurement pending | High structural, medium magnitude | Domain stores/selectors, stable actions, server aggregates; high difficulty, medium/high regression risk |
| 3 | Repeated record reconstruction with nested scans | 93 ms median in fixture, often repeated during navigation/detail rendering | High measured | Indexed grouping and reuse within one call; implemented, low risk with equivalence tests |
| 4 | Search index nested lookups | 39 ms median in fixture; recalculated when broad context changes | High measured | Indexed lookups implemented; server search still needed; low risk for index rewrite |
| 5 | Repeated auth/bootstrap work | Multiple auth/profile/business round trips per request plus middleware; time unknown | High code evidence | Gate hydration and identity-scope coalescing implemented; request-local auth reuse needs security review, medium risk |
| 6 | Aggressive route warming | Twelve forced HTML requests in development; potentially many prefetched record routes | High code evidence | Remove development warm-up, prefetch one likely next form in production, disable row prefetch; implemented, low risk |
| 7 | Unpaginated domain lists/profile scans | Scales with business size on masters/history/catalogue | High code evidence | Purchase master picker implemented at 25 rows with debounce; domain APIs/cursors remain high difficulty |
| 8 | Intelligence serial authorization queries | Up to 40 serial thread checks after list query | High code evidence; timing unknown | Scoped batch authorization/projection, preserve visibility semantics; medium difficulty/risk |
| 9 | Original images, shared client code and fonts | Potential bandwidth/decode costs on catalogue and first load; real image bytes unknown | Medium | Display derivatives, domain code splitting, WOFF2 subsets; medium difficulty; don't degrade OCR originals |
| 10 | Legacy synchronous AI and process-bound job execution | High duration when invoked, lower everyday frequency | High architecture evidence | Durable external workers; high difficulty; ordinary navigation must remain independent |

## Changes implemented

- `lib/threadflo/data.ts`: group purchases/sales/movements/jobs once, use first-match indexes and per-call product templates. Fresh line objects/IDs remain independent. No cross-user or cross-update record cache.
- `lib/master-search.ts`: first-match indexes, grouped lines and single-pass latest-version lookup. Preserve permissions, result order and tie semantics.
- `components/threadflo/Launchers.tsx`: compute purchase documents once per render.
- `lib/os-store.tsx`, `lib/operational/hydrate.ts`, `lib/operational/commit.ts`: wait for authenticated workspace before remote hydration; coalesce only in-flight requests within user+business scope. Delete entries on completion/failure. No result TTL or shared tenant cache.
- `components/threadflo/Shell.tsx`, `ui.tsx`: remove twelve-route development HTML warm-up; warm only the current tab's likely next form in production. Keep main tab prefetch, disable automatic row-link prefetch. Images already lazy; add asynchronous decoding, with no claimed bandwidth reduction.
- Purchase master picker/API: debounce search 250 ms, abort obsolete requests, stable name/ID ordering, 25 visible rows and a sentinel, explicit load-more, sanitized literal search, bounded offset, existing tenant/role filters retained. Local names with combining marks preserved. This is not pagination of all customer/supplier screens.
- Operational query: parallel independent group-name lookup with parent reads; explicit private/no-store response. All transaction semantics and snapshot fields preserved.
- Lightweight server/client instrumentation, benchmark and regression tests described below.

### Instrumentation usage

Server diagnostics are enabled in development unless `THREADFLO_PERF=0`; production requires explicit `THREADFLO_PERF=1`. Client diagnostics follow `NEXT_PUBLIC_THREADFLO_PERF` with the same default (public flags are build-time). Leave production disabled unless intentionally sampling.

`lib/server/performance.ts` uses AsyncLocalStorage to isolate concurrent requests. Instrumented routes: auth/me, operational query/mutate, purchase lifecycle/masters, sales visits, Intelligence workspace, OCR, uploads, capture submission and visual-decomposition jobs. `Server-Timing` and `[threadflo-perf]` logs expose route totals, auth/token/profile-business and query-table spans where available. Labels are static; no payloads, tokens, user names, IDs or SQL are logged. Totals include nested spans; do not sum them. Middleware time and external queue execution are **not** included in handler totals. OCR/upload/job totals are coarse timings, not separate provider/transfer spans.

`components/PerformanceDiagnostics.tsx` records bounded (200) browser samples in `window.__threadfloPerf`: sanitized screen labels, API resource durations/body bytes, long tasks and click-to-route-paint. A root React Profiler reports actual render duration in supported development builds. Route-paint is not data-ready time; production React profiling is not guaranteed. Resource body bytes may be unavailable/zero and are not database row counts. This covers purchase/sale forms, tabs, search, Intelligence, masters and record routes without logging dynamic record IDs. No large observability dependency was added.

## Assets, auth, database and deployment findings

- Production build succeeds. Shared first-load JS: 103 kB; search first-load JS: 268 kB; sale form: 349 kB; middleware: 92.4 kB. These are Next build estimates, not browser transferred bytes or before/after gains.
- Large globally imported OSStore (~336 kB source) includes seed/domain logic and many changing context values. Source size is not compressed bundle size. Most operational components require browser state; blindly removing `use client` is unsafe.
- Fonts are local with swap; Inter TTF files are approximately 856/884 kB, Tiro approximately 408 kB each. No external font request is needed. Font subsetting/WOFF2 is future work.
- Shared photo rendering is lazy, but URLs can point to originals. Historical thumbnail coverage, real image sizes and duplicate downloads remain unmeasured. Preserve originals for analysis; generate immutable display derivatives for cards.
- Middleware validates Supabase sessions and routes validate again. Auth/me also ensures default workspace records. This patch does not remove validation or cache permissions across requests. Build warns about Supabase's `process.version` use in the Edge middleware import path; investigate separately, not by dropping auth.
- Existing parent queries largely run in parallel. Missing indexes cannot be proven from source alone; no index was added without EXPLAIN/actual plans. Pagination needs tenant-leading indexes matching verified predicates/order, not speculative blanket indexing.
- No checked-in Vercel region configuration establishes compute placement. Live function region, Supabase region, cold-start distribution and deployed function sizes were not accessible/verified in this audit. Keep database-dependent APIs on Node unless evidence supports another runtime; co-locate compute with DB after verifying actual regions. No deployment settings were changed.

## AI and safe saving

Smart Capture v2 already persists capture runs/stages, uploads privately and allows review/manual correction. Its worker continuation uses Next `after()` and polling/recovery, **not an independently running durable queue consumer**. Legacy OCR waits for a provider in the HTTP request; older visual decomposition paths include process-lifecycle work/Python-heavy pipelines. These are not normal navigation dependencies, but remain production reliability concerns.

Recommended boundary: authenticate upload → persist draft and durable job → return job ID → external worker claims with lease/idempotency → stage/progress persistence → UI polls/subscribes → human confirms. Provider failure must retain the manual draft. Do not automatically post extracted inventory/accounting. No fake background-worker claim or large worker rewrite is included here.

Local form/line edits already respond immediately; draft recovery distinguishes device/cloud failure. Financial saves still wait for verified atomic server success. Do not optimistically claim received stock or completed accounting. Future targeted refresh must distinguish committed mutation from refresh failure rather than encourage duplicate resubmission.

## Validation

- Production build and TypeScript check passed (existing lint/runtime compatibility warnings remain).
- Existing latency, operational security, inventory and accounting tests passed; accounting suite uses memory, not live financial records.
- New `node --import tsx scripts/performance-regression-tests.ts`: first-match/group ordering, Unicode and injection-safe search bounds, concurrent timing isolation, disabled diagnostics, error propagation, same-identity hydration coalescing and cross-identity separation.
- Original/optimized record and search outputs compared on synthetic and seed fixtures, for owner/sales/purchase/production/viewer roles.
- Seven browser tests passed on the isolated local server with mocked cloud APIs: two capture/mobile manual-entry cases, four draft recovery/failure cases, and debounced supplier search with 25-row pagination. No intermediate keystroke requests were observed in the picker test. Mobile screenshot: `/private/tmp/threadflo-performance-picker.png`. This does not measure production network latency.

## Remaining work

### P0

1. Measure authenticated production-like p50/p95 (cold/warm) on representative small/large tenants: navigation, form/data ready, record ready and committed save; capture request counts/bytes and Server-Timing. Establish before/after from the same data/device/network.
2. Replace global snapshot dependence with small bootstrap + tenant-authorized screen queries. Paginate products, sales, purchases, production, parties/history and global search; retain complete-data contracts until each consumer migrates. Add direct record read and mutation-specific invalidation.
3. Profile OSStore cascades and split domain subscriptions/actions; move stock/accounting summaries to tested database aggregates. Never substitute partial client data for authoritative totals.

### P1

1. Batch Intelligence visibility checks and paginate histories with deterministic cursors; add authorization equivalence tests.
2. Dedicated durable capture/vision workers with leases, retry/backoff, idempotent stage writes and cancellation. Separate CPU/GPU workloads from Next request lifecycle.
3. Production DB EXPLAIN/index review and actual Vercel/Supabase region verification; optimize measured slow predicates only.
4. Representative browser performance fixtures across mobile devices; stable data-ready marks, API spans for mutation RPC/accounting and provider stages.
5. Thumbnail derivatives and card dimensions; safe per-tenant stable-metadata cache with explicit invalidation on edits and sign-out.

### P2

1. Domain bundle splitting, fonts to licensed subsets/WOFF2, route-specific server rendering/streaming where data contracts permit.
2. Fine-grained skeletons/retained prior data and selective hover detail prefetch after screen-specific reads exist.
3. Production performance budgets and regression thresholds on controlled runners (not flaky laptop wall-clock assertions).

## Architecture recommendation

Separate four concerns: small authenticated workspace context; paginated screen read models; authoritative transactional commands; durable asynchronous analysis. Cache stable metadata only within explicit user/business scopes, invalidate on confirmed writes, and retain transactional posting as the sole authority for inventory/accounting. This incremental separation addresses the dominant bottleneck without making incomplete snapshots appear complete.

## Screen-specific data architecture implementation

Implemented on branch `codex/screen-specific-data-performance`. The historical findings above remain the baseline; this section records the targeted Sales/Production changes.

### Architecture and endpoint contracts

The authenticated workspace bootstrap is now `GET /api/workspace/bootstrap`. It returns the actor, business, authorised entities, locations and active entity only. The Sales and Production landing routes use it and do not wait for `/api/operational/query`. Legacy routes still hydrate OSStore when they need the complete legacy contract.

| Endpoint | Contract | Bound / pagination | Authorization |
|---|---|---|---|
| `GET /api/sales/home?entity=&filter=&q=&cursor=` | Confirmed page, meaningful drafts, counts, bounded legacy rows, `nextCursor` | 20 rows; offset cursor is opaque to the UI contract and can later become a keyset cursor | Authenticated business plus allowed entity |
| `GET /api/sales/customer-balance?entity=&customer=&exclude=` | Server aggregate for earlier outstanding balance | One numeric aggregate; no visit transfer | Same business/entity checks |
| `GET /api/sales/customers?q=&offset=` | Customer `id,name,phone` search | 25 rows, literal sanitized search, next offset | Authenticated business group |
| `GET /api/production/home?entity=&filter=&q=&cursor=` | Bounded jobs/drafts, counts, referenced workers, recent moves and basic configuration | 20 jobs, 20 drafts, 20 moves; server filter/search | Request-scoped Production access context |
| `GET /api/production/jobs/:id?entity=` | Exact job, its custody/input stock, referenced products/worker, last 100 events/issues/receipts | One job; no unrelated jobs | Exact group/entity plus ledger permission |
| `GET /api/production/stock/search` | Matching authorised stock identities plus referenced product projections | 25 rows | Request-scoped entity access |
| `GET /api/production/workers/search` | Worker `id,name,phone,party_type,metadata` | 25 rows | Request-scoped entity access |
| `GET /api/production/products/search` | Product output-picker projection | 25 rows | Request-scoped entity access |

`/api/production/workspace` remains a compatibility route. Its GET now delegates to the bounded home or exact-detail implementation. POST remains the authoritative command route.

### Query behavior

| Path | Before | After |
|---|---|---|
| Sales home | Batch every visit in groups of 1,000, filter/count in Node, slice 20 | Indexed database search/filter/count, return 20 |
| Sales customer balance | Fetch a broad visit list and reduce in the browser | Tenant/entity/customer SQL aggregate |
| Customer picker | Up to 1,000 customers, client filter | 25 matching rows per request |
| Production home | All jobs, products, workers, locations, stock and all committed Production idempotency rows | 20 selected jobs plus bounded drafts/moves, referenced workers and complete basic branch configuration |
| Production detail | Call broad `productionData()` first, then load selected history | Exact job first; query only its custody, referenced identities and bounded history |
| Production command | Broad `productionData()`, all group stock, repeated authorization | One request-scoped access context; exact job, referenced stock/products/worker and that job's custody |
| Recent moves | All committed Production idempotency history then JS filter | Indexed entity/action predicate ordered newest, limit 20 |

The additive migration `036_screen_specific_performance.sql` adds search projections and indexes matching these predicates: Sales scope/status/search/customer balance; Production scope/status/search/job custody; and recent idempotency operations. Existing migrations and transactional RPC behavior are unchanged.

### Request counts

| Action | Before | After |
|---|---:|---:|
| Sales home page 1 | 1 request transferring every visit | 1 request returning 20 |
| Open Production job | 1 broad workspace GET | 1 exact job-detail GET |
| Save Production draft | POST + detail GET | POST |
| Production issue/receive/accept/rework/move | POST + detail GET in `send()` + another detail GET in `selectJob()` | POST; returned job/stock/event/receipt patches local state |
| Ambiguous Production recovery | operation GET + broad/detail refresh | operation GET; committed response patches local state |

The request-count regression test checks that `send()` no longer calls `load(result.job?.id)` and that commands no longer call `productionData()`. Browser request counting remains part of the isolated connected suite.

### Measured synthetic results

`npm run benchmark:screen-reads` ran an in-process PostgreSQL-compatible fixture with 20,000 sales, 20,000 jobs, 40,000 stock rows and 60,000 events. These are observed local medians after one warm-up, not hosted p50/p95 and not network/render measurements.

| Action | Before | After | Response/query rows |
|---|---:|---:|---|
| Sales page 1 | 240.65 ms / 5,157,245 B | 15.69 ms / 3,680 B | 20,000 → 20 |
| Production home | 378.18 ms / 8,607,523 B | 28.22 ms / 1,682 B | 20,000 jobs → 20 |
| Open Production job | 330.83 ms / 8,607,682 B | 0.41 ms / 372 B | 19,999 unrelated jobs → 0 |

The byte values serialize the benchmark query results. Live Supabase, authentication, function cold starts and browser rendering are excluded. Production-like p50/p95 still requires a deployed representative tenant.

### Correctness boundaries retained

Production authorization is computed once per request and passed through home/detail/command helpers. Destination branch grants, private media ownership, sales-linked input immutability, exact stock identity, complete custody for the selected job, revision checks, role permissions, idempotency hashes and `commit_production_workspace` remain enforced. Command responses add the already-validated stock/event/receipt effects after the transactional RPC succeeds; uncertain recovery still checks the persisted operation before any retry.

### Remaining global snapshot consumers

The following areas still use OSStore and therefore remain candidates for screen-specific migration:

- Sales record-sale/catalogue, Sales returns, customer detail and print documents.
- Purchase forms, purchase workspace, vouchers, invoice review, purchase returns and debit/credit notes.
- Inventory workspace, item/product detail, stock scanning and Inventory Master.
- Legacy Production Passport and print documents; the new Production workspace uses OSStore only as a fallback while bootstrap loads. Production scanner values resolve through bounded Production search endpoints.
- Profiles, people/admin, settings/integrations, accounting, messages, flow, global search, More/Masters and sidebar access components.
- Intelligence still reads the active entity from OSStore although its connected data APIs are separate.

Concrete source groups are `components/threadflo/sales/SalesWorkspace.tsx`, `SalesReturns.tsx`, `SalesCatalogue.tsx`; `components/threadflo/VoucherForm.tsx`, `Launchers.tsx`, `Masters.tsx`, `ItemMasterV2.tsx`; `components/master/*Workspace.tsx`; `components/os/*`; and the `app/print/*`, `app/inventory/*`, `app/profiles/*`, `app/settings/*`, `app/accounting`, `app/scan`, `app/flow`, `app/messages` and customer-detail routes listed by the repository `useOSStore` search.

### Remaining P1/P2 work

- Migrate the Sales catalogue/product picker and returns search to bounded APIs, then replace their remaining whole-snapshot refresh with product/sale-specific invalidation.
- Add cursor/keyset pagination for Production history beyond the bounded initial 100 events/issues/receipts and for Sales returns/history.
- Move the shared scanner's default product resolution off OSStore for its remaining Inventory, Sales, Passport, global-search and scan-page consumers; Production already overrides it with bounded server search.
- Migrate Purchase, Inventory, master/profile, record and print consumers before shrinking `/api/operational/query` fields or limits.
- Collect authenticated hosted p50/p95, database timing and response sizes with representative tenant data; run EXPLAIN on the new search/count functions before further index changes.
- Keep the current 650 ms Sales and 900 ms Production autosave debounce until request-volume measurements justify changing them. Draft POSTs no longer trigger Production workspace reloads, so debounce can be assessed independently.
# 2026-10-01 follow-up: cloud upload and application regression audit

## Scope and evidence

Reviewed invoice acquisition/upload/start/polling, authentication/bootstrap reads,
shared record/search reconstruction, and existing Sales/Production bounded-read
guards. This is not a claim that every authenticated production screen has been
benchmarked. No remote migration or production upload/transaction test was run.

Production request timestamps from the reported invoice attempt spanned roughly
18 seconds across reserve, finalize, selection and queue calls. These are request
timestamps, not isolated storage-transfer timings. The original flow made five
app-server requests for a single page, in addition to the direct storage upload.
Commit `4d571b0` reduced this to two by combining verification, selection and queue
startup in one authenticated request. Vercel reported that production deployment
Ready on `www.threadflo.in`. Request-scoped authorization reuse does not cache
permissions across requests or users; worker authorization remains independent.

## Further changes

- Status polling now checks source ownership with at most four concurrent checks
  instead of serially checking up to eight pages. Every check must succeed before
  results are exposed; denied sources still fail closed.
- Original-file verification is capped at two concurrent files. Unlike metadata
  checks, verification reads bytes and can run PDF workers, so unconstrained
  parallelism can increase memory contention and tail latency.
- Stage timing is enabled for capture reserve/start so subsequent real requests
  can distinguish authorization, upload preparation, source verification and queue
  startup. It does not log document contents or credentials.

## Local measurements and regression coverage

Synthetic fixture: 1,000 products, 1,000 purchases, 5,000 lines, 1,291,450 input
bytes; nine runs on the development machine. These are CPU timings, not cloud
latency or mobile-device benchmarks.

| Operation | Median | Worst of nine |
| --- | ---: | ---: |
| Record documents, fresh snapshot | 6.05 ms | 17.96 ms |
| Record documents, unchanged snapshot | 4.96 ms | 7.05 ms |
| Master search index | 6.15 ms | 35.03 ms |

Performance regression, latency, and screen-specific checks passed: identity
scoping, in-flight request deduplication, retry/expiry/eviction, bounded concurrent
work, preservation of manual edits, bounded Sales/Production home queries, targeted
Production command context and patching returned results without a full reload.
Capture fast-path tests additionally cover source-target isolation, revision
forwarding, denied verification never enqueueing, and bounded file verification.

## Remaining risks and validation gaps

- Authentication still performs token validation followed by profile/business
  and operational-access reads. Do not replace these with a cross-user or stale
  permission cache just to improve timings.
- Some purchase, inventory, accounting and search consumers still depend on a
  broad shared snapshot. Safely moving each consumer to bounded, screen-specific
  reads is a separate architectural change; truncating existing data is unsafe.
- Actual storage transfer, OCR provider time, regional network latency and cold
  starts remain outside the synthetic benchmark. The model can still take time
  after cloud saving finishes; those are separate stages.
- Hosted authenticated p50/p95, representative mobile-network measurements and
  production database query plans remain unverified. The next real user capture
  can supply stage logs without creating test records in production.

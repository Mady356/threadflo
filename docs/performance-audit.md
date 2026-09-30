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

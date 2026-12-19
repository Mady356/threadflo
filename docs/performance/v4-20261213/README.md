# Performance V4: everyday shop operations on a cheap phone

Measured 13 December 2026 on the fictional cap-seller fixture from V2/V3 (2,000 colourway products, 20,400 stock rows, 3,000 production jobs, 38 parties). Production Next builds on a loopback Supabase stack behind the gzip proxy. Chromium at 390×844, touch, with 4× and 6× CPU slowdown. "Constrained" is Lighthouse slow 4G: 150 ms RTT, 1.6 Mbps down, 750 kbps up. No physical phone, camera or printer.

- **Before:** #114's head `88f6d200` (it already contains Performance V3, #117).
- **After:** this branch at the commit that adds this report.
- Both builds read the same seeded business, so data volume is identical.

## How it was measured

`scripts/perf/v4-shop-timings.cjs` runs every journey 5 times per cell (CPU × network), in fresh browser contexts. p95 is nearest-rank over all samples in the cell (5 to 40 samples; see `tables.md`).

Timings are taken **inside the page**. The first full run used Playwright's own waits, and on slow 4G those saw some screens up to 450 ms after they were painted (a scanned piece's heading was in the DOM at 433 ms, Playwright reported 913 ms). That run's numbers are not used. Now a mutation observer checks the wanted condition once per animation frame and records `performance.now()`; actions start at the page's own capture-phase click or input event, page loads at navigation start. These are lower than V3's numbers for the same screens, which also included Playwright's overhead, so V3 and V4 figures are not comparable.

| Measure | What it is |
|---|---|
| cold.\<module\> | Fresh browser, URL opened, until the module's first control is usable |
| cold.SalesResults | Same, until the first Sales stock card is listed |
| reopen.\<module\> | The next day's first open: app code already in the browser cache, data not |
| startup.auth | Signed-in open of `/` until the tab bar is usable |
| warm.\<module\> | Tab tap until the module's first control is usable (module visited before) |
| feedback.tab | Tab tap until the tapped tab shows as current |
| search.sales | Typing a design in Sales until its colourway card is listed |
| add.sale | Tapping a card until the cart shows the piece |
| scan.production | Find tapped on a decoded label until the piece is shown |
| scan.productionJobs | The same, until its production jobs are listed |
| lookup.supplier / search.purchaseItem | Typing in Purchase until the supplier / saved item is offered |

## Results against the targets (after, p50 / p95)

| Target | 4× ordinary | 4× slow 4G | 6× ordinary | 6× slow 4G | Verdict |
|---|---|---|---|---|---|
| Warm module navigation < 300 ms | 93–177 / 147–398 ms | 72–272 / 152–370 ms | 111–211 / 163–385 ms | 95–357 / 258–448 ms | Met at p50 except Sales on 6× slow 4G (357 ms). p95 exceeds 300 ms for Sales in every cell. |
| Search < 300 ms | Sales 731 ms; Purchase item 139 ms | Sales 643 ms; item 314 ms | Sales 622 ms; item 85 ms | Sales 637 ms; item 258 ms | **Not met for Sales.** Purchase item search met except on 4× slow 4G. |
| Barcode lookup < 500 ms | 253 / 298 ms | 398 / 738 ms | 298 / 381 ms | 464 / 800 ms | Met at p50 everywhere; p95 not met on slow 4G. |
| Cold module open < 1 s | 0.91–1.17 s | 2.71–3.83 s | 1.23–1.56 s | 2.98–4.18 s | **Not met** for a first-ever open. Reopening with code cached: 0.57–0.69 s (4×), 0.65–0.87 s (4× slow 4G), 0.70–0.91 s (6×), 0.86–1.03 s (6× slow 4G): met except Production on 6× slow 4G. |
| Immediate feedback | 14 / 23 ms | 13 / 23 ms | 19 / 36 ms | 20 / 27 ms | Met. The tapped tab shows as current within 1–2 frames. |

### What changed, before → after p50

| Journey | 4× ordinary | 4× slow 4G | 6× ordinary | 6× slow 4G |
|---|---|---|---|---|
| Barcode lookup, piece shown | 385 → 253 ms (−34%) | 585 → 398 ms (−32%) | 483 → 298 ms (−38%) | 600 → 464 ms (−23%) |
| Barcode lookup, jobs listed | 593 → 479 ms (−19%) | 808 → 632 ms (−22%) | 708 → 513 ms (−28%) | 858 → 684 ms (−20%) |
| Cold Sales, first results | 2.44 → 1.57 s (−36%) | 4.34 → 4.19 s (−4%) | 2.26 → 1.90 s (−16%) | 4.86 → 4.67 s (−4%) |
| Reopen Sales, first results | 1.50 → 1.06 s (−29%) | 1.34 → 1.24 s (−8%) | 2.50 → 1.29 s (−48%) | 1.47 → 1.49 s (+2%) |
| Cold Purchase | 875 → 908 ms (+4%) | 2.74 → 2.71 s (−1%) | 1.56 → 1.31 s (−16%) | 3.01 → 3.12 s (+4%) |
| Cold Production | 1.06 → 1.17 s (+10%) | 3.66 → 3.65 s (0%) | 1.77 → 1.56 s (−12%) | 4.11 → 3.81 s (−7%) |

Full per-cell tables for every measure are in [`tables.md`](tables.md); raw samples in `before.json` and `after.json`.

**Honest reading.** The barcode and first-Sales-results gains repeat across all cells and both after-runs. The cold Purchase and Production changes are inside run-to-run noise at 4× (an earlier after-run measured them 7–10% faster rather than 4–10% slower). On 4× ordinary, warm navigation measured 17–51% slower than before in this run (70–151 ms → 93–177 ms), but equal (65–149 ms) in the previous after-run; the likely cause is that the background snapshot is now applied rather than thrown away when its screen changes (see change 4), so its main-thread work sometimes lands during a tab switch. All warm values stay under 300 ms at p50.

## Changes

1. **The scanner hands its answer to the item screen** (`lib/scanner/identity.ts`, `ProductCodeScannerDialog.tsx`, `app/scan/item/[id]/page.tsx`). A production scan asked `/api/scanner/resolve` three times in sequence: in the scanner, again on the item screen, then again for the piece's jobs. The scanner now leaves its match in tab memory for at most 5 seconds, keyed by workflow, location, exact label and record id. The item screen shows it at once and, in the same moment, asks the server for the piece with its jobs, which also re-checks the label. If that check disagrees, the screen shows "This label changed. Scan it again." as before; if jobs cannot be read, it re-checks the label alone and shows "Related work unavailable", as before. A retry never uses the hand-off. One request fewer per scan.
2. **The workspace is asked for alongside the session check** (`lib/workspace-bootstrap.tsx`). On a signed-in page load, `/api/workspace/bootstrap` starts when the code loads instead of after `/api/auth/me` returns. The answer is used only if the session check then identifies the same user and business; any other answer, including a refused one, is dropped and the workspace is asked for again exactly as before. Nothing is shown before the session check finishes.
3. **The opened screen goes first** (`ModuleNavigation.tsx`, `lib/os-store.tsx`). The tab bar prefetched three other modules' route payloads and code as soon as it painted, and the background snapshot started at the first idle moment, while the opened screen's own requests were still in flight. On a cold Sales open the catalogue request took 1.7 s next to the snapshot and 0.3 s alone. Tab prefetch now waits 1.2 s and then an idle moment; the snapshot on Purchase, Sales, Production and Intelligence homes waits 2 s and then an idle moment. Forms that need the snapshot still load it immediately.
4. **A background snapshot is no longer thrown away and downloaded again** (`lib/os-store.tsx`). Moving to another screen re-ran the hydration effect, and a snapshot that arrived afterwards was discarded. With change 3, the 300-operation session test showed 14 full snapshot downloads (about 850 KB each) in one 25-operation window. An answer for the same account is now applied; a different account never receives it. After the fix: 0–1 per window, 5 in 300 operations (base build: 6).
5. **A refresh after a commit never reuses an older snapshot request** (`lib/operational/hydrate.ts`, `commit.ts`). Background loads share one in-flight request per account. A refresh after a sale or purchase could join a request that started before the commit and so miss it. That refresh now always makes its own request, requests are numbered, and the store ignores an answer older than one it already applied. Found while fixing 4; it predates this branch.

Nothing caches stock, prices, balances, permissions or success states for longer than before. No API route, database query, migration or server read path was changed.

## Extended session (300 operations, one tab, 4× CPU)

`scripts/perf/v4-extended-session.cjs` cycles Sales searches (every fifth also adds a piece), production label lookups, Purchase supplier lookups left unsaved, and More. Every 25 operations it forces garbage collection and records heap, DOM nodes, listeners and requests.

| Every 25 operations | Before | After |
|---|---|---|
| JS heap after GC | 13.6 MB at start, 18.5 MB at 25, 20.8 MB at 300 | 13.6, 18.5, 20.9 MB |
| DOM nodes / listeners | 338–498 / 769–836, no growth | 326–620 / similar, no growth |
| API requests | 97–104 | 89–96 (one resolve fewer per scan) |
| Snapshot downloads | 0–2, 6 in total | 0–1, 5 in total |

The heap grows about 5 MB during the first 25 operations (route code and caches) and then levels off near 21 MB; `lib/client-cache.ts` caps memory at 60 entries and one snapshot. No leak, no growing request count, and no slowdown between the first and last quarter (`extended-session-*.json`, `firstQuarter` / `lastQuarter`). Timings in that test include Playwright overhead and are for trend only.

## Not achieved, and why

1. **Sales search (620–730 ms).** About 300 ms is the server describing every product's stock and prices before filtering (`salesCataloguePage`), plus a 200 ms typing debounce. Describing only the matches changes how facets and totals are computed; it belongs with the scaling work, which reports 5.5 s at 10,000 products and 10–36 s at 50,000 for this path (#130). I did not change it to avoid overlapping that branch. With that fixed, Sales search would land near 300 ms on ordinary networks.
2. **First-ever open on slow 4G (2.7–4.7 s).** Dominated by bytes: 400–575 KB of JavaScript and up to 25 stylesheets before the session check can run, then the module's data. The reopen numbers show what cached code gives (0.65–1.03 s). Reducing this means smaller route bundles and a service worker that pre-caches the four modules' code; not attempted here.
3. **Cold open on a fast network (0.9–1.6 s).** The chain is hydration (about 450 ms at 4×), the session check, then the module's own request. The shell deliberately shows nothing until the session is verified. Showing module chrome earlier would be a product decision.
4. **More, worker balances and passport finder** still read the whole-business snapshot (about 850 KB gzipped, about 1 s of main-thread work at 4×). The scaling thread is replacing it with a bounded working set (#130).
5. **Photos re-download on every view.** Thumbnails are served `private, no-store` and catalogue photos redirect to one-minute signed URLs. The code comment says private thumbnails follow the originals' storage policy, so I did not relax it. `ETag` with `private, no-cache` would keep authorisation on every view and save the bytes on a repeat view; that needs an owner decision on storing private product photos in the phone's HTTP cache. **Decided 18 Dec 2026: ETag + `private, no-cache`.** Product photo thumbnails (`/api/products/<id>/passport/photo/<asset>?view=thumbnail` for stored thumbnail derivatives up to 1 MB, and product-mode `/api/capture/assets/<id>?view=thumbnail`) are now served with an ETag. Every view is still authorised first, then an unchanged photo gets a `304` with no body and no storage read (`scripts/perf/private-image-cache-tests.ts`). Display and original views, legacy product media and non-product captures such as invoices keep `no-store`. The bytes saved on slow 4G have not been measured yet.

## Tests

- `node --import tsx scripts/perf/scanner-handoff-tests.ts`: 10/10 (exact workflow, location, label and record; 5-second expiry; matches only).
- `node --import tsx scripts/perf/snapshot-request-tests.ts`: 9/9 (sharing per account, never across accounts, fresh request after a commit, numbering, an older answer does not drop a newer shared request).
- `tsc --noEmit`: clean. eslint on changed files: no new findings.
- Both production builds pass `next build`.
- Not run here: the browser suites that need the isolated Sales and Production test databases, and the interruption suite. They exercise the same commit paths; changes 4 and 5 touch only snapshot hydration.

## Reproducing

```
npx supabase@3.5.0 start --workdir <dir>       # a copy of supabase/ with project_id changed
npx supabase@3.5.0 status -o json --workdir <dir> > status.json
node scripts/integration/real-auth-server.mjs 3291 status.json build   # before (checkout 88f6d200)
node scripts/integration/real-auth-server.mjs 3292 status.json build   # after
# serve each: THREADFLO_PERF=1 node scripts/integration/real-auth-server.mjs <port> status.json start
#             node scripts/perf/compressing-proxy.mjs <port+100> <port>
PERF_BASE=http://127.0.0.1:3391 PERF_ONLY=cold,reopen,warm,actions PERF_FIXTURE=out/fixture.json \
  node scripts/perf/v4-shop-timings.cjs status.json out before
PERF_BASE=http://127.0.0.1:3392 PERF_ONLY=cold,reopen,warm,actions PERF_FIXTURE=out/fixture.json \
  node scripts/perf/v4-shop-timings.cjs status.json out after
PERF_BASE=http://127.0.0.1:3392 node scripts/perf/v4-extended-session.cjs status.json out/fixture.json out/session.json
```

The first timings run seeds one fictional business into the loopback stack and writes its sign-in to `fixture.json`; keep that file out of commits. Delete the stack afterwards with `supabase stop --no-backup`.

No production, hosted database, deployment or merchant data was touched.

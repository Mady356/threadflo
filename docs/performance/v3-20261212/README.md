# Performance V3: complete snapshot, smaller job rows, stock read by product

Measured 12 December 2026 on the fictional cap-seller fixture (2,000 colourway products, 20,400 stock rows, 3,000 production jobs). Production Next builds on a loopback Supabase stack behind a gzip proxy. Chromium at 390×844 with 4× CPU slowdown. "Constrained" means 150 ms RTT, 1.6 Mbps down, 750 kbps up. No physical phone.

- **Before:** integration head `13c00f6a`, which includes #111.
- **After:** `7cfeda28` on `claude/perf-v3-1797056693`.

## The main finding: the snapshot was silently incomplete

Every parent read in `loadOperationalSnapshot` used `.limit(N)`, with N up to 10,000. PostgREST returns at most `max_rows` rows, which is 1,000 in this repository's config and by default when hosted. The completeness check compared row counts against N rather than against the cap, so the response said `complete: true`.

As a result, on a 2,000-product catalogue:
- the device received 1,000 products, 1,000 stock rows and 1,000 jobs, chosen in whatever order the database returned them;
- both Purchase sources (device store and server) build their supplier item lists from that snapshot, so the second thousand items were unfindable.

Earlier benchmarks passed only because the target item happened to be among the first thousand rows. After the local database grew, the same benchmark failed on the base build ("Select saved item" never showed `CAP001-BLK`).

The fix pages every parent read and every child chunk:
- the first page carries an exact count, and the remaining pages are read concurrently;
- each read uses a stable order with `id` last;
- reads stop at the existing limits, and `limitsHit` now reports truncation accurately.

| Snapshot on the fixture | Before | After |
|---|---|---|
| Products | 1,000 (silently cut) | 2,000 |
| Stock rows | 1,000 (silently cut) | 10,000 (limit; reported incomplete) |
| Production jobs | 1,000 (silently cut) | 2,000 (limit; reported incomplete) |
| Raw JSON | 5.3 MB | about 10.5 MB |
| Transferred (gzipped) | 365–383 KB | 847–848 KB |
| Server time p50 | 216 ms | 406–597 ms (2 samples) |
| Main-thread long tasks while /more loads | 375–596 ms total | 788–1,016 ms total |

Main-thread figures are 3 runs each; this run's "after" was measured before the stock-row read change.

## What made the complete snapshot affordable

1. **Production job state left out** (`1f58216a`). `production_jobs.workspace` and `workspace_search` hold Production V2's committed job state, but Production reads that state from its own bounded routes. No snapshot reader on the device uses it: `ProductionJob` has no such field and nothing in the store references it. It was 2.6 MB of the 5.3 MB truncated snapshot, and jobs fell from 3.43 MB to 0.84 MB per 1,000. Visibility filtering still sees the full row before it is slimmed.
2. **Stock rows read by product** (`7cfeda28`). The old read joined through products and sequentially scanned every business's stock rows on each page, about 200 ms a page locally. It now reads by product id through the existing `(product_id, status)` index, and each 80-product chunk also pages. Complete-snapshot server time fell from a median of 863 ms to 406–597 ms.
3. **Purchase source skips parents it never reads.** The server path no longer loads production jobs, movements or accounting.

A browser check confirms that the device store and the server Purchase source still give the same supplier, the same search result and the same line, and that drafts restore from both (`scripts/perf/purchase-source-parity.cjs`). The Item Master parity test and `scripts/purchase-source-tests.ts` pass.

## Journeys, p50 / p95 (5 runs per cell)

The "before" build silently drops half of a 2,000-item catalogue, so faster Purchase times there were partly bought with missing items.

| Journey | Visit | Ordinary before → after | Constrained before → after |
|---|---|---|---|
| Purchase (device store) | cold | 2.18 / 2.62 → 2.46 / 2.96 s | 4.20 / 4.30 → 4.35 / 4.48 s |
| Purchase (device store) | repeat | 2.37 / 2.57 → 2.59 / 2.60 s | 3.05 / 3.19 → 3.20 / 3.29 s |
| Purchase (server source) | cold | 2.78 / 3.62 → 3.13 / 3.41 s | 4.13 / 4.31 → 4.36 / 4.38 s |
| Purchase (server source) | repeat | 2.52 / 2.73 → 2.94 / 3.19 s | 3.27 / 3.58 → 3.73 / 3.79 s |
| Production scan | cold | 2.39 / 2.48 → 2.40 / 2.45 s | 2.85 / 3.11 → 2.88 / 2.95 s |
| Production scan | repeat | 2.33 / 2.40 → 2.36 / 2.47 s | 2.31 / 2.41 → 2.34 / 2.40 s |
| Sales colourway add | cold | 2.13 / 2.13 → 2.12 / 2.14 s | 2.48 / 2.54 → 2.56 / 2.60 s |
| Sales colourway add | repeat | 1.95 / 1.97 → 1.92 / 2.06 s | 1.96 / 2.38 → 2.05 / 2.45 s |

- Request counts are unchanged in every journey (median 4–8 API requests). Full tables are in `p50-p95-*.md`.
- Purchase is 4–16% slower at p50 because it now loads and links all 2,000 items. Production and Sales are within ±4%.
- The first complete-snapshot build, before the stock-row read fix, made server-source Purchase 44–73% slower. The fix recovered most of that.

## Other items investigated

| Item | Result |
|---|---|
| Duplicate Production home requests | Not duplicates. The worker charges view asks `/api/production/home` for the Active and the Completed pages in parallel, because unpaid charges can sit in either. Merging them needs a server filter for both; the saving is one parallel request. |
| 60-second concurrent receipt timeout | Not reproduced. 9 runs of the four two-screen cases (same purchase from two tabs, same sale from two tabs, one piece in two sales, a second screen receiving a received job) passed 36/36 in 33–38 s each, 3 runs of them during a production build. The earlier intermittent case (one Production tab sending nothing) was fixed in `d641655d` on #100. |
| Sales catalogue processing before pagination | Still about 390 ms on 2,000 products. Filters, facets and totals depend on described stock, so describing only the page would change results. Not changed. |
| Image delivery | Cards use `loading="lazy"` and request capture thumbnails. Two costs remain: a photo without a thumbnail derivative falls back to the original file, and every image redirect is `no-store` with a 60-second signed URL, so the browser re-asks on each view. |
| Worker balances and production history | Unchanged from V2 (1.0–1.6 s). Each still triggers a full snapshot load on a full page load. |
| Cache invalidation | No cache scope changed. The device cache stays keyed by user and business, commits still refresh explicitly, and photos are resolved per request. |

## Remaining bottlenecks

1. **The whole-business snapshot does not scale.** A complete snapshot for this fixture is about 850 KB gzipped and about 1 s of main-thread work at 4× CPU. Stock rows are capped at 10,000, so the fixture's 20,400 rows are reported incomplete. Screens that read the store (Purchase, More, passport finder, global search) need bounded, per-screen reads.
2. The server Purchase source rebuilds the full catalogue on each request, at about 400–600 ms of server time.
3. The Sales catalogue describes every product before it paginates.
4. Image redirects cannot be cached.

## Reproducing

```
node --import tsx scripts/perf/item-master-index-parity-tests.ts
node scripts/integration/real-auth-server.mjs 3291 <status.json> build
scripts/perf/run-mobile-timings.sh <status.json> <out> after 3291
node scripts/perf/p50-p95-table.cjs <out>/before-ordinary.json <out>/after-ordinary.json
PERF_BASE=http://127.0.0.1:3391 PERF_THROTTLE=0 STEPS="$(cat scripts/perf/probe-snapshot-size.js)" \
  NODE_PATH=$PWD/node_modules node scripts/perf/probe-harness.cjs <status.json> <out>
PERF_BASE=http://127.0.0.1:3391 node scripts/perf/purchase-source-parity.cjs <status.json> <out>
```

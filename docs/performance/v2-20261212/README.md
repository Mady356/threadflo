# Performance V2: module opening, Purchase snapshot, catalogue photos

Measured 12 December 2026 on the fictional cap-seller fixture (2,000 colourway products, 20,400 stock rows, 8 suppliers, 30 workers, 3,000 production jobs). Production Next builds on a loopback Supabase stack, gzip proxy in front (as Vercel compresses), Chromium at 390×844 with 4× CPU slowdown. "Ordinary" is unthrottled loopback; "constrained" is 150 ms RTT, 1.6 Mbps down, 750 kbps up. No physical phone.

- Before: integration head `6b8d5f05` (candidate + #102 + #100 + #103).
- After: this branch.

## 1. The 1.6–1.8 s module-open delay

Cause: every full page load downloads the operational snapshot (`/api/operational/query`, 5.3 MB raw, about 365 KB gzipped) and applies it. Applying it rebuilds Item Masters and links every product and purchase line to them. That code scanned all stock rows once per Item Master group and ran a regex normalisation inside `find` for every product, so it blocked the main thread for 1.1–2.0 s on a 4× slowed CPU. A tap on Purchase, Production or Sales during that block waited for it.

Fix: `lib/item-master.ts` now builds keyed maps once (stock rows by product, products/purchases/parties by id, masters by key). The output is unchanged. `scripts/perf/item-master-index-parity-tests.ts` compares it with a frozen copy of the old code across 200 randomised cases (duplicate ids, missing purchases, shared codes, multi-product groups, sold stock, v2 identities, stored masters, fractional quantities) and requires exact equality.

| Measure | Before | After | Samples |
|---|---|---|---|
| Item Master build+link, 2,000 products / 20,400 rows (Node, no throttle) | 1,011 ms | 20 ms | 1 |
| Main-thread long tasks while /more loads (4× CPU) | 1,326–1,473 ms total, one 1.08–1.15 s task | 199–276 ms total, none over 200 ms | 3 each |
| First tap on Sales 300 ms after /more loads | 1.52–1.61 s | 0.96–1.02 s | 3 each |
| Production / Purchase in the same run | 0.92–0.96 s / 0.90–0.95 s | 0.92–0.95 s / 0.91–0.92 s | 3 each |

## 2. The three merchant journeys (same benchmark as #103)

Five runs per cell, cold and repeat. Full tables with step medians: [compare-ordinary.md](compare-ordinary.md), [compare-constrained.md](compare-constrained.md). Raw results are in the JSON files.

| Journey | Visit | Ordinary before → after | Constrained before → after |
|---|---|---|---|
| Purchase (device store) | cold | 2.48 → 2.27 s (−9%) | 4.85 → 3.91 s (−19%) |
| Purchase (device store) | repeat | 2.62 → 2.05 s (−22%) | 3.63 → 2.85 s (−21%) |
| Purchase (server source) | cold | 3.35 → 2.40 s (−28%) | 6.11 → 4.15 s (−32%) |
| Purchase (server source) | repeat | 3.98 → 2.35 s (−41%) | 4.97 → 3.56 s (−28%) |
| Production scan | cold | 2.33 → 2.34 s (0%) | 3.66 → 2.81 s (−23%) |
| Production scan | repeat | 3.10 → 2.26 s (−27%) | 3.06 → 2.27 s (−26%) |
| Sales colourway add | cold | 2.85 → 2.05 s (−28%) | 3.23 → 2.41 s (−25%) |
| Sales colourway add | repeat | 2.71 → 1.89 s (−30%) | 2.90 → 1.89 s (−35%) |

The "open module" step in each journey (ordinary) went from 1.72–1.82 s to 0.90–1.01 s for Sales and from 1.74 s to 0.90 s for Production on repeat visits.

The server Purchase source rebuilds the same catalogue on every request, so the same change helps it on the server: the form step fell from 1.10–1.55 s to 0.52–0.63 s and item search from 1.14–1.21 s to 0.32–0.37 s. The server path is now within about 0.1–0.3 s of the device store path on the ordinary network, down from about 1 s.

## 3. Sales catalogue photos

The server catalogue asked `media_assets` for `product_id`, a column that table does not have. Every chunk failed silently. Cards could still show a photo once a second request (`/api/capture/profiles`) answered, but sale lines (cart, bill) never carried one.

The catalogue now resolves the main photo for the returned page only (at most 40 cards, never the whole catalogue). It uses the same sources and checks as `/api/capture/profiles`:
- one reviewed design or variant profile for this branch, otherwise legacy `product_media` / `media_links`;
- only products whose current branch is the selected branch;
- only roles with `view_product_passport`, and not when the branch grant has `view: false`.

The image URLs are the existing passport photo routes, which reauthorise every request. A failure leaves cards without photos instead of failing the catalogue.

Check (`scripts/perf/probe-catalogue-photo.js`, a seeded `product_media` row):

| | Before | After |
|---|---|---|
| Lookup response `line.photo` | none | passport photo route |
| Search page with that product | 0 of 1 items with photo | 1 of 1 |
| Photo route | n/a | authorised redirect |
| Card renders the photo | yes, after the second request | yes, from the first response |

## 4. Worker balance and production history

`scripts/perf/probe-worker-pages.js`, full page load, ordinary network, 4× CPU, until the worker's name or balance is visible.

| Page | Before | After | Requests | Samples |
|---|---|---|---|---|
| Production history for one worker | 2.17–2.38 s | 1.01–1.55 s | 10 | 3 each |
| Worker charges and balance | 2.13–2.44 s | 1.11–1.33 s | 9 | 3 each |

## Remaining bottlenecks (measured, not changed here)

1. **Every full page load downloads the whole snapshot** (about 365 KB gzipped, about 200 ms on the server, about 1.9 s of transfer at 1.6 Mbps), including Production and worker pages that do not use it. Navigation re-downloads it at most once a minute. Next step: bounded per-screen reads, or a conditional request so an unchanged snapshot is not sent again.
2. **Worker charges asks `/api/production/home` twice** and also loads `/api/workspace/contacts` and the snapshot. Deduplicating the home read saves one request per visit.
3. **Module opening is now about 0.9 s at 4× CPU.** About 270 ms passes from the tap until the route request, about 300 ms of rendering follows, then the module's own reads. The next gains need a smaller first render, not a data fix.
4. **The server Sales catalogue still describes every product before it paginates** (median 390 ms on 2,000 products), so filters stay exact.
5. **Auth and workspace requests** are one each per full page load (`/api/auth/me` about 17 ms, `/api/workspace/bootstrap` about 63 ms median). No repeated calls were seen during client navigation.

## Cache scoping and freshness

No cache scope changed. The snapshot cache is keyed by user and business (`snapshot:v2:<user>:<business>`), in-flight requests are deduplicated per scope, and commits still refresh explicitly. The Item Master change is a pure function of the same inputs, so stock, prices and balances after a mutation are exactly what the old code produced (parity test). Catalogue photos are resolved per request with no caching.

## Reproducing

```
node --import tsx scripts/perf/item-master-index-parity-tests.ts
node scripts/integration/real-auth-server.mjs 3291 <status.json> build
scripts/perf/run-mobile-timings.sh <status.json> <out> after 3291
PERF_BASE=http://127.0.0.1:3391 PERF_THROTTLE=0 STEPS="$(cat scripts/perf/probe-module-open.js)" \
  NODE_PATH=$PWD/node_modules node scripts/perf/probe-harness.cjs <status.json> <out>
```

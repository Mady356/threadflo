# Merchant journey timings on the Palitu candidate (11 December 2026)

Base: `codex/merchant-pilot-closure` at `568c5b5c`. Browser results on a loopback stack only. No physical phone, camera or printer was used.

## Result

The largest repeatable delay in the three journeys was the Sales catalogue search. Typing a cap design into Sales took about 1.8 to 1.9 s before the colourway appeared, on both networks. Each catalogue request made about 180 sequential PostgREST reads: 200-row pages of every product, then every stock row, media row and tax profile. Most of those reads were for stock.

The fix in `lib/server/sales-catalogue.ts` keeps the same data and filters. It reads 1,000-row pages, learns the total from the first page, fetches the remaining pages and product chunks four at a time, and groups stock by product instead of rescanning the stock list for every product. Pagination still happens after filtering, as before.

| Measure (5 samples each) | Before | After |
|---|---|---|
| Colourway search step, ordinary network (cold / repeat) | 1.89 s / 1.89 s | 0.90 s / 0.85 s |
| Colourway search step, constrained network (cold / repeat) | 1.76 s / 1.86 s | 0.90 s / 0.86 s |
| Sales journey, ordinary (cold / repeat) | 3.81 s / 3.79 s | 2.06 s / 2.71 s |
| Sales journey, constrained (cold / repeat) | 4.06 s / 3.68 s | 3.12 s / 2.61 s |
| `/api/sales/catalogue` server time, all calls in the run | median 1,419 ms (n=49) | median 327 ms (n=50) |

On the constrained run, the untouched Purchase and Production journeys stayed within 4% of their earlier times. On the ordinary run, Production cold and the Purchase server path cold also moved by 22 to 30%, almost entirely in the first module-open step. That step uses no code this change touches, so treat ordinary-network cold module-open differences as run-to-run variance.

## Method

- Fixture (`scripts/perf/shopkeeper-fixture.cjs`): one fictional cap business with 400 designs × 5 colourways = 2,000 quantity-tracked variants. It has 10 labelled pieces per variant (15% sold), plus 400 lots, for 20,400 stock rows. It also has 8 suppliers with 250 variants each, 30 job workers, 3,000 production jobs and 8,040 job events.
- Production build (`next build` / `next start`) bound to a disposable local Supabase stack with real Auth and PostgREST (`scripts/integration/real-auth-server.mjs`).
- Responses pass through `scripts/perf/compressing-proxy.mjs`, which gzips them as Vercel's edge does. Local `next start` sends App Router API responses uncompressed. Without the proxy, the 5.3 MB Purchase snapshot took 27 s on the constrained profile, a result that hosted users would not see.
- Device: 390 × 844 touch viewport with 4× CPU slowdown. The ordinary network is unthrottled. The constrained network uses Lighthouse's "slow 4G": 150 ms RTT, 1.6 Mbps down and 750 kbps up.
- Cold: fresh browser storage and HTTP cache, already signed in. Repeat: the same tab, after returning to More. Each journey starts with a tap on the module tab once More has finished loading. It ends when the next action is possible. 5 cold and 5 repeat samples per journey, per network, per build.
- Scanner: timing for the scan step starts at the Find tap after the decoded label text is entered, as a Bluetooth scanner or the camera decoder would supply it. Camera permission, capture and barcode decoding are simulated and not measured.

Journeys:

- **Purchase**: Purchase tab → New purchase → Enter manually (the browser has no camera) → choose the supplier → add an invoice item → search its code → the selected line is on the purchase. Both Purchase Entry loading paths were run on the same supplier, catalogue and device by setting `threadflo:purchase-source` to `store` or `server`.
- **Production**: Production tab → Scan job slip → enter a recognised piece label → Find → the matching product is open with its production jobs listed.
- **Sales**: Sales tab → search `cap NNN` → tap Add on the Olive colourway → the card shows 1 selected and the cart bar shows the expected piece count.

## Purchase Entry: store path compared with server path

| Path | Ordinary cold / repeat | Constrained cold / repeat |
|---|---|---|
| Store snapshot (build default) | 2.38 s / 3.00 s | 4.95 s / 3.69 s |
| Bounded server source | 3.82 s / 3.97 s | 6.03 s / 4.80 s |

The server path was slower in every cell. Each `/api/purchase-invoices/source` request still loads the whole operational snapshot on the server and then slices it, and the form makes two such requests. The store path downloads that snapshot once (5.3 MB of JSON, gzipped in transit).

`scripts/perf/purchase-source-parity.cjs` confirmed the following:

- Both paths offer the same 8 suppliers and the same 250 saved items.
- A code search returns the same single item.
- Both paths add the identical line (`Bucket cap 023 · Red 1 pcs · ₹0/pc`).
- Both restore it after Save draft and reopening the draft in a new tab.

## Checks run

- `npx tsc --noEmit` and `npx eslint lib/server/sales-catalogue.ts`: pass.
- `npm run test:sales:catalogue` against a loopback `threadflo_sales_20261001` database: pass. That database's migration chain stopped at `20261127200000_bridge_tally_research_reads.sql`, which needs a role grant the Supabase `postgres` user lacks. All tables the suite uses were present.
- `scripts/perf/sales-catalogue-parity.cjs`: 11 catalogue responses from the candidate build and the fixed build were compared over real PostgREST and were identical. They covered the default page, cursors 40 and 1960, two searches, the price sort, availability, colour and price filters, a code lookup and an ids lookup.
- `scripts/perf/purchase-source-parity.cjs`: pass, as described above.

`readAll` steps by the page length the server actually returns, so a hosted `max_rows` below 1,000 does not truncate results. This stack uses 1,000, so a lower cap was not exercised.

## Other observations, not changed here

1. Opening any module from More takes 1.6 to 1.8 s on repeat visits on both networks. This is the largest remaining shared cost and is the next candidate. Each module re-requests the workspace bootstrap, item naming and the operational query.
2. The Sales catalogue asks `media_assets` for `product_id`, a column that table does not have on this chain. The error is swallowed, so catalogue cards never get a media photo. PostgreSQL logged `column media_assets.product_id does not exist` for every product chunk.
3. Production scan to a usable product takes 0.9 to 1.4 s. It resolves the label twice, once in the scanner dialog and again on the item page.
4. In an earlier fixture variant, a supplier's article code differed from the business code. Picking that saved item in Purchase then failed with "Could not verify invoice designs" (`selected_design_changed`). This was seen in one setup only and has not been confirmed with a real supplier catalogue.

## Reproduce

```bash
npx supabase@3.5.0 start --workdir <dir>   # a copy of supabase/ with project_id changed
npx supabase@3.5.0 status -o json --workdir <dir> > status.json
node scripts/integration/real-auth-server.mjs 3291 status.json build
scripts/perf/run-mobile-timings.sh status.json out after 3291           # ordinary + constrained
node scripts/perf/compare-timings.cjs before-ordinary.json out/after-ordinary.json
node scripts/perf/purchase-source-parity.cjs status.json out            # needs the app on :3291 and the gzip proxy on :3391
node scripts/perf/sales-catalogue-parity.cjs status.json http://127.0.0.1:3292 http://127.0.0.1:3291
```

Each run adds one fictional business to the stack. Reset the stack between the before and after runs, so that both see the same data volume.

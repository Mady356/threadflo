# Scale V1: removing application scaling limits

Measured 12–13 December 2026 on a local Supabase stack (real Auth, PostgREST with `max_rows = 1000`, Postgres 17) and a Next dev server, from branch `claude/project-thread-3jrsp4` (based on #114, which contains Performance V3 #117). All data is synthetic and was generated for the run and removed afterwards. No hosted database, deployment or merchant data was touched.

## Verdict

**Largest verified size: 50,000 products, 510,000 stock rows, 560,000 stock movements, 25,000 customers, 25,000 sales, 2,500 purchases and 6,000 production jobs.** At that size every checked record is discoverable and every checked total reconciles (45/45 checks after the fixes; the one failure in the first run is fixed and re-verified). Two reads are correct but still too slow for daily use at that size (Sales catalogue browse and barcode scan; see "Not yet fast enough").

At 10,000 products and 102,000 stock rows, all 47 checks pass and every merchant read except the Sales catalogue browse answers in under about 1.2 s on the dev server.

## Sizes tested

| Business | Products | Stock rows | Movements | Customers | Sales | Purchases | Jobs | Checks |
|---|---|---|---|---|---|---|---|---|
| Small | 1,000 | 10,200 | 11,200 | 500 | 500 | 50 | 2,400 | 49/49 |
| Medium | 10,000 | 102,000 | 112,000 | 5,000 | 5,000 | 500 | 3,000 | 47/47 |
| Large | 50,000 | 510,000 | 560,000 | 25,000 | 25,000 | 2,500 | 6,000 | 47/48 before the movement fix, 45/45 after (no full walks in the re-run) |

Each check names a first, middle and final record (by code, name, invoice number or barcode) and confirms the screen's own server read finds it; full walks page through whole lists and compare counts and sums to the database. Results: `probe-*.json` in this folder.

## What was wrong

| # | Finding | Effect | Fix |
|---|---|---|---|
| 1 | The device snapshot was already incomplete at 1,000 products (stock rows 10,000, movements, jobs 2,000). Screens that read only the snapshot could not see the rest. | Record links (`/r/<id>`) for older sales or purchases showed "Record not found". Global search missed older products, parties and bills. Purchase Entry could not find items outside the snapshot. | See 2–4. The snapshot is now an explicit working set (newest first) with an exact truncation report. |
| 2 | `/r/<id>` resolved records only from the device snapshot. | Any record older than the newest 2,000 sales or purchases was unreachable from invoice lists and stock movements. | `GET /api/operational/record?id=` reads one record and everything its screen shows (lines, products, stock, movements, accounting, returns) with the snapshot's visibility rules; `/r/` lays it over the store. Verified for first, middle and last sale and purchase at every size. |
| 3 | Purchase source rebuilt the whole-business snapshot for every supplier and every supplier list. | Items beyond the snapshot limits were missing; cost grew with the whole business. | Supplier list, codes in use and one supplier's slice are read on their own. All 50,000 codes and every supplier item found at 50k. |
| 4 | Global search filtered only device records. | Older products, parties and bills could not be found. | Adds results from the Item Master, contacts, customers and sales-invoice server reads (all permission-checked), labelled when only device results are available. |
| 5 | Snapshot truncation was detected as "a page came back full", and job slips, receipts and returns had limits but were never reported. Parents were read by `id`, so a truncated snapshot held an arbitrary subset. | Silent truncation; arbitrary working set. | Exact counts decide truncation for every parent and child; parents are read newest first. |
| 6 | People directory used `.limit(2000)`, but PostgREST returns at most 1,000 rows, so its "requires paging" guard could never fire. | Silent cut at 1,000 staff/person profiles. | Paged with an exact count. |
| 7 | Offset pagination on Item Master and godown stock. | **Concurrency test (1,000 products):** while one employee scrolled, others archived 27 products already scrolled past and added 9. Offset paging never showed 16 of 973 products that were there the whole time; keyset paging showed all 973, each once. | Keyset ("after this row") read models for Item Master designs, godown stock and movement history; the screens send cursors. Offset versions remain for older clients. |
| 8 | The stock movement history enriched the whole ledger and joined sources by text before taking a page. | At 560,000 movements the Stock movements screen's first page exceeded the API statement timeout (11.5 s in SQL, 503 to the user). | Keyset version reads newest first through an index and joins sources by uuid: 17 ms in SQL, about 120 ms through the API, identical rows (compared with the old function, including linked sale sources). |
| 9 | Receiving stock scanned the whole product table for every piece: the `route_colourway_stock` trigger checks for colourway children, and `products.parent_product_id` had no index. | Receiving 200 pieces at 50,000 products: 1,058 ms of trigger time. Grows with catalogue size. | Partial index on `parent_product_id`: 63 ms. Shared with the correctness thread for its receipt-timeout investigation. |
| 10 | Sales "add by code" and design lookups read every product in the business. | 4.8 s per lookup at 50,000 products. | Reads only the candidates and their design families (same predicate afterwards): 0.24 s. |
| 11 | Child-by-parent and newest-first reads had no indexes (`sale_line_items.sale_entry_id`, `purchase_line_items.purchase_entry_id`, `(business_group_id, created_at)` on the large tables). | Each chunk or page scanned the table. | `20261213010000_scale_read_indexes.sql` (additive). |

## Timings (p50, dev server, single client)

| Read | 1k | 10k | 50k before | 50k after |
|---|---|---|---|---|
| Record link (`/api/operational/record`) | 0.23 s | 0.22 s | 0.22 s | 0.23 s |
| Item Master search | 0.20 s | 0.20 s | 0.28 s | 0.19 s |
| Item Master page (walk) | 0.20 s | 0.19 s | 0.32 s | — |
| Godown stock page (walk) | 0.19 s | 0.24 s | 0.36 s | — |
| Stock movements, first page | 1.10 s | — | 8.2 s (503) | 0.12 s |
| A product's movement history | 0.20 s | 1.08 s | 3.7 s | 0.12 s |
| Customer search | 0.61 s | 0.20 s | 0.26 s | 0.14 s |
| Sales invoice search | 0.25 s | 0.20 s | 0.28 s | 0.16 s |
| Sales add by code | 0.23 s | 0.54 s | 4.8 s | 0.24 s |
| Barcode scan | 0.24 s | 0.62 s | 2.3 s | 2.1 s |
| Sales catalogue browse (first page) | 1.07 s | 5.5 s | 35.7 s | 10.4 s |
| Purchase source, one supplier | 0.33 s | 1.2 s | 11.5 s | 7.8 s |
| Device snapshot | 2.7 s | 1.7 s | 2.0 s | — |

Dev-server numbers include compilation on first hit and vary by run (the 50k browse measured 35.7 s and 10.4 s); treat them as order-of-magnitude. The Performance V4 thread owns production-build and phone benchmarks.

## Not yet fast enough

1. **Sales catalogue browse** (10–36 s at 50,000 products, 5.5 s at 10,000). It describes every product's stock and variants before taking a page, because filters, facets and totals depend on that. Results are correct. The fix is a server-side stock-and-variant summary per product (one aggregate read instead of every stock row) so filters and facets are computed in SQL. This changes Sales' read path and needs its own parity test; not done here.
   *Partly addressed on 18 Dec (search only).* A search that already holds the branch's facets now sends `facets=0` and the server describes only the matching products. Tax profiles are read for the returned 40 only, because filters, totals and facets never use them. Browse with no search still describes everything; the SQL summary above is still the fix for it. The old and new code gave identical answers in 20 cases: browse and later pages, searches, categories, colours, sizes, locations, availability, price range, both price sorts, wholesale and liked. Timings come from the isolated Sales adapter on local PostgreSQL 16 with 15,000 synthetic products and 60,000 stock rows, so they are relative only: a search went from 2.3–2.6 s to 0.29–0.58 s, and its second page from 2.5 s to 0.68 s. A search matching most of the catalogue barely changes, and browse stays at 1.0–2.9 s.
2. **Barcode scan** (2.1–2.3 s at 50,000 products, 0.6 s at 10,000). `scanner_label_candidates` builds every product's code list to offer one-character near-miss suggestions. An exact-match fast path through the barcode indexes would keep suggestions for misses only.
3. **Purchase source for a very large supplier** (6,250 items: 7.8–11.5 s, about 20 MB). Correct and complete, but it ships every item with a ready-made line. A supplier with a few hundred items (realistic) is about 1 s. Searching a large supplier's items on the server would bound it.
4. **Device snapshot** remains a working set of up to 5,000 products / 10,000 stock rows / 2,000 jobs and is about 30 MB uncompressed at the largest size. Screens that must see everything no longer depend on it; reducing what the device downloads is Performance V4's area.
5. Customers, sales invoices and production records still page by offset. Their lists are ordered by name or newest first, where concurrent inserts can show a row twice (screens de-duplicate by id) but archives are rare; keyset versions would follow the same pattern.
6. Movement history text search scans until 41 matches: 3–4.5 s in SQL at 560,000 movements for a rare term (under the timeout).

## Preserved behaviour

- Draft recovery, offline drafts and the device store are unchanged; the record overlay only adds rows that are missing.
- Barcode scanning, colourway ownership and transaction posting are unchanged. The only write-path change is an index.
- Visibility: scoped reads apply the snapshot's rules (own drafts only, production ledger grants, sales-visit media) and re-check the business on every parent.
- `scripts/purchase-source-tests.ts` and `scripts/perf/item-master-index-parity-tests.ts` pass; `tsc --noEmit` is clean; eslint shows only pre-existing warnings.

## Migrations

Both are additive and sort after `20261212100000` (the newest on #114):

- `20261213010000_scale_read_indexes.sql` — indexes only. On a large hosted database, build them with `CREATE INDEX CONCURRENTLY` outside a transaction.
- `20261213020000_keyset_read_models.sql` — three new service-role functions; existing functions untouched.

## Reproducing

```
supabase start                                  # local stack from supabase/config.toml
node scripts/integration/real-auth-server.mjs 3291 <status.json> dev
node scripts/scale/seed.cjs <status.json> small|medium|large <fixture.json>
NODE_PATH=$PWD/node_modules node scripts/scale/probe.cjs <status.json> <fixture.json> <out.json>
NODE_PATH=$PWD/node_modules node scripts/scale/concurrency.cjs <status.json> <fixture.json> <out.json>
node scripts/scale/seed.cjs <status.json> cleanup <fixture.json>
```

`SCALE_WALK=0` skips full-list walks (about 4,000 requests at 50,000 products). Seeding the large business takes about 10 minutes.

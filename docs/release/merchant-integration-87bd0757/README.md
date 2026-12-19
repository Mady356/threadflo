# Merchant pilot integration: acceptance on `87bd0757`

All evidence in this folder was produced on integration commit **`87bd0757`** (branch `claude/project-thread-c6wugq`).
Commits after it on this branch add only this folder. Everything ran on disposable loopback databases and a local
Supabase stack. No hosted database, deployment or connected app was touched. Provider spend was $0.

| Source | Head merged |
| --- | --- |
| Candidate `codex/merchant-pilot-closure` | `568c5b5c` (base) |
| PR #102 colourway inventory, pricing, imports, purchase fixes | `84c95c7e` |
| PR #100 transaction recovery and barcode correction | `d827542c` |
| PR #103 Sales catalogue performance | `5650d2f6` |
| This branch | `sales-catalogue.ts` merge, the IST accounting-date fix, the upgrade rehearsal |

## Results

| Check | Result | Evidence |
| --- | --- | --- |
| TypeScript (`tsc --noEmit`) and ESLint | Pass (0 errors, 182 existing warnings) | `checks/static.txt` |
| Production build (`next build`) | Pass (built 3 times: interruption, merchant release, benchmark) | — |
| Fresh install: all 217 migrations on a fresh Supabase stack, twice | Pass | interruption and merchant-release runs |
| Existing-database upgrade: candidate chain + legacy colourway stock + 4 added migrations | Pass | `checks/upgrade.txt` |
| Migration ordering: 213 candidate files byte-identical, 4 added files sort after them | Pass | `checks/upgrade.txt` |
| Fresh-versus-upgrade schema parity (5,023 functions, columns, triggers, indexes, policies) | Identical | `checks/upgrade.txt` |
| Release manifest (`pilot-rc-5f509e81/pending-migrations.json`) | All 22 pinned checksums match. **The 4 added migrations aren't in it yet** (blocker 1) | below |
| Unit regression suites (Sales v2, inventory, Purchase source, retail, Production planning/contracts/completion, refunds, workflow corrections, final redesign) | 10 of 10 pass | `checks/suites.txt` |
| Database regression suites (`run-db-suites.sh`: More, retail concurrency, Production, workers, Sales catalogue, intelligence, Zoho, five Purchase concurrency suites) | 14 of 14 pass on PostgreSQL 17 | `checks/suites.txt` |
| Merchant day (Palitu-style cap seller, mobile UI, real Auth) | 31 of 31 steps | `merchant-day/` |
| Transaction interruption and recovery (Purchase, Sale, Production, scan) | 21 of 21 cases | `interruption/` |
| Merchant release acceptance (CSV import, staff, first purchase/sale/return/production, recovery) | 24 of 24, plus the scanner case | `merchant-release/run.txt` |
| Barcode: reviewed purchased label added to a Sales cart; beanie barcode scanned, sold, returned with the same barcode | Pass | `scanner/`, `merchant-day/` |
| PR #104 (read-only): merges cleanly, `tsc` passes, `test:cap-design-pilot` passes on the merged tree | Pass | below |

### Upgrade rehearsal

`scripts/release/merchant-integration-upgrade.mts` replays the candidate chain on an empty PostgreSQL 17 database.
It seeds a pre-fix merchant: a Trail Cap design with Olive and Rust colourways, all stock on the design (8 Olive,
1 barcoded " olive " piece, 6 Rust, 2 with no colour, 3 "Teal"). It then applies only the added migrations. Results:

* Olive 9 and Rust 6 move to their colourways. Each colourway gets an inflow, and the design records the matching
  15 outflow from 20261212090000. Movements reconcile with units.
* The 5 blank or unmatched units stay on the design, marked `colourwayReview`. The total stays at 20 and the
  `UF-` barcode is unchanged.
* A second backfill call moves 0.

## Performance against the candidate

Method: the #103 harness (`scripts/perf/run-mobile-timings.sh` method). It uses a 2,000-variant cap catalogue,
production builds behind a gzip proxy, a 390 × 844 touch viewport with 4× CPU slowdown, and 5 cold and 5 repeat
samples per cell. Both builds ran on the same machine and the same stack, candidate first. The combined build ran
second, against a database holding one extra seeded business, which slightly disadvantages it.

| Journey (median) | Ordinary: candidate → combined | Constrained (slow 4G): candidate → combined |
| --- | --- | --- |
| Sales: search a cap, add Olive (cold) | 2.91 s → 2.09 s (−28%) | 4.39 s → 3.34 s (−24%) |
| Sales: same (repeat) | 3.76 s → 2.88 s (−24%) | 3.87 s → 2.80 s (−28%) |
| Sales colourway search step alone | 1.86 s → 0.91 s | 1.87 s → 0.88 s |
| Purchase, store snapshot (cold / repeat) | 2.81 / 2.14 s → 2.31 / 2.81 s | 4.90 / 3.85 s → 4.99 / 3.97 s |
| Purchase, server source (cold / repeat) | 3.54 / 4.45 s → 3.55 / 4.34 s | 6.10 / 5.03 s → 6.10 / 5.02 s |
| Production scan (cold / repeat) | 2.31 / 3.21 s → 2.35 / 3.23 s | 3.90 / 3.26 s → 3.74 / 3.19 s |

The colourway logic did not cost #103's gain. The search step is still about 2× faster. The ordinary-network
Purchase store-path swing (−18% cold, +31% repeat) appears only in the first module-open step, which this branch
doesn't change. It doesn't repeat on the constrained network (+2 to 3%), so treat it as run-to-run variance. Full
tables are in `performance/compare-*.md`.

## The sales-catalogue merge

`lib/server/sales-catalogue.ts` was the only textual conflict. The resolution keeps #102's colourway ownership:
`unitsOf`/`count`, design totals summed from colourways, the family lookup and colourway variants. It applies #103's
parallel paging (`readAll`, `mapLimit`) and its single-pass `unitsByProduct` grouping, which `unitsOf` now reads
from. `familiesOf(all)` is memoised per catalogue array, so describing the catalogue in parallel chunks doesn't
rebuild the index for each chunk. The merchant-day colourway and price steps pass, and so does `test:sales:catalogue`.

## Found during acceptance and fixed here

**Returns were refused between 00:00 and 05:30 IST.** Invoices are dated in India time, but the return check compared
the accounting date with UTC in two places: the API (`sales-workspace.ts`) and the database (`current_date` in
`sales_visit_before_v2_finance` and `bridge_commit_purchase_return`). The merchant-day return failed at 02:50 IST with
`invalid_accounting_date`. Payments already used the India calendar (20261128195100). Commit `c1e09d1d` moves the API
check to `collectionToday()`. It also adds `20261211113000_merchant_accounting_calendar.sql`, which patches both
functions the same way 20261128195100 did, keeps their ACLs, and refuses to apply twice. #100's thread found the same
issue independently.

## PR #104 (vision, read-only)

It merges with no conflicts and adds no migrations. `tsc` and `test:cap-design-pilot` pass on the merged tree.
Integration requirements for its owner:

1. A cap match resolves to a `products.id` from the reference gallery. Since #102, stock and price belong to
   **colourways** (`parent_product_id` set), and the design card is a sum. Gallery references should point at the
   **design**, and receipt partitions should carry the colour so `commit_purchase_inward` routes them to the
   colourway. Otherwise two colourways of one design can appear as two separate "designs" in the shortlist, since
   `designs` is keyed by `product_id`.
2. `PurchaseReview.tsx` is also edited by #100 (a new optional notice prop). The hunks don't overlap today. Rebase
   #104 onto this branch before merging.

## Release blockers and open items

1. **Release manifest.** The 4 added migrations (scanner current piece label, colourway stock ownership, merchant
   accounting calendar, variant inventory reconciliation) aren't in `pilot-rc-5f509e81/pending-migrations.json`.
   Adding them to the production envelope, and regenerating the manifest against a fresh read-only production
   catalog with `scripts/release/build-manifest.ts`, is a founder decision. SHA-256 checksums:
   * `20261211090000_scanner_current_piece_label.sql` `7a7ac514…938c`
   * `20261211100000_colourway_stock_ownership.sql` `4ed4416e…cd50`
   * `20261211113000_merchant_accounting_calendar.sql` `d020d133…12ff`
   * `20261212090000_variant_inventory_reconciliation.sql` `0468dd7b…95bc`
2. **Colourway backfill runs inside the migration** (`select public.reassign_colourway_stock(null)`) for every
   business. #102's thread is building a read-only migration preview. Run it against a restored production copy
   before applying.
3. **Other UTC "today" defaults remain** in `lib/server/operational/mutations.ts` (purchase invoice, received and
   accounting date fallbacks when the client sends none) and in intelligence date windows. Clients send dates today,
   so these only matter as fallbacks. They are not changed here.
4. **Not exercised:** the hosted database, a physical phone camera, printing, real merchant data and a hosted
   `max_rows` below 1,000.
5. Branches are still moving. #100, #102 and #103 may push again. Later heads need a follow-up merge and a rerun of
   this folder's checks.

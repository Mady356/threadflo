# Staging reconciliation: #106 + #110 (with #111)

Branch `claude/project-thread-p2nt95`, based on #106 head `0741aefc` (`codex/founder-staging-1211`), with #110 head
`13c00f6a` (`claude/project-thread-c6wugq`, which already contains merged #111 `a2619b02`, #100 `d827542c`, #102
`84c95c7e` and #103 `5650d2f6`) merged in. #106 and #110 branches were read only. Everything ran on disposable loopback
PostgreSQL and local Supabase stacks. No hosted database, deployment or connected app was touched. Spend was $0.

## What this branch adds to #106

| From | Change |
| --- | --- |
| #102 via #110 | Colourway stock: later receipts, supplier returns and re-entry routed to colourways; design-side reassignment outflows backfilled once (`20261212090000_variant_inventory_reconciliation.sql`); read-only reassignment preview and rollback script; Shopify variant mapping normaliser |
| #100 via #110 | Saved-operation check before asking staff to retry; returns shown on the invoice list; second screen told a job was already received |
| #103/#111 via #110 | Item Master index (877 ms to 17 ms on 2,000 products); Sales catalogue photos resolved for the returned page only |
| #110 | India business day for every dated Sales action in the API (`collectionToday()`); upgrade rehearsal |
| This branch | `20261212100000_merchant_accounting_calendar_all_actions.sql` in place of #110's `20261211113000`; upgrade rehearsal from both hosted baselines; midnight tests; calendar rollback |

Merge conflict: `lib/server/sales-workspace.ts` only. Resolved to #110's rule (India day for every dated Sales action),
a superset of #106's payment-and-return rule.

## The calendar migration conflict

* #106 `20261211120000_sales_return_accounting_calendar` is applied on hosted staging (223 versions). It expects the
  payment-only form and moves returns to India time.
* #110 `20261211113000_merchant_accounting_calendar` expects the same payment-only form and moves every dated Sales action
  plus Purchase returns. It sorts **before** #106's file, so on staging it would be an out-of-order pending migration, and
  whichever of the two runs second raises an exception.
* Neither applied file is edited. #110's file is left out of this chain, and `20261212100000` applies its intent after
  #106's. It accepts the payment-only, payment-and-return or already-India form and refuses anything else.
* Result: fresh install, 213 upgrade, 223 upgrade and a database built from #110's own chain all end with identical
  function definitions and ACLs (`checks/upgrade.txt`).
* `scripts/release/accounting-calendar-rollback.sql` restores the exact 223 definitions (verified by digest), and the
  migration re-applies cleanly afterwards.
* #105's last commit `827181fc` adds a third variant, `20261211213901_sales_return_accounting_calendar.sql`. #106 replaced
  it with `20261211120000`. It is not included here and fails after #106's file, so #105 should not be merged on top.

Hosted staging needs only two pending migrations, both sorting after its newest applied version:
`20261212090000_variant_inventory_reconciliation.sql` and `20261212100000_merchant_accounting_calendar_all_actions.sql`.

## Results

| Check | Result | Evidence |
| --- | --- | --- |
| TypeScript (`tsc --noEmit`) | Pass | `checks/static.txt` |
| Production build (`next build`) | Pass, 3 builds | — |
| Migration ordering: 213 and 223 baselines byte-identical, 2 added files sort after 20261211120000 | Pass | `checks/upgrade.txt` |
| Fresh install, 225 migrations | Pass (loopback PG 16 and Supabase PG 17, 3 stacks) | `checks/upgrade.txt` |
| 213 → #106's 10 → branch, with a pre-fix colourway merchant | Pass. Units byte-identical across the added migrations, historical movements kept, 15-unit design outflow added once, on-hand equals movements, repeat moves 0 | `checks/upgrade.txt` |
| 223 → branch | Pass | `checks/upgrade.txt` |
| Schema parity fresh / 213 upgrade / 223 upgrade (5,281 objects) | Identical | `checks/upgrade.txt` |
| #110's own colourway upgrade rehearsal from 213 | Pass | `checks/upgrade-110-rehearsal-from-213.txt` |
| Colourway migration safety: preview, apply, re-apply, roll back, re-apply | 6 of 6 | `variants/colourway-migration-safety.json` |
| Colourway rollback leaves the calendar fix in place | Pass | — |
| India calendar around midnight (libfaketime DB clock at 23:59:59, 00:00:00, 00:00:01, 02:50, 05:29:59, 05:30 IST): Sales confirm, payment, return, Purchase return, API `collectionToday()` | 78 of 78 | `checks/midnight.txt` |
| Same cases on #106 (223) | Sales confirm and Purchase return still use UTC between 00:00 and 05:30 IST | `checks/midnight-on-223-staging.txt` |
| Unit and vision suites | 22 of 22 pass. `test:sales:catalogue` needs a database, fails without one, and passes in the database set. The two SQL vision suites failed as root (`initdb` refuses root) and passed as a non-root user | `checks/unit-suites.txt` |
| Database regression suites (`run-db-suites.sh`) | 14 of 14 on PostgreSQL 16 | `checks/db-suites.txt` |
| Transaction interruption and recovery (Purchase, Sale, Production, scan) | 21 of 21 | `interruption/` |
| Merchant release acceptance plus scanner barcode case | 25 of 25 | `merchant-release/` |
| Palitu merchant day (cap seller, mobile UI, real Auth, colourway prices, original-price return, scanned beanie sold and returned) | 31 of 31 | `merchant-day/` |
| Variant inventory reconciliation (15 steps including concurrent last-piece sale and rename/archive) | 15 of 15 | `variants/reconciliation.json` |
| Shopify variant mapping, Item Master index parity | 17 and 200 cases pass | — |
| Sales catalogue photo (#111) | The design card returns a legacy photo route, the search page returns it, and the Sales screen renders it | `merchant-day/sales-catalogue-photo.png` |

## Remaining blockers and open items

1. **Hosted staging migration.** Applying the two pending migrations to the staging database is #106's gate. It needs a
   verified recovery point, because the free plan has no scheduled backups. `20261212090000` writes rows: the missing
   design-side reassignment outflows. Run `scripts/inventory/colourway-reassignment-preview.ts` against a restored copy first.
2. **Which line is the release line.** If #110 merges into `codex/merchant-pilot-closure` as it is, that chain carries
   `20261211113000` and cannot later move onto staging's chain. Prefer this branch, or #106 plus this branch, as the
   single line. This is a founder decision.
3. **#105 `827181fc`** must not land on top of staging (third calendar variant).
4. **Release manifest.** `pilot-rc-5f509e81/pending-migrations.json` does not list these migrations.
5. **#106's hosted finding** (recovered staging ACL is missing service_role INSERT on `external_parties.supplier_code`)
   is not addressed here. It is an ACL difference on the hosted database, not in the migration chain.
6. **Remaining UTC fallbacks** in `lib/server/operational/mutations.ts` (purchase invoice, received and accounting date
   when the client sends none) are unchanged.
7. **Not exercised:** the hosted database, a physical phone and camera, printing, real merchant data, the DINOv2 vision
   worker (no `.venv-vision`), photo visibility for roles without passport access, and the merchant day run inside the
   00:00 to 05:30 IST window through the UI. The window is covered at the database and API layers.
8. #110 had not moved from `13c00f6a` when this ran. If it advances, merge the new head and rerun these checks.

## Follow-up: #106 head `dab365e5`

#106 advanced to `dab365e5` (Bridge status reads and accounting navigation; a staging-only grant script under
`deploy/staging/`, no migrations). It merged cleanly. On the merged head: `tsc` passes, `npm run test:fast` passes 16 of
16 suites, and the upgrade rehearsal passes unchanged. The connected runs above were not repeated, because the merge does
not touch Sales, Purchase, Production, inventory or migrations. Hosted staging still needs the grant script applied
separately; that belongs to #106.

## Follow-up: #110 head `06733342` (Performance V3), release line confirmed

The founder confirmed this branch as the single release line in place of #110, with #105's `827181fc` kept off staging.

#110 advanced to `06733342`: the operational snapshot reads past PostgREST's 1,000-row cap and leaves out Production job
state, stock rows are read by product, and the Purchase source skips unused parents. It has no migrations. It merged cleanly
as `b8086242`. The connected runs below happened at 00:30 to 00:46 IST (19:00 to 19:16 UTC), inside the window where UTC
is still the previous day. Evidence is in `after-110-06733342/`.

| Check on `b8086242` plus the two test changes below | Result |
| --- | --- |
| `tsc --noEmit`, upgrade rehearsal (fresh, 213, 223, parity) | Pass |
| Database regression suites | 14 of 14 |
| Interruption and recovery | 21 of 21. A same-day return at 00:30 IST was accepted with status 200, and stock matched the hand count (25) |
| Merchant release acceptance plus scanner | 26 of 26 |
| Palitu merchant day, Indian phone timezone | 31 of 31 at 00:45 IST |

Two test scripts assumed the old behaviour and were corrected:

* `interruption-safety.cjs` expected a same-day return before 05:30 IST to be **refused**, and counted that cap as sold.
  With the India calendar the return succeeds, so the first run failed only its hand count (25 on hand, 24 expected).
  The script now requires the return to be accepted.
* `palitu-merchant-day.cjs` ran Chromium in UTC. At 00:44 IST the Sales draft dated the invoice 2026-12-12 from the
  device clock (`lib/threadflo/data.ts`), so the tax approval effective 2026-12-13 did not apply yet, and checkout stopped
  at "HSN or SAC not verified" (`merchant-day-utc-browser.txt`). The script now uses an Indian phone timezone by default
  (`THREADFLO_BROWSER_TZ` overrides it). It passes 31 of 31.

**New finding, not fixed here:** the Sales invoice date comes from the device's timezone, not India's business day. A
phone or laptop set to another timezone dates invoices differently from the server's accounting calendar. Changing it is
a workflow decision about which date an invoice records.

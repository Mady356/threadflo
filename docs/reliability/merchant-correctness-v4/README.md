# Merchant correctness and failure recovery (V4)

Branch `claude/project-thread-32sjmj`, based on the merchant release line #114 (`claude/project-thread-p2nt95`, head
`88f6d200`). Everything ran on a disposable local Supabase stack (PostgREST 14.3, GoTrue, PostgreSQL 17) and loopback
PostgreSQL 16 clusters, with fictional data only. No hosted database, deployment, connected app or money was touched.

## Summary

| Area | Result |
| --- | --- |
| Business timezone | Every transaction now defaults to the branch's configured business timezone, Asia/Kolkata when none is set, on any device. 397 device checks (India, UTC, London, California) and 143 database checks across Indian midnight, month-end, year-end and the 1 April financial-year boundary pass. On #114 the same database suite finds 22 cases on the UTC day. |
| 60-second receipt timeout | **Root cause found and fixed.** 35 database commands raise business conflicts with SQLSTATE 40001. PostgREST retries 40001 forever inside the request, so the second screen waited 60 s for a gateway timeout and the database connection kept looping after the phone gave up. Now answered with HTTP 409 in 0.1 to 0.6 s. |
| Reliability scenarios | 33 of 33 acceptance cases pass (21 existing, 12 new), plus a transfer race. The Palitu merchant day passes 31 of 31 on phones set to California, UTC, London and India. Database regression suites pass 14 of 14. |
| Confusing recovery messages | 4 fixed: expired sign-in, a recorded Production receipt left on "Saving…", a staff cart after a price change, and a refused transfer that said a migration was missing. |

## 1. Business timezone

**Decision applied (12 Dec 2026):** Purchase, Sales, Production, returns, payments, reports and accounting default to the
business timezone. Explicit, authorised historical dates and stored transactions are unchanged.

* `lib/threadflo/business-calendar.ts` is the one calendar: `businessToday`, `businessDateAt`, `businessDateOf`
  (stored dates are kept, timestamps are converted), calendar arithmetic and the Indian financial year.
* The configured zone is `company_entities.reporting_timezone`, which already existed for reports. Unset or invalid means
  Asia/Kolkata.
* App defaults replaced: the Sales and Purchase voucher (`newVoucher`, which used the device's local day),
  `accountingToday()` (returns, corrections, worker payments, fulfilment, custody, advances; device local day), the Purchase
  and Production workspaces, issue slips, print pages, local-store transaction dates and due dates (UTC day).
* Reports, Explore, worker pages and intelligence actions fell back to **UTC** when no zone was configured; they now fall back
  to India time.
* Displays that sliced a timestamp's UTC date (custody events, invoice and receipt dates, history rows) now show the
  business day. One existing test had encoded the UTC rule and was updated to the new decision.
* Database: migration `20261213090000_business_timezone_calendar.sql` adds `business_timezone(entity)` and
  `business_today(entity)` and replaces `current_date` (UTC on Supabase) in 14 transaction functions and 3 column
  defaults. Rollback `scripts/release/business-timezone-rollback.sql` restores the previous definitions byte for byte
  (digest verified), and the migration re-applies cleanly.

What was wrong on #114 between 00:00 and 05:30 IST (database suite run with `--observe` on #114's chain,
`calendar/database-before-on-114.txt`):

* A purchase or sale posted without a date, and its accounting entry, was dated the previous day. At 00:00 to 05:30 IST on
  **1 April it landed in the previous financial year**, and on the 1st of a month in the previous month.
* A supplier payment dated today (India) was refused as a future date.
* Production "Overdue" missed jobs due yesterday.

Device checks (`calendar/device-timezones.json`, 12 instants per device): the replaced UTC formula was wrong at 7 of 12
instants on every device, **including Indian phones**. The device-local formula was wrong at 7 (UTC), 6 (London) and 9
(California) of 12. After the change, all defaults on all four devices equal the Indian business day.

In the UI, the Palitu merchant day ran with the phone set to California at 16:30 on 12 Dec local time (06:00 IST on 13 Dec).
Every invoice was dated 13 Dec. Before #114's test fix, the same day in UTC failed at checkout with "HSN or SAC not
verified" because the invoice took the device's date.

## 2. The 60-second receipt timeout

**Cause.** Deterministic business conflicts ("job or stock changed", "issued record locked", "operation payload changed")
are raised with `errcode='40001'` in 35 functions and triggers. PostgREST treats 40001 as a transient serialization failure
and retries the transaction inside the same HTTP request without limit. The conflict is deterministic, so every retry fails
again. The request never answers, Kong returns 504 "The upstream server is timing out" after 60 s, and the pooled
connection keeps retrying after the client has gone (verified with a one-line probe function: a PT409 conflict answered in
7 ms; the 40001 one did not answer within 15 s).

**Reproduced** (`conflict-before/`): issuing one piece to two karigar jobs at once, the second screen waited 60.1 s and got
"The upstream server is timing out". Moving one piece to two godowns at once, the refused move waited 60.2 s and was told
"Transfer save not confirmed. Retry the original request; migration 097 is required." Two database connections were left
looping until terminated. The same code path served the "same job received from two tabs" receipt case.

**Fix.** Migration `20261213093000_business_conflicts_answer_immediately.sql` re-raises those conflicts as `PT409`, which
PostgREST answers at once with HTTP 409. Only the errcode literal changes. `lib/server/conflict-code.ts` treats PT409 and
40001 alike everywhere the app mapped 40001, and Sales maps PT409 to a definite "not committed" 409. A fast check refuses
any later migration that raises a conflict as 40001. Rollback: `scripts/release/business-conflicts-rollback.sql`
(digest-verified).

**After:** the second job issue is refused in 0.10 s with "Job or stock changed. Your entries are retained; reload and check
quantities."; the refused transfer in 0.23 s with "Transfer or stock changed. Reload before confirming."; and three rounds
of two screens pressing Record receipt on the same job at the same moment showed "Receipt recorded." on one screen and
"Already received on another screen. Nothing was added by this attempt." on the other within 0.6 s, with one receipt each.

Related, at larger scale: the scaling workstream (branch `claude/project-thread-3jrsp4`) found that the `route_colourway_stock` trigger scans `products` by `parent_product_id` for every received piece without an index (200 pieces: 1,058 ms on 50,000 products, 63 ms with `products_parent_product_idx`). That slows large receipts but is not the 60-second hang, which reproduces on a catalogue of two products. Its migration `20261213010000` sorts before both migrations here and touches no function.

A second, separate defect was fixed in `useProduction`: a posting result was discarded whenever the same workspace
reloaded while it was in flight (for example when the camera chunk loads), leaving staff on "Saving…" although the receipt
was recorded. Results are now dropped only when the branch or user changes.

## 3. Reliability scenarios

All on the final build. "Changes" are whole-database deltas produced by the attempt. Evidence: `acceptance/`.

| Scenario | What happened | Staff saw | Result |
| --- | --- | --- | --- |
| Two employees sell the last piece at once (two sessions) | One invoice; the other 409, stays a draft, no payment or accounting | "select its exact available piece or lot" | Pass |
| Simultaneous purchase receipts (4 + 3 of one cap) | 2 purchases, 7 pieces, 2 movements, 2 accounting rows | — | Pass |
| Duplicate submission (same purchase sent 3 times) | 1 purchase, 2 pieces | — | Pass |
| Invalid payments | Negative or unknown mode refused when the draft is saved; nothing posted. ₹900 cash on a ₹450 invoice accepted as tendered cash with change: ₹450 recorded | "Enter a valid payment amount." | Pass |
| Network loss before and after commit, refresh, double tap, two tabs (Purchase, Sale, Production) | Existing 21 cases, unchanged | as before | 21 of 21 |
| Browser killed while Finalize invoice was in flight | Committed once; reopening shows the issued invoice | "Recorded once · receipts linked to this invoice" | Pass |
| Stale draft reopened after its piece was sold elsewhere | Refused, nothing posted, draft kept | "Stock changed before invoice issue … The invoice has not been issued." | Pass |
| Owner changes the price while a sale is open, then a return | Owner's sale issued at the cart price (₹450); return credits ₹450, not the new ₹500 | — | Pass (see finding 1) |
| Partial return, one of two pieces damaged | ₹450 credited, damaged piece held (not back on sale), invoice still confirmed | — | Pass |
| Same piece issued to two karigar jobs at once | One issue; other 409 in 0.1 s | "Job or stock changed. Your entries are retained; reload and check quantities." | Pass (was 60 s) |
| Same job received on two screens at once (×3) | One receipt each round | "Receipt recorded." / "Already received on another screen. Nothing was added by this attempt." | Pass |
| One piece moved to two godowns and sold, all at once | One move; second move and the sale refused in 0.23 s; piece in exactly one godown | "Transfer or stock changed. Reload before confirming." | Pass (was 60 s) |
| Sign-in expired before Finalize invoice | 401, nothing posted, draft kept; signing in again issues once | "Your sign-in has expired. Nothing from this request was saved. Sign in again, then retry." | Pass (was "Authentication required") |
| Reconciliation of the reliability product (CAP-02) | Stock 2 = hand count; cash ₹7,200 = invoices; credit ₹900 = returns; accounting sale ₹7,200, payment ₹7,200, return ₹900 | — | Pass |
| Main product (CAP-01) hand count in a fresh session | Stock, cash, jobs and purchases match | — | Pass |
| Diagnostics | Every posting attempt traceable by operation ID; replays add nothing | — | Pass |
| Repeated integration events | Covered by the existing model suite (`test:canonical`, 32 checks incl. projection replay); not re-run against a live webhook | — | Existing coverage |

Merchant day (`merchant-day/`): 31 of 31 on each of California, UTC, London and India phone timezones, including
colourway prices, original-price return after a price change, and a scanned beanie sold and returned.

## 4. Messages that left staff unsure

| Situation | Before | After |
| --- | --- | --- |
| Conflict on Production issue, receipt or transfer | 60 s spinner, then "The upstream server is timing out" or "migration 097 is required" | Immediate 409 with the existing "changed; reload" message |
| Receipt recorded while the workspace reloaded | Stayed on "Saving…" | "Receipt recorded." |
| Session expired mid-sale | "Authentication required" | "Your sign-in has expired. Nothing from this request was saved. Sign in again, then retry." |
| Staff cart after the owner changed the price | "A manager must approve this price or discount override." | "The price of {item} is now ₹{new}, but this cart has ₹{old}. Nothing was issued. Update the item to the current price, or ask a manager to approve the cart price." (unit-tested; a staff account needs SMS OTP, which the local stack does not have) |

## 5. Findings not fixed here

1. ~~Owners and managers sell at a stale cart price without being told~~ **Decided and fixed 18 Dec 2026: warn, allow
   override.** At confirm, an automatic catalogue price that has since changed is refused with 409 `sales_price_changed`:
   "The price of {item} is now ₹{new}, but this cart has ₹{old}. Nothing was issued. Update the item to the current price,
   or use Edit item price to keep ₹{old}." Edit item price marks the line overridden, and the next confirm accepts it.
   Negotiated, edited and Sales Order prices are not affected. The rule and message are unit-tested
   (`scripts/merchant-recovery-message-tests.ts`), and the Sales catalogue and connected suites still pass. No browser run of
   an owner hitting the warning has been done yet.
2. Functions that never mapped 40001 now return a quick 409 whose text may be a raw code (for example
   `stock_changed`) instead of hanging. Purchase receive-remaining, purchase return batch and Sales return finance should get
   friendly messages.
3. `sales_visit_before_v2_finance`, `bridge_commit_purchase_return` and the Sales API helpers use Asia/Kolkata directly,
   not the branch's configured zone. Correct for Indian merchants; a non-Indian merchant needs them moved to
   `business_today(entity)`.
4. Rollback order: run `business-conflicts-rollback.sql` before `business-timezone-rollback.sql`. The older
   `scripts/inventory/colourway-rollback.sql` would reintroduce two 40001 conflicts if run after this branch.
5. Not exercised: the hosted database, a physical phone and camera, printing, real merchant data, a staff (non-admin)
   account through the UI, Razorpay/Shopify webhooks against a live endpoint, and a UI run inside 00:00 to 05:30 IST (that
   window is covered at the database and device layers with a frozen clock).

## Reproducing

```bash
node --import tsx scripts/business-calendar-device-tests.ts               # 397 device checks, no database
node --import tsx scripts/merchant-recovery-message-tests.ts              # messages, conflict codes, migration guard
# Frozen-clock database (libfaketime, see the script header):
node --import tsx scripts/release/business-timezone-calendar-tests.mts    # 143 checks; --observe --root=<#114 checkout> for the before
node --import tsx scripts/release/accounting-midnight-tests.mts           # 78 existing midnight checks, still pass
# Disposable Supabase (SUPABASE_INTERNAL_IMAGE_REGISTRY=docker.io where ECR layers are blocked):
bash scripts/integration/interruption-acceptance.sh <fresh-dir>            # 33 cases incl. reliability and two-screen receipts
THREADFLO_BROWSER_TZ=America/Los_Angeles node --import tsx scripts/integration/palitu-merchant-day.cjs <status.json> <dir>
```

`THREADFLO_INTERRUPTION_ONLY="reliability"` runs only the new cases; `THREADFLO_TWO_SCREEN_RUNS` sets the receipt rounds.

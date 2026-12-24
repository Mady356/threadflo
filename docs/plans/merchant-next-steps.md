# Merchant next steps: one real week at 52degree

This is a plan only, with no code. The goal is for 52degree to run one real week on Threadflo, with every online order in Threadflo matching Shopify.

## How to read this

- **Observed** means the file was read in this checkout (branch `hq-app`, at commit 45dd8b8). **Unverified** means the claim comes from the request or from docs and was not confirmed in code here.
- 52degree is not named anywhere in this checkout. Facts about the shop, the six approved screens and draft PR 189 are therefore unverified.
- Each step has one owner tag:
  - **[HQ job]**: a draft PR built by HQ.
  - **[Claude chat]**: a founder works it through with Claude.
  - **[Founder]**: a founder does it by hand.
- HQ jobs never send database migrations, sign-in or token code, or money logic (cash, COD, refunds, payments) to GitHub. Those steps are tagged Claude chat or Founder.
- Every step ends with a **Check:** line. No step pushes, merges, deploys or runs SQL. A founder does each of those.

## Week goal (applies to every part)

52degree trades for seven days in a row on Threadflo, and on each day:

- every Shopify order from that day appears once in Threadflo Sales, with the same order number, lines, quantities, total, payment status, payment method and fulfilment state as Shopify;
- payment status and payment method are compared separately. Payment status keeps Shopify's own states (for example pending or unpaid, partially paid, paid, partially refunded, refunded, voided). COD is a payment method, tracked on its own, so a COD order can be unpaid, paid or refunded, and two COD orders with different payment status never count as matching;
- every difference is listed on a daily match report. A difference may carry an explanation while it is being looked into, but it counts as unresolved until Threadflo is corrected and a repeat comparison for that day shows the order matching;
- the till, courier, invoices and labels used that week all run through Threadflo, with no side spreadsheet.

## 1. The six Shopify order and stock screens, with online orders inside Sales

**What exists today (observed)**
- `lib/integrations/providers/shopify.ts` connects read-only. It asks for `read_products`, `read_orders`, `read_locations` and `read_inventory`, and it refuses any scope that is not a read scope.
- After connecting, `readNow` runs one query (`SHOP_QUERY`). That query returns the shop name, the product count, the number of locations and the currency. It reads no orders and no stock levels.
- The routes are in `app/api/integrations/shopify/` (connect, callback, status, read, disconnect). The table is `supabase/migrations/20261220100000_provider_connections.sql`.
- Sales orders come from Threadflo's own data: `app/sales/orders/page.tsx` renders `components/threadflo/sales/SalesOrders`, and `lib/server/order-operations.ts` reads native sales orders. Neither file reads Shopify orders.
- Separately, `lib/research/adapters/shopify.ts` and `lib/provider-normalizers/shopify.ts` can read orders, returns and fulfilments for research and replay. They are not wired to the merchant Sales screens.

**Draft, not current behaviour (unverified)**
- Reading orders and stock into the product is said to be in draft PR 189. That code is not on `main` or in this checkout, so nothing below assumes it works.
- The six approved screens are not in the repository. Their designs and names need confirming from Figma.

**Missing**
- A merchant-side read of Shopify orders and stock by location.
- Storage for those orders and stock levels.
- An "Online" source inside Sales orders.
- A daily match report comparing Threadflo with Shopify.

**Steps**
- [ ] 1.1 [Founder] List the six approved screens with their Figma frame ids, and say whether PR 189 is the basis to finish. Check: the list is added to this file and each screen has one frame id.
- [ ] 1.2 [Claude chat] Review PR 189 against `lib/integrations/providers/shopify.ts`: scopes stay read-only, tokens are refreshed through `freshToken`, and no write call is added. Check: the review notes list each file in the PR and whether it touches tables or tokens.
- [ ] 1.3 [Claude chat] Write the migration for Shopify orders and stock snapshots (row level security, safe to run twice). A founder runs it on staging. Check: the migration applies twice on a local database without error.
- [ ] 1.4 [Claude chat] Read orders and stock (sign-in and token path) into the new tables, using a 60-day window as the research adapter does. Check: tests with a made-up shop cover paging, a cancelled order, an edited order and an expired token.
- [ ] 1.5 [HQ job] Build the six screens on top of the stored data only: an Online filter and badge in `SalesOrders`, order detail, and stock by location. Check: screens match the Figma frames, and the loading, empty, "not connected" and error states each say what to do.
- [ ] 1.6 [Claude chat] Daily match report as a pure function. It compares Threadflo with Shopify on order number, lines, total, payment status, payment method and fulfilment state, with payment status and payment method as separate fields. It covers payments and refunds, so it is not an HQ job. Check: tests cover a missing order, an extra order, a total off by one rupee, a refunded line, two COD orders with different payment status (unpaid against paid) reported as a difference, and a partially paid order and a refunded order each keeping its own status.
- [ ] 1.7 [Founder] Connect 52degree's Shopify on staging and compare one day by hand. Check: every order on the Shopify admin list for that day appears on the report.
- [ ] 1.8 [Founder] Each day of the week, correct every difference in Threadflo and run the comparison again for that day. Check: the repeat comparison shows the corrected order matching, and the report keeps the original difference, its explanation and the date it was resolved.

**Done:** for all seven days, every 52degree Shopify order appears once in Sales and matches Shopify on every compared field, and each day's final repeat comparison shows zero unresolved order differences. An explained difference that has not been corrected and re-compared does not pass.

## 2. Courier and cash on delivery, including unpaid orders and returned parcels

**What exists today (observed)**
- `lib/integrations/providers/shiprocket.ts` and `lib/integrations/providers/delhivery.ts` store a courier token. The Shiprocket file can build only three requests: sign in, sign out and list shipments.
- `supabase/migrations/20261223060000_courier_connections.sql` marks courier tokens as `unscoped_token`, because neither courier offers a read-only token.
- `lib/provider-normalizers/shiprocket.ts` keeps booked, dispatched, attempted, delivered, RTO, return and cancelled as separate stages. It records the COD amount only when the payload states it, and it marks COD remittance as `not_reported_by_dataset`.
- `lib/research/adapters/logistics-reports.ts` labels COD fields from courier reports as reported facts, not as verified bank receipts.

**Missing**
- Linking each shipment to its Shopify order.
- A list of unpaid COD orders (delivered, money not yet remitted).
- A returned-parcel flow that puts saleable pieces back into stock and sets damaged ones aside.
- Matching COD remittance against bank or courier settlement files.

**Steps**
- [ ] 2.1 [Founder] Confirm which courier 52degree uses and export one week of the courier's shipment and COD remittance reports, with names removed. Check: the files sit outside the repository and the column names are noted here.
- [ ] 2.2 [HQ job] Matching shipment to order as a pure function (order number or channel order id, never the customer's name). Check: tests cover one match, no match, two shipments for one order, and a re-shipped order.
- [ ] 2.3 [Claude chat] COD states and remittance matching: delivered and unpaid, remitted, short-paid, RTO. This is money logic. Check: tests use made-up amounts, and a missing amount is never treated as zero.
- [ ] 2.4 [HQ job] Screens inside Sales for the "COD unpaid" and "Coming back" lists, reading stored data only. Check: each row links to its online order and shows the stage from `shipmentStage`.
- [ ] 2.5 [Claude chat] Receive a returned parcel: put saleable pieces back into stock and record damaged ones. This changes stock in the database. Check: tests prove one return cannot be received twice.
- [ ] 2.6 [Founder] During the week, mark each RTO as received in Threadflo on the day it arrives. Check: the RTO count matches the courier's report.

**Done:** at the end of the week, every 52degree COD order is paid, listed as unpaid with its age, or listed as returned. Totals match the courier's remittance report.

## 3. Start a shop from its own files

**What exists today (observed)**
- `app/onboarding/page.tsx` only redirects to `/settings`.
- Tally masters can be read through the Bridge: `lib/bridge/erp/tally-shop.ts` covers company, groups, ledgers and stock items, and `lib/bridge/shop-reconciliation.ts` reconciles them.
- No general file import was found that brings in a shop's items, opening stock and customers from its own spreadsheets.
- `docs/architecture/canonical-data/11-historical-adoption.md` describes a design for this. It is a document, not running code.

**Missing**
- Upload, preview, confirm and undo for 52degree's item list and opening stock.
- Matching imported items to Shopify variants by SKU.

**Steps**
- [ ] 3.1 [Founder] Collect 52degree's item list, opening stock and price list in their current format, kept outside the repository. Check: column names and row counts are noted here, with no values.
- [ ] 3.2 [HQ job] A pure parser that maps columns and reports rows it cannot read. Check: tests use a made-up file with quotes, blank SKUs, duplicate SKUs and formula-like cells.
- [ ] 3.3 [Claude chat] Write the import itself: nothing is saved until confirmed, importing the same file twice adds nothing, and an import can be undone. Opening stock touches the database. Check: an idempotency test passes on a local database.
- [ ] 3.4 [HQ job] Preview screen showing what will be added, what looks like a duplicate and what has no matching Shopify SKU. Check: every row lands in exactly one of those three groups.
- [ ] 3.5 [Founder] Import 52degree on staging and compare item and stock counts with Shopify. Check: the SKU count matches and every SKU with no match is explained.

**Done:** 52degree's items and opening stock come from its own files, and every Shopify variant maps to one Threadflo item before the week starts.

## 4. Measure invoice scanning accuracy on 20 real invoices

**What exists today (observed)**
- `docs/AUTOMATIC_INVOICE_SCANNING.md` describes the purchase invoice camera (`lib/smart-capture/use-document-scanner.ts`), the scan outbox (`lib/threadflo/purchase-invoice-scan.ts`) and the worker path (`lib/server/ocr-service.ts`).
- The same doc says OCR accuracy, physical cameras and the hosted round trip are **not yet validated**. It suggests trials on 10 to 15 authorised invoices against reviewed ground truth.

**Missing**
- A fixed set of 20 real invoices with reviewed ground truth.
- A per-field accuracy result.

**Steps**
- [ ] 4.1 [Founder] Pick 20 real supplier invoices from 52degree or Palitu with permission, mixing photos and PDFs. Keep them out of the repository. Check: the count, the photo and PDF split, and the suppliers are noted without names.
- [ ] 4.2 [Founder] Type up the ground truth for each invoice: supplier GSTIN, invoice number, date, every line's quantity and rate, tax and total. Check: a second founder reviews it.
- [ ] 4.3 [HQ job] A scoring script that compares extracted fields with the ground truth and reports per field and per invoice, without storing invoice values in the repository. Check: tests with made-up invoices give known scores.
- [ ] 4.4 [Founder] Scan all 20 on a phone through the purchase camera on staging and run the score. Check: the result is recorded here as percentages only.

**Done:** a recorded score for 20 real invoices, broken down by field, and every purchase in the week either uses scanning or has a noted reason why not.

## 5. Tally and label printing at Palitu

**What exists today (observed)**
- The Tally Bridge code lives in `lib/bridge/erp/tally.ts`, `lib/bridge/erp/tally-shop.ts`, `lib/bridge/erp/tally-receipts.ts` and `lib/bridge/tally-setup.ts`, with a route at `app/api/bridge/research/tally/route.ts`.
- `lib/bridge/labels.ts` defines label templates, which the local agent turns into ZPL or TSPL. `lib/bridge/desktop-print.ts` sends print jobs. Templates are edited at `app/more/naming-logic/labels/page.tsx`.
- `scripts/integration/palitu-merchant-day.cjs` walks through a made-up cap seller's day on a local database. That is not a real Palitu run.
- `docs/architecture/post-consolidation/10-palitu-business-requirements.md` lists open questions: whether to install the Bridge on the Tally PC, and whether SKUs are shared with Shopify.

**Missing**
- A real Bridge install on Palitu's Tally PC.
- A tested label printer.
- A daily check that Tally and Threadflo agree.

**Steps**
- [ ] 5.1 [Founder] Get Palitu's answers on the Tally PC, who keeps Tally, the printer model and the label size. Check: the answers are noted here.
- [ ] 5.2 [Founder] Install the Bridge on the Tally PC with Palitu present, read-only, and pair it. This involves sign-in and a device key. Check: company and stock item counts appear in Threadflo.
- [ ] 5.3 [HQ job] A label template for Palitu's size with barcode, SKU, size and MRP. Check: the SVG preview matches the label measured in millimetres.
- [ ] 5.4 [Founder] Print 10 labels and scan each barcode. Check: all 10 scan to the right SKU.
- [ ] 5.5 [HQ job] A daily Tally comparison view (item count and stock totals), read-only. Check: a test with a made-up Tally export flags a stock difference.

**Done:** Palitu prints its week's labels from Threadflo, and the Tally comparison shows no unexplained stock difference at the end of the week.

## 6. One supervised till day: exchange, refund, damaged piece

**What exists today (observed)**
- Recording a sale: `app/sales/record-sale/page.tsx`.
- Exchanges: `lib/threadflo/sales-exchange-draft.ts` and `lib/server/sales-exchange-links.ts`.
- Refunds: `app/sales/refunds/page.tsx`, `lib/threadflo/sales-refunds.ts` and `lib/server/sales-refund-capability.ts`.
- Returns and damaged pieces: `app/sales/sales-returns/page.tsx`, `lib/server/sales-return-record.ts` and `lib/threadflo/sales-return-documents.ts`.
- Cash: `lib/server/cash-reconciliation.ts`.
- These flows have not been seen working with a real till day at 52degree (unverified).

**Missing**
- A supervised real day.
- A written closing check: cash counted, refunds and exchanges reconciled, damaged stock set aside.

**Steps**
- [ ] 6.1 [Founder] Agree the day with 52degree and write the script: one exchange, one refund, one damaged piece, and the closing cash count. Check: the script is noted here.
- [ ] 6.2 [Claude chat] Dry-run the script on staging with made-up items, covering refunds and cash (money logic). Check: stock, cash and documents after the run match figures worked out by hand.
- [ ] 6.3 [Founder] Supervise the real day at 52degree. Check: the exchange, refund and damaged piece each have a document, and the closing cash matches the count.
- [ ] 6.4 [HQ job] Fix the wording and screen issues found on the day, but no money or stock logic. Check: each issue becomes a line here with its fix or owner.

**Done:** one real 52degree till day closes with cash, stock and documents agreeing, and that day's online orders match Shopify on the report from part 1.

## Founder goal

- [ ] [Founder] Run the real week at 52degree. Each day, check the part 1 match report, the part 2 COD list and the part 6 close. Anything missed becomes a new step in the right part.

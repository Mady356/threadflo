# Supplier capabilities

Status: build for review. Recorded under INT-AGT-008. Not part of the six approved agents and not accepted scope. Nothing in the app calls these yet, so they are off by default.

Five pure engines live in `lib/intelligence/supplier/`. Each one reads a snapshot the caller passes in and returns findings or a proposal. None of them reads the database, writes, sends a message, makes a payment or calls the network. Every result carries `authorizedActions: []`, a stable `fingerprint` (what the case is about) and a `revision` (what was concluded, so a changed conclusion is visible).

Each engine is complete on its own. The stand-alone input is one thing a shop already has: a photographed bill, a price list, a purchase-order export. Other data is optional and only adds checks.

Text from suppliers (item names, supplier names, remarks, references) is data. It is normalised for comparison, shortened to a short quotation in results and never interpreted. Each test file has an injection test.

Money is integer paise. Dates are ISO strings and day arithmetic is done in UTC.

All thresholds below are this agent's choice and are not calibrated on real data, except where a source is named.

| Capability                 | Module               | Test script                                    |
| -------------------------- | -------------------- | ---------------------------------------------- |
| Supplier bill checker      | `bill-checker.ts`    | `npm run test:agents:supplier-bill-checker`    |
| Supplier price-list reader | `price-list.ts`      | `npm run test:agents:supplier-price-list`      |
| Purchase-order chaser      | `po-chaser.ts`       | `npm run test:agents:supplier-po-chaser`       |
| Supplier scorecard         | `scorecard.ts`       | `npm run test:agents:supplier-scorecard`       |
| Supplier payment planner   | `payment-planner.ts` | `npm run test:agents:supplier-payment-planner` |

`npm run test:agents:supplier` runs all five. Fixtures are in `fixtures/agents/supplier/` and are synthetic: the suppliers, GSTINs, items and amounts are invented.

## Supplier bill checker

`checkSupplierBill({ invoice, asOf?, buyerGstin?, history?, thresholds? })`

**What it does.** Reads one extracted supplier invoice and reports what does not add up. It never corrects the invoice: the result has findings with evidence, not replacement values.

**Inputs.** `invoice` is the existing `purchase_invoice_v1` extraction (`Invoice` in `lib/vision/contracts.ts`). That alone is the stand-alone path. Optional: `asOf` (today), `buyerGstin` (the shop's own GSTIN, used only when the bill shows no buyer GSTIN, buyer state or place of supply) and `history` (earlier bills: reference, supplier GSTIN, number, date, total, line rates).

**Checks.**

- Line arithmetic: quantity × rate, less any line discount, against the printed line amount. A line amount printed before tax or with tax is accepted.
- Tax per line: the printed tax against the stated rate. Also: a rate not found in the GST schedules, CGST and SGST rates that differ, IGST and CGST/SGST on one line, and parts that do not add up to the rate.
- Totals: subtotal against the lines, tax total against the line rates and charges, CGST + SGST + IGST against the tax total, and grand total = lines − discount + charges + tax + round-off. A printed discount is accepted as either the whole discount or only the bill-level part.
- Round-off: larger than 50 paise, or printed while the grand total is not a whole rupee.
- CGST/SGST versus IGST: the supplier's state (from the GSTIN) against the place of supply, else the buyer GSTIN, else the buyer state, else `buyerGstin`.
- GSTIN: format, state code and the check character (15th character computed from the first 14).
- HSN: present, and 4, 6 or 8 digits.
- Dates: a real calendar date, not before 1 July 2017, not in the future, not older than 180 days, due date not before invoice date.
- Duplicate (needs `history`): same supplier GSTIN and normalised invoice number is a high finding. Same amount and date under another number is a medium "candidate".
- Rate against the last bill (needs `history`): compared with the most recent earlier bill from the same GSTIN that has the same item code (or exact name) in the same unit. A change of 5% or more is an `info` finding described as something to look at, not an error.

Each finding has a `code`, a `severity` (`high`, `medium`, `low`, `info`), the `field` and `evidence` (label and value pairs).

**Check the photo.** A field read with confidence below 0.85 produces a `checkThePhoto` entry instead of a finding, because a misread digit and a supplier's mistake look the same. A blurred or unreadable photo makes every field low confidence. When any line is low confidence, the totals are not checked against the lines.

**Thresholds.** Low confidence 0.85 and ₹1 tolerance are the same as `reviewInvoice` in `lib/vision/contracts.ts`. Round-off limit 50 paise, old bill 180 days and price change 5% are this agent's choice.

**Abstains on.** Listed in `checksSkipped` with the reason: no earlier bills, no as-of date, no state for one side, no rate on a line, an unreadable charge, a different unit on the earlier bill. A missing round-off is not treated as zero: the grand total is allowed ₹1 and a caveat says so. Reverse charge is not modelled (caveat). "No findings" says explicitly that it does not confirm the bill is correct.

**Open questions.**

- It overlaps `reviewInvoice`, which already blocks posting on reconciliation problems. Should this replace that, feed the same review screen, or stay a separate "second look"?
- It does not check the GST rate against the HSN, and does not apply the apparel value threshold in `lib/tax/gst.ts`. Is that wanted?
- It does not confirm a GSTIN exists or belongs to the named supplier. That needs the GST portal.
- Unregistered and composition suppliers legitimately have no GSTIN or charge no tax. Today a missing GSTIN is a low finding.
- Is 5% the right size of price change to mention?

## Supplier price-list reader

`readSupplierPriceLists({ rows, aliases?, asOf?, thresholds? })`

**What it does.** Takes rows already extracted from one or more supplier price lists and returns a comparison table, price changes against each supplier's previous list, new and dropped items, and a list of rows it left out.

**Inputs.** Each row: `supplier`, `listDate` (or null), `itemText`, `unit`, `pricePaise`, optional `packSize` and `rowRef`. One list from one supplier is the stand-alone path. Optional: `aliases` (merchant-supplied "these two names are the same item") and `asOf`.

**Units.** m, mtr, meter and metre are one unit. pc, pcs, piece and nos are one unit. A dozen, set, box, pack or bundle becomes a per-piece price only when the row states the pack size; otherwise it stays its own unit and is compared only with the same unit. Yards are not converted to metres. A roll and a than have no fixed length and are never converted.

**Grouping.** Items merge only on an exact normalised name (case, punctuation and spacing ignored) or an alias. Two names that share 60% or more of their words are reported under `possibleSameItem` and stay on separate rows. The same name in different units is reported under `unitMismatches`.

**Comparison.** `lowest` and `spreadPaise` appear only when two or more suppliers quote the same item in the same unit. A caveat says the comparison is list price only.

**Price changes.** Each supplier's newest dated list against that supplier's previous dated list, per item and unit.

**Thresholds.** Near-match 60% word overlap, stale list 90 days: this agent's choice.

**Abstains on.** Rows with no unit or an unrecognised unit (`unit_ambiguous`), no usable price (`price_missing`; not treated as zero), a bad date, or two prices for one item in one list (`source_conflict`; neither used). Undated lists give no price change, and undated rows are left out when the same supplier also has dated lists.

**Open questions.**

- Extraction of the rows from a photo or PDF is not part of this. Which extractor feeds it?
- Is a dozen always 12 in this trade? The engine does not assume it.
- Whether prices include GST is not known from the rows, so GST-inclusive and exclusive lists can be compared by mistake. Should a row carry that flag?
- Should the alias table live with the Item Master?

## Purchase-order chaser

`chasePurchaseOrders({ asOf, purchaseOrders, receipts, graceDays? })`

**What it does.** Gives every order line a state and drafts one follow-up per supplier for staff to complete and send.

**Inputs.** Purchase orders (`poId`, `supplier`, `expectedDate` or null, optional `status`, lines with `orderedQty` and `unit`) and receipts (`poId`, `lineId` or item name, `receivedDate`, `receivedQty`). Orders alone are the stand-alone path.

**States.**

- `open`: quantity pending and the expected date has not passed.
- `no_date_promised`: quantity pending and no expected date. Never late, whatever today's date is.
- `overdue`: nothing received and the expected date has passed. `daysLate` is counted from the expected date.
- `short_supplied`: part received and the date has passed, or the order is closed with quantity pending.
- `over_supplied`: more received than ordered.
- `complete`: received in full; `deliveredDaysLate` says how late the last receipt was.
- `unknown`: ordered quantity missing, a receipt with no quantity, or a receipt in another unit.

Receipts are tied to a line by line id, or by an exact item name that is unique on the order. Others are listed under `unmatchedReceipts` and not counted. Cancelled orders are left out.

**Follow-up.** One entry per supplier with overdue, short, over-supplied and no-date lines, and a draft with `[Staff to confirm: …]` slots for the contact name, the date being asked for, anything agreed by phone and the sender. `sendBy` is `staff`. Nothing is sent.

**Thresholds.** `graceDays` defaults to 0.

**Abstains on.** `unknown` lines are not chased. A date that is not a real date is treated as no date promised, with a caveat. A caveat always says the result reflects records only: goods that arrived but were not entered show as pending.

**Open questions.**

- Threadflo has purchase invoices and receipts but no separate purchase-order record with a promised date. Where will the expected date come from?
- Should a per-line expected date be supported? Today the date is per order.
- What language and tone should the draft use? It is plain English with "Namaste".
- Is a grace period wanted before a line is called overdue?

## Supplier scorecard

`scoreSuppliers({ asOf, receipts?, qc?, returns?, prices?, thresholds? })`

**What it does.** Counts, per supplier, inside a recency window:

- on-time: receipts that arrived on or before the promised date, out of receipts that had one;
- short supply: receipts with less than ordered, out of receipts with both quantities;
- defects: units marked defective out of units inspected across QC checks;
- returns: returns per receipt, and how many the supplier accepted, refused or have no outcome recorded;
- price drift: first against last dated price per item and unit, and how many went up or down. Nothing is projected.

**Inputs.** Any of the four lists. Receipts alone are the stand-alone path. A list that is not supplied is reported as `source_missing`, not as a zero.

**Sample gate.** A component shows a rate only with at least 5 samples in the 180-day window. Below that it says how many it had (`insufficient_history`). Price drift needs at least one item with two dated prices in the same unit.

**Wording.** Statements are counts: "6 of 8 receipts with a promised date arrived on or before it (75.00%)". A test rejects praise, blame and ranking words.

**Overall number.** `overall` is null unless all five components are measured. When present it is the equal-weight mean of on-time rate, 1 − short-supply rate, 1 − defect rate and 1 − returns per receipt. Price change is not part of it. The weights are this agent's choice and not calibrated.

**Thresholds.** Window 180 days, minimum 5 samples: this agent's choice.

**Abstains on.** Receipts with no promised date are left out of on-time; receipts without quantities are left out of short supply; receipts with no received date are left out altogether. Each is counted in a caveat.

**Open questions.**

- Should there be an overall number at all? It can be removed without touching the components.
- Is 5 receipts in 180 days the right gate for a shop that buys from a supplier a few times a season?
- Returns per receipt is a rough rate. Returned quantity over received quantity may be better where both are recorded.
- Lateness in a festive season may be a different thing from lateness in a slow month. The window does not distinguish them.

## Supplier payment planner

`planSupplierPayments({ asOf, weekEnd?, bills, cash, reservePaise? })`

**What it does.** Proposes which supplier bills to pay this week using the LOW cash figure. The result is labelled "Proposal only. No payment is initiated from here."

**Why the input is explicit.** `supplier.balances` is disabled in `lib/intelligence/capabilities.ts` because there is no supplier-payment ledger. So this engine reads nothing from Threadflo. The caller supplies:

- `bills`: amount, invoice date, and either a stated due date or stated credit days; an early-payment discount (rate and last date) only if the supplier stated one;
- `cash`: a low and a high figure by date, for example the COD cash calendar's range.

**Plan.**

- The week is `asOf` to `asOf` + 6 days unless `weekEnd` is given.
- The budget is the lowest low figure on any day in the week, less `reservePaise`.
- Bills due on or before the week's end are taken oldest due date first. A bill is proposed only if it fits in full. Part payments are not proposed.
- `unpaidThisWeek`: due bills that did not fit, with the earliest date the plan would look again, days overdue at the week's end, and whether it would fit at the high figure.
- `notDueThisWeek`: later bills and the date each stays unpaid until.
- Early-payment discounts: a bill not yet due is proposed early only when its discount's last date is in the week, the low figure covers it, and no bill due this week is left unpaid. Otherwise the saving and the reason are listed.

**Abstains on.** A bill with no due date and no credit terms goes to `termsUnknown` and is not planned; no date is guessed. A missing amount is not zero. With no usable cash figure for the week the status is `abstained` and nothing is proposed. A discount with a missing rate or date is ignored with a caveat. A stated due date that disagrees with invoice date + credit days is used as stated, with a caveat.

**Thresholds.** None beyond the 7-day week and the optional reserve.

**Open questions.**

- Should overdue bills always come before an early-payment discount, as now, or should the owner see both options priced?
- Should part payments be proposed? Many suppliers accept them.
- Bills already paid outside Threadflo are not known here. Who keeps the open-bills list?
- Some suppliers matter more than others (a sole karigar, a festive-season fabric source). There is no supplier priority input.
- Interest or penalty on late payment is not modelled.

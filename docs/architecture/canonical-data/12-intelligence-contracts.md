# Intelligence contracts

Calculators live in `lib/canonical/measures.ts`. They are pure, use integer minor units, and return `insufficient_evidence` when a required input is missing. The golden numbers are in `lib/canonical/fixtures/golden-commerce.json`. They are synthetic. They were checked by hand and by `scripts/canonical/architecture-verification.ts`. They are not a merchant’s books.

Existing operational reports stay in `lib/intelligence/reports.ts` at `recorded-v2` / `recorded-v2.1`. New external metrics are additional kinds. They do not reinterpret a saved operational report.

## Result envelope

Every saved result in `canon.intelligence_results` carries:

| Field | Content |
| --- | --- |
| `metric_id`, `metric_version` | Which definition ran |
| `label` | `observed_fact`, `derived_metric`, `estimate`, or `recommendation` |
| `status` | `evidence_supported`, `discrepancy_found`, `insufficient_evidence`, or `partial` |
| Business entities | Variant, order, shipment or party keys the result names |
| `coverage` | Which providers and windows were present |
| `evidence_refs` | Source version ids or link ids |
| `authority_policy_ids` | Empty when authority is unknown. The result then cannot be an adoption |
| Unresolved relationships | Candidate and conflicting link ids |
| `missing` | Inputs that were not zero |
| `assumptions` | Including “discount is already inside the charged total” |
| Method | The function and version |
| `currency`, amount | Null amount when the status has no figure. A minor-unit amount requires a currency |
| `refreshed_at` | When this result was computed, not the business-event time |

Candidate links are excluded from money totals. A probabilistic match never becomes a verified input inside these functions.

## Pilot metrics

| # | Metric | Required evidence | Degrades by |
| --- | --- | --- | --- |
| 1 | SKU performance and inventory health | `available_to_sell` and units sold over a named window | Missing available or missing sales → `insufficient_evidence`. Accounting stock is a different kind and is not a substitute. Zero sales is `no_outbound_sales`, not an infinite cover |
| 2 | Order-to-cash | Commerce orders plus captured payments, with verified `pays_for` before a cash total is claimed | Shopify alone can show order totals. It cannot show settlement |
| 3 | Razorpay settlement discrepancy | Captured payment, fee, fee tax, settlement amount | A settlement equal to payment − fee − fee tax is a gateway match. Bank receipt missing stays `insufficient_evidence` |
| 4 | RTO and courier | Shipment terminal status | In-transit and unknown statuses are excluded from the denominator. No terminal outcome → `insufficient_evidence` |
| 5 | COD remittance | Collected COD and remitted amount | Missing remittance → `insufficient_evidence`, not zero remitted |
| 6 | Contribution margin | Tax-exclusive net revenue and COGS | Missing freight or fees → `partial`, and those amounts are not treated as zero. Ads are reported beside the margin (`adsAllocated: false`) |
| 7 | Advertising | Spend and a stated revenue definition | Missing spend → `insufficient_evidence`. Platform-reported ROAS is an observed fact, not a verified sale |
| 8 | Repeat purchase | A tenant party key on orders | Orders with a null key are `unidentifiedOrders` and are outside the rate |
| 9 | Visual similarity | Image bytes and a protocol id | This contract does not train a model. Without bytes the result is `insufficient_evidence` |

## Golden commerce figures

All amounts are INR minor units, exponent 2.

| Item | Value | Check |
| --- | --- | --- |
| Charged total, tax inclusive | 118000 | Decimal string `1180.00` parses to 118000 |
| Tax inside that total | 18000 | |
| Discount already inside the total | 20000 | Tax-exclusive sales are 100000, not 80000 |
| Tax missing | — | `insufficient_evidence` |
| Refund, tax inclusive | 11800, of which tax 1800 | Exclusive refund 10000. Net exclusive revenue 90000 |
| COGS | 40000 | |
| Gateway fee and fee tax | 2360 and 425 | |
| Freight | missing | |
| Partial contribution | 47215 | 90000 − 40000 − 2360 − 425. Freight is listed as missing |
| Ad spend | 50000 | Not subtracted from 47215 |
| Gateway settlement | 115215 | 118000 − 2360 − 425. Not a bank receipt |
| Failed second capture of 118000 | ignored | |
| Refund 10000 and chargeback 5000 on a captured 118000 | net 103000 | Each id once |
| Days of cover | available 95, sold 30 over 30 days | 95 |
| RTO | two delivered, one RTO, one in transit | 1/3, one excluded |
| Repeat | two orders for A, one for B, one guest | 1/2, one unidentified order |
| Blended MER | revenue 200000, spend 50000 | 4. Missing spend does not divide |

`combineSalesEvidence` on two orders of 118000 and a summary voucher of 236000 returns `overlapping_unreconciled` until the voucher’s `summarizes` links name both orders. The counted total is then 236000, not 472000.

## Guards against the usual mistakes

| Mistake | How the contract fails |
| --- | --- |
| Subtracting a discount that is already in the total | `taxExclusiveSales` sets `discountSubtracted: false` and leaves the discount out of the subtraction |
| Counting tax as revenue with no basis | Basis `unknown` → `insufficient_evidence` |
| Double-counting a refund | `duplicate_money_identity` when the same id appears twice |
| Treating a settlement as a bank receipt | Normalization rejects `bank_receipt_verified = assumed` |
| Adding a Shopify order and the Tally voucher that summarizes it | `overlapping_unreconciled` |
| Missing fee stored as zero | The fee is subtracted only when its presence state is `value`. Otherwise it is listed in `missing` |
| Unverified ad attribution | Attribution is required on `ad_daily` and platform ROAS stays an observed fact |
| Incomplete window | RTO excludes non-terminal shipments. Days of cover refuses a non-positive window |
| Unverified COGS | Missing COGS → `insufficient_evidence` for margin, even if revenue is known |

Recommendations, including replenishment, are a later label. This contract does not emit one, because a recommendation needs a lead time and a cost source this pilot does not have.

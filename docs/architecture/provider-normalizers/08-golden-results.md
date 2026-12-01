# Golden fixture results

The golden file `lib/provider-normalizers/fixtures/golden-results.json` was written by hand from `fixtures/scenario.ts` before the reports were run. `scripts/provider-normalizers/acceptance.mts` checks 8a–8f against it, and all of them matched on the first complete run. The only edits to the test after that run were two counts in check 4 (lines 18, scans 13) that I had miscounted by hand, and list ordering. All amounts are INR paise. **Synthetic.**

## Shopify: sales, window 2026-11-01 to 2026-12-01 (30 days)

| Variant | Rank | Units | Gross lines | Discount | Velocity | Working |
| --- | --- | --- | --- | --- | --- | --- |
| 1011 SAR-RED (saree red) | 1 | 3 | 720000 | 20000 | 3/30 | `#1001` 2 × 2400.00 with 200.00 discount; `#1003` 1 × 2400.00 |
| 1021 KUR-01 | 2 | 2 | 240000 | 0 | 2/30 | `#1002` + `#1006` |
| 1012 SAR-BLU | 3 | 1 | 240000 | 0 | 1/30 | `#1005` |
| unattributed | — | 12 | 110900 | — | — | 11 gift-wrap lines × 10.00 + shop B's 999.00 line |

`#1004` (cancelled) is excluded, and the assumption says "Cancelled orders excluded (1 lines)".

## Shopify: inventory

| Variant | Available | Sold | Cover | Flags |
| --- | --- | --- | --- | --- |
| 1011 | 13 (10 Warehouse + 3 Store) | 3 | 390/3 = 130 days | — |
| 1012 | 0 | 1 | 0/1 | out_of_stock |
| 1021 | 40 | 2 | 1200/2 = 600 days | slow_moving (> 180) |
| 1031 SAR-RED (dupatta) | — | 0 | insufficient | untracked, missing_inventory |

After the contradiction pass (Warehouse reports 10 and 9 at one instant), 1011 becomes available `null`, `insufficient_evidence`, `stock_conflict`.

## Shopify + Razorpay

| Order | Status | Net captured | Verified | Candidates | Note |
| --- | --- | --- | --- | --- | --- |
| A `#1001` | verified_paid | 460000 | pay_A1, pay_A2 | pay_G1 | |
| A `#1002` | verified_paid | 70000 | pay_B1 | — | Shopify refunds 50000 = gateway refunds 50000 |
| A `#1003` | cod | — | — | pay_C1 (failed) | COD is not labelled unpaid |
| A `#1004` | cancelled | 0 | pay_D1 | — | Refunds 90000 = 90000 |
| A `#1005` | cod | — | — | — | COD is not labelled unpaid |
| A `#1006` | shopify_reported | — | — | — | `shopify_reports_paid_without_verified_gateway_payment` |
| B `#1001` | unreconciled | — | — | pay_A1, pay_A2, pay_G1 | Same native GID as A `#1001`. Missing gateway proof is not unpaid |

Unmatched payments: `pay_C1` failed, `pay_E1` captured, `pay_G1` authorized.

| Settlement | Reported | Credits | Debits | Fees | Expected | Difference | Gateway | Bank |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| setl_1 | 516312 | 580000 | 50000 | 13688 | 516312 | 0 | evidence_supported | insufficient_evidence |
| setl_2 | 48000 | 50000 | 0 | 1180 | 48820 | −820 | discrepancy_found | insufficient_evidence |

## Shopify + Shiprocket

| Courier | Shipments | Delivered | RTO | In transit | Cancelled | RTO rate |
| --- | --- | --- | --- | --- | --- | --- |
| ALL | 7 | 4 | 1 | 1 | 1 | 1/5 |
| Blue Dart | 2 | 2 | 0 | 0 | 0 | 0/2 |
| DTDC (company B) | 1 | 1 | 0 | 0 | 0 | 0/1 |
| Delhivery Surface | 4 | 1 | 1 | 1 | 1 | 1/2 |

Unresolved shipments: `6003`. COD: `6004` 240000 delivered, remittance `insufficient_evidence`; `6006` 240000 RTO, `not_collected`. Reported freight 40500 (8000 + 9500 + 8000 + 8000 + 7000). Freight missing for `6004` and `6005`, and not treated as zero.

## Relationships

55 links: 38 verified, 7 open candidates, 10 superseded candidates.

- The 38 verified links are 5 `settles`, 2 `returns`, 7 `fulfils` (shipment → Shiprocket order, both companies), 14 `tracks` (13 scans + 1 RTO record), and 10 human-reviewed links (4 `pays_for`, 6 `fulfils`).
- The 7 open candidates are every claim that points at shop B's copy of `Order/7001` (`pay_A1`, `pay_A2`, `pay_G1`, `6001`, `6002`), `pay_G1` → shop A `#1001`, and the failed `pay_C1` → `#1003`.

4 money allocations. Duplicate SKU group: `sar-red` × 2. Shared native ids: Shopify `Order/7001` and Shiprocket `5001`, each in 2 accounts. Zero refusals. Counts by status are in [evidence/report-fixtures.json](evidence/report-fixtures.json).

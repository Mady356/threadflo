# Provider completion

Golden figures: [golden-results.json](../../../lib/provider-normalizers/fixtures/golden-results.json). The narrative tables are in [08-golden-results.md](../provider-normalizers/08-golden-results.md). The persistent acceptance reads the same figures back from Postgres.

## A. Shopify — first pilot slice

Done for the fixture journey.

- Sales by variant, including unattributed lines and the cancelled order left out of the window.
- Reported Shopify stock, velocity, slow-moving, out-of-stock, and missing inventory.
- Days of cover with the window assumption.
- `productIdentityReview` for duplicate SKU `sar-red` and the order id shared by two shops.

## B. Shopify and Razorpay

Done for the fixture journey, with the limits below.

- Verified paid orders `#1001` and `#1002`.
- COD `#1003` and `#1005` are not unpaid.
- `#1006` is Shopify-reported paid without a verified gateway payment.
- Shop B `#1001` is unreconciled.
- Refund amounts compared where the currency matches.
- `setl_1` matches. `setl_2` is a gateway discrepancy. Neither is a bank receipt.
- `notes.shopify_order_id` stays a candidate.

## C. Shopify and Shiprocket

Done for the fixture journey, with the limits below.

- Delivery counts and RTO rates by courier, with the denominator on the rate.
- Unresolved shipment `6003`.
- COD exposure for `6004` and `6006`. Missing remittance is not a loss.
- Freight total 40500 minor units. Freight is missing on `6004` and `6005` and is not zero.
- `channel_order_id` stays a candidate.

## Not this assignment

Delhivery, Tally, Meta, Zoho, and general report import. Their known next steps stay in [10-remaining-work.md](../provider-normalizers/10-remaining-work.md).

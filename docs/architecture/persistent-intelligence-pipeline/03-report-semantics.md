# Report semantics

Reports are built in `lib/provider-normalizers/reports.ts`. Calculators stay in `lib/canonical/measures.ts`. Contract version is `1.0.0`.

Every envelope has `status`, `reviewState`, `empty`, `coverage`, `missing`, `assumptions`, `currency`, and `refreshedAt`. `needs_review` is set when the status is not `evidence_supported`, something is missing, or a link is unresolved. An empty row set is `empty`, not a complete zero.

## Money

Amounts stay integer minor units. `sum` returns null when currency or exponent differs. Absent currency is not invented. Shiprocket's documented INR constant is used only when that provider's amounts state no currency. Mixed currencies stay null and are not added.

Gross, discount, tax, refunds, fees, and net captured stay separate fields.

## Payments

`verified_paid`, `verified_partially_paid`, and `verified_unpaid` require a verified Razorpay net in the same currency as the order. COD is `cod`. A Shopify financial status without a verified gateway payment is `shopify_reported`, with the note `shopify_reports_paid_without_verified_gateway_payment` when Shopify says paid. No Razorpay coverage is `missing_payment_coverage`. Ambiguous candidates are `unreconciled`. None of those are unpaid. A gateway settlement is not a bank deposit: `bankReceipt` stays `insufficient_evidence`.

## Catalogue and shipping

No Shopify orders yields `orders_unavailable` and no zero-sales rows. No catalogue yields `catalogue_unavailable` and no zero stock. Days of cover is this window only, and it is omitted when units sold are unknown. `out_of_stock` is an observed available quantity of zero.

No shipments yields insufficient envelopes and no zero rate. Delivery, dispatch, attempt, return, cancellation, and RTO stay separate. RTO rate denominators are the shipments in that stage set. Missing COD remittance is not a confirmed loss.

`productIdentityReview` lists duplicate SKUs, a native id shared by two accounts, and the unverified Razorpay and Shiprocket order keys.

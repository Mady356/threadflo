# Product relationships, financial evidence and documents

## Product linkage

Ad-set `promoted_object`, creative `product_set_id`, carousel child destinations, link URLs, URL tags and product Insights rows are preserved without merging product records. A dynamic product set is a changing collection, not one SKU. A multi-product carousel is one advertisement with several possible product references. An item visible in its definition has not thereby received the entire ad's spend or conversions.

The [Product Item reference](https://developers.facebook.com/docs/marketing-api/reference/product-item/) exposes catalog-native `id`, `retailer_id`, product-group reference, URL and product-set relationships. Those fields are useful future linkage evidence. Their values need not equal a Shopify product ID, variant ID or SKU; feed integrations choose identifier conventions, variants can share a product destination, and handles can change. Catalog membership is not fetched by the current adapter because the investigated Catalog/Business routes require broader authority than the accepted token policy. No claim is made that `ads_read` alone universally grants or universally forbids every catalog route.

Fixture analyses report unique candidate, ambiguous and unmatched destination-handle relationships, dynamic product-set references and multi-product creatives. Candidate evidence is not a merge. Coverage needs an explicit denominator: number of eligible creatives/links/products examined, number having each identifier, number uniquely linked, ambiguous and unmatched, and source/retrieval dates. The deterministic fixture case verifies ambiguity behavior; actual merchant coverage remains blocked pending authorized Meta and Shopify datasets.

UTM/campaign IDs and Shopify source references may suggest an association. They can be missing, templated, renamed, reused across ads or channels, changed by redirects, or stripped. A matching reference is not proof that Meta caused that sale. Compare compatible period/currency/time-zone totals and show discrepancy categories; do not fabricate person-level joins or use messaging recipients to bridge the gap.

## Spend, bills and payments describe related events

| Evidence | Meaning | Coverage |
| --- | --- | --- |
| Account daily Insights `spend` | Advertising delivery consumption by reporting date/currency | Implemented, synthetic verified |
| `amount_spent`, `balance`, `spend_cap`, prepay/funding metadata | Current/cumulative account configuration or financial status | Implemented fields; not a standalone ledger |
| Billing-like activity events | Potential source event/transaction references | Synthetic research fixture only; actual completeness/financial suitability unverified |
| Monthly invoice/credit-line liability | Billing/legal obligation and consolidated charges | Documented only, access blocked |
| Tax, credits, refunds, adjustments | Components changing a bill/reconciliation | Authorized source documents/exports required; not inferred from spend |
| Card/bank/Razorpay/accounting payment | Settlement/cash movement | Separate source evidence; not automatically another advertising expense |

Meta's [Business Manager invoice guide](https://developers.facebook.com/docs/business-management-apis/business-manager/get-started/) documents `GET /<business_id>/business_invoices` for eligible invoicing/credit-line arrangements and a finance role. It is a Business Manager route requiring `business_management`, which this adapter refuses. Invoices can cover liabilities beyond the single business identifier requested. Identify bill payer, liability, account coverage and periods independently. Monthly billing must not be assumed for card/prepay accounts.

A duplicate-cost candidate is flagged when compatible-currency spend and a bill cover overlapping periods. This is a warning to reconcile, not proof that amounts must match: cutoff/time-zone differences, thresholds, taxes, credits, FX and adjustments may explain differences. **Do not add delivery spend and its corresponding bill as two expenses.** Preserve both native records, link their evidence through reviewed comparison, and leave expense recognition to the accounting workflow.

Keep native monetary strings and units. Budgets/caps/balances and Insights spend can use different representations; do not assume every field is already in the same major currency unit or divide every currency by 100. Any future cross-source computation must establish field-specific units and currency precision from the source definition before reconciling amounts.

The fixture helper returns `independent_addition_permitted: false` and records reconciliation-required evidence. It does not post a journal, pay a bill, create a campaign or calculate merchant profit. Live E12 still needs invoices and accounting/payment evidence under the same consented tenant.

## Original assets and exports

Images use the shared `fetchDocument` mechanism: source metadata resolves a declared CDN URL, original response bytes are returned, and the core computes/verifies storage checksums and deduplicates within its connection boundary. No Graph bearer token is forwarded to the CDN. An image hash is a source reference, not an assumed SHA-256 checksum. The current single CDN-host/path rule is deliberately narrow; other real signed hosts, path forms, redirects or query names must fail until reviewed. Video bytes are unavailable; video IDs/metadata remain evidence.

When APIs do not cover a financial document, a future authorized owner export may be ingested through the shared file-upload adapter, preserving original bytes, file checksum, uploader/consent, source account, report configuration, period, currency, export timestamp and provenance. Supported shared parser formats and size limits still apply. Do not rename a CSV into a provider invoice or claim a screenshot is the original billing document.

Meta's [report-export guidance](https://developers.facebook.com/documentation/ads-commerce/marketing-api/insights/best-practices#exportreports) describes a human-readable report export endpoint outside the versioned Graph API with potentially changing output. It is not declared by this adapter. An exported Ads Manager report can support reconciliation if its settings are recorded; it does not replace an original tax invoice. No file is downloaded from a live advertiser in this phase.

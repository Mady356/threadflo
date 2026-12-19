# Agent 6 handoff

Read-only report data. No merchant screen is built here.

## Read

```ts
import { readMerchantReports } from "@/lib/provider-normalizers/report-reader";
import { REPORT_CONTRACT_VERSION, type ReportEnvelope, type ReportFilter } from "@/lib/provider-normalizers/reports";
```

`readMerchantReports(pool, businessId, { window, refreshedAt, decisions })` calls `canon.read_projection` and returns `sales`, `inventory`, `identity`, `payments`, `settlements`, and `shipping`. The reader login needs the report role and an explicit grant for the business. Empty evidence yields reports with coverage gaps.

The reader window is the fixture window 2026-11-01 to 2026-12-01. A merchant screen passes its own window into `salesByVariant` and `inventoryHealth` when the product has one. `ReportFilter` is `{ providerAccountId?: string }`.

Sample output for layout work is `lib/provider-normalizers/fixtures/golden-results.json` and `docs/architecture/provider-normalizers/evidence/report-fixtures.json`. Both are synthetic. `coverage.synthetic` must be labelled as sample data.

## Envelopes

Each report has `status`, `reviewState` (`none` or `needs_review`), `empty`, `coverage`, `missing`, `assumptions`, `currency`, `refreshedAt`, and `rows`.

| Report | metricId | Empty means |
| --- | --- | --- |
| `sales` | `shopify.sales_by_variant` | No orders in the usable projection. Do not draw zero sales. |
| `inventory` | `shopify.inventory_health` | No catalogue. Do not draw zero stock. |
| `identity` | `shopify.product_identity_review` | No duplicate SKU, shared native id, or unverified order key. |
| `payments.orders` | `shopify.order_payment_reconciliation` | No orders. A row status is never "unpaid" for missing gateway evidence. |
| `settlements` | `razorpay.settlement_discrepancies` | No settlement rows. `bankReceipt` is not a deposit. |
| `shipping` | `shiprocket.delivery`, `.courier`, `.unresolved_shipments`, `.cod_exposure`, `.shipping_cost` | No shipments. Do not draw a zero delivery rate or a confirmed COD loss. |

Payment row statuses: `verified_paid`, `verified_partially_paid`, `verified_unpaid`, `shopify_reported`, `unreconciled`, `cod`, `other_method`, `missing_payment_coverage`, `cancelled`, `overpaid`.

Coverage `providers[].state` is `active` or `revoked`. A revoked consent contributes no figure. A later consent on the same account stays visible. `latestCollectedAt` is collection time. `collectionOrderOnly` means the provider gave no update time.

## Errors

| Condition | What the caller gets |
| --- | --- |
| Empty projection | Report coverage identifies evidence that has yet to be collected. |
| `status: insufficient_evidence` | Show `missing` and `assumptions`. Hide the figure. |
| `reviewState: needs_review` | Show the row as a review item. Do not add candidate amounts into totals. |
| `currency: null` | Amounts were mixed or absent. Do not format them as one total. |
| Load error | Surface the error. Do not substitute the fixture file. |

## Display rules that still hold

Show status before the number. Format `{ minor, currency }` with the currency exponent. Do not compute margin. Shopify stock is Shopify's recorded available quantity. Gateway settlement is not money in the bank. Reviewer choices are `HumanDecision` values passed into the reader. Persisting them is Agent 2's `canon.entity_links`, which is not installed here.

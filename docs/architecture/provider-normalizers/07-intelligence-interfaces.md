# Intelligence data interfaces

Code: `lib/provider-normalizers/reports.ts`, `REPORT_CONTRACT_VERSION = "1.0.0"`. Pure functions over `DestinationState` and `ReconciliationResult`. Output is JSON-safe: amounts are `{ minor: string, currency }` and ratios are `{ numerator: string, denominator: string }`, so no client does float arithmetic on money. Fixtures for every report: [evidence/report-fixtures.json](evidence/report-fixtures.json).

## Envelope

Aligned with Agent 2's result envelope ([canonical 12](../canonical-data/12-intelligence-contracts.md)).

```ts
type ReportEnvelope<Row> = {
  contractVersion: "1.0.0";
  metricId: string; metricVersion: string;
  label: "observed_fact" | "derived_metric";
  status: "evidence_supported" | "partial" | "insufficient_evidence" | "discrepancy_found";
  coverage: {
    providers: Array<{ provider; providerAccountId; state: "active" | "revoked"; currentRecords; latestCollectedAt; collectionOrderOnly }>;
    window: { from; to } | null;
    synthetic: boolean;            // true for every fixture result. Never display as merchant fact
  };
  evidenceRefs: string[];          // Connect source version ids
  unresolvedLinkIds: string[];     // candidate links the figure did not use
  missing: string[];               // inputs that were absent, not zero
  assumptions: string[];
  method: string;                  // function and version
  currency: string | null;
  refreshedAt: string;             // computation time, not business time
  rows: Row[];
};
```

Freshness is `coverage.providers[].latestCollectedAt`. `collectionOrderOnly` counts subjects whose current state was chosen by collection order because the provider gives no update time (all Razorpay and Shiprocket subjects). Revoked accounts are listed in coverage, and their data is excluded from every figure. No envelope carries an authority policy id. Authority is unresolved for all of these, so none of them can drive an operational write.

## Reports

| Function | metricId | Rows | Needs |
| --- | --- | --- | --- |
| `salesByVariant(state, window, at)` | `shopify.sales_by_variant` | `VariantSalesRow`: variant, sku, orders, units ordered/current, gross line amount, discount, `velocityPerDay`, `rank` | Shopify orders |
| `inventoryHealth(state, recon, window, at, slowCoverDays = 180)` | `shopify.inventory_health` | `InventoryHealthRow`: available to sell, per-location available/recorded, units sold, `daysOfCover`, `coverStatus`, flags `slow_moving`, `missing_inventory`, `untracked`, `stock_conflict`, `out_of_stock` | Shopify orders + inventory |
| `orderPaymentReconciliation(state, recon, at).orders` | `shopify_razorpay.order_to_payment` | `OrderPaymentRow`: totals, verified payments, net captured, gateway and Shopify refunds, candidates, status `paid` / `partially_paid` / `overpaid` / `unpaid` / `cancelled` / `insufficient_evidence`, `refundDiscrepancy`, notes | + Razorpay, reviewed links |
| `….unmatchedPayments` | `razorpay.unmatched_payments` | payment, capture stage, amount, candidate orders | |
| `settlementDiscrepancies(state, at)` | `razorpay.settlement_discrepancy` | `SettlementRow`: reported, credits, debits, fees, expected, difference, `gatewayStatus`, `bankReceipt` (always `insufficient_evidence`) | Razorpay settlements + entries |
| `shippingReports(state, recon, at).delivery` | `shiprocket.delivery_performance` | `CourierRow` (`ALL` first): counts by outcome, `rtoRate` | Shiprocket shipments |
| `….unresolvedShipments` | `shiprocket.unresolved_shipments` | shipment, stage, courier, linked Shopify order | |
| `….codExposure` | `shiprocket.cod_exposure` | shipment, stage, COD amount, remittance `insufficient_evidence` / `not_collected` | |
| `….shippingCost` | `shiprocket.shipping_cost` | freight, COD charges, RTO charges, missing list | |

## Financial basis per report

| Report | Basis |
| --- | --- |
| Sales by variant | Shopify original line totals before discounts. The tax basis of line prices is `unknown` (shop setting not joined). Discount shown beside it, never subtracted twice |
| Order-to-payment | Shopify `current_total` (tax-inclusive charged amount) compared with Razorpay captured gross minus processed refunds, over **verified** links only |
| Settlement | Σ credit − Σ debit − Σ fee. Fee already includes GST on the fee |
| Shipping cost | Shiprocket-reported per-shipment charges. Not an invoice |

## Not provided, on purpose

- No margin, contribution or profitability. COGS authority and actual fee coverage are not established. `contributionMargin` exists in Agent 2's measures and is not called.
- No recommendation (reorder quantities and so on). That needs lead time and cost authority.
- No delivery-duration metric. Pickup time is not in the shipment dataset and Shiprocket times have no zone.

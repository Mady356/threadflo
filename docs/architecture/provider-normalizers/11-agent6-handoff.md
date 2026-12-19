# Agent 6 handoff: merchant-facing intelligence

The current read path and the corrected status names are in [persistent intelligence, Agent 6](../persistent-intelligence-pipeline/07-agent6-handoff.md). This note is the original fixture handoff.

You own the merchant UI. This branch gives you typed report data and fixtures. It has no UI.

## Import

```ts
import { salesByVariant, inventoryHealth, orderPaymentReconciliation, settlementDiscrepancies, shippingReports,
  REPORT_CONTRACT_VERSION, type ReportEnvelope } from "@/lib/provider-normalizers/reports";
import { reconcile } from "@/lib/provider-normalizers/reconciliation";
```

Report shapes: [07-intelligence-interfaces.md](07-intelligence-interfaces.md). Example output for every report: [evidence/report-fixtures.json](evidence/report-fixtures.json). Those values are synthetic. They are good for building screens and stories, and must never be shown to a merchant as their data.

## Rules for display

1. **Synthetic.** If `coverage.synthetic` is true, label the view as sample data, or do not show it.
2. **Status first.** Show `status` before the number. `insufficient_evidence` has no figure. Show it as "not enough evidence", not as zero.
3. **Missing is not zero.** Render `missing[]` and `null` amounts as unknown. Freight missing on two shipments means the total is partial, not complete.
4. **Candidates are questions.** `unresolvedLinkIds` are review items (for example "Is payment pay_G1 for order #1001 in shop A or shop B?"). Do not add candidate amounts into totals.
5. **Gateway is not bank.** Settlement `bankReceipt` is always `insufficient_evidence`. Do not say "deposited".
6. **Shopify stock is Shopify's number.** "Available in Shopify", not "in the warehouse".
7. **Freshness.** Show `coverage.providers[].latestCollectedAt`. If `collectionOrderOnly > 0`, the provider gives no update time; say the record is "latest collected", not "latest updated".
8. **Revoked accounts.** A provider with `state: "revoked"` contributes nothing. Say the data was disconnected, not that it was zero.
9. **No margin.** Do not compute profit from these reports. COGS authority and fee coverage are not established.
10. **Money.** `{ minor, currency }` strings. Format with the currency's exponent (INR 2). Do not parse to float for arithmetic.

## Suggested first screens

| Screen | Data |
| --- | --- |
| Product performance | `salesByVariant` rows + `inventoryHealth` flags |
| Stock watch | `inventoryHealth` rows with `out_of_stock`, `slow_moving`, `missing_inventory`, `stock_conflict` |
| Payments check | `orderPaymentReconciliation.orders` (status chips) + `unmatchedPayments` + review queue from `unresolvedLinkIds` |
| Settlements | `settlementDiscrepancies` (difference column, bank receipt explicitly unproven) |
| Delivery | `shippingReports.delivery` (courier table), `unresolvedShipments`, `codExposure` |

## Review decisions

A reviewer's choice becomes a `HumanDecision` (`relation`, `from`, `to`, `actorId`, `at`, `decision`) passed to `reconcile`. Persisting decisions belongs to Agent 2's `canon.entity_links` once installed. Until then, they are fixture input (`SYNTHETIC_HUMAN_DECISIONS`).

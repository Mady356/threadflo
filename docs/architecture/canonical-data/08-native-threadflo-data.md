# Native Threadflo data

A business with no external provider still uses the same interpretation and intelligence contracts. It does not get a synthetic Shopify connection.

## Provider `threadflo`

| Field | Value |
| --- | --- |
| `provider` | `threadflo` |
| `providerAccountId` | The business id |
| `connectionId` | Null. `completeIdentityKey` accepts that |
| `scope` | `account` |
| `datasetKey` | Null. The operational table name is the object type, or a dataset only when one table holds several object types |
| `externalId` | The operational row id |
| `evidenceQuality` | `threadflo_operational` |

Two businesses do not share this key, because the business id is both the tenant and the account.

## What is already the ledger

Native activity stays in the tables that already enforce it:

| Activity | Read from |
| --- | --- |
| Purchase documents and receipts | Purchase tables and `transition_purchase_invoice` |
| Inventory movements | `inventory_units` and `inventory_movements`, including `apply_stock_delta` |
| Production issue and receipt | Production job and transfer records |
| Sales | `sales_visits` and the Sales V2 order, invoice and handover records |
| Payments, returns, refunds | Sales receipt, return and refund records |
| Customers and suppliers | `customers`, `external_parties`, party-account reads |

The native projector is a read model. It emits a `NormalizedRecord` with provenance pointing at the operational row. It does not insert a second copy of the money or the stock. A repeated unchanged read refreshes freshness and does not create another sale.

## Why a read projection, not a new event bus

The operational system already has the transaction, the idempotency key and the tenant check. Adding a parallel event log would be a second ledger to reconcile. The projector reads committed rows. If a later agent needs lower-latency intelligence, it can publish a notification that a row changed. The notification is a hint to re-read. The row remains the evidence.

Durable domain events become worth a table only when a consumer must see a change that the row no longer contains. That is not required for the pilot or for a native-only business.

## Authority for a native business

With no external policy, authority for operational writes is the existing RPC, which is Threadflo acting as the system the merchant is using. A `canon` policy is still required before a native figure is treated as authority for a conflict with an external source. Until that policy exists, a report can show the native figure as an observed operational fact and must not use it to overwrite an external observation.

## Intelligence

The same metric functions accept native normalized records. A native-only business can get sales, stock and party reports from the existing `lib/intelligence/reports.ts` path, and it can get the new contracts wherever the projector has emitted a normalized record. Shopify-only metrics return `insufficient_evidence` when their inputs are missing. That is the zero-provider behaviour the verification script checks.

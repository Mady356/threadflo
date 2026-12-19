# Canonical entities

The model has three homes for an entity. They share an identity reference when a person has linked them. They are not three copies of one master.

| Home | When it exists | Authority for |
| --- | --- | --- |
| Operational row | Threadflo originated the activity, or an approved adoption wrote it | Native ledgers: stock custody, sales, purchase, production, party accounts |
| Observed entity | A source described the object and it has not been adopted | Interpretation and intelligence |
| External identity | The source address of that description | Matching and reconnection |

Creating the observed entity does not create the operational row. `linkCatalogueEntry` returns `inventoryUnitsCreated: 0`.

## What stays authoritative

These tables remain the system of record for native activity. This contract does not add a second product master, customer master or stock ledger.

| Concern | Existing table | Observed counterpart, until adoption |
| --- | --- | --- |
| Business | `businesses` | The tenant key on every `canon` row |
| Legal entity | `company_entities` | A referenced attribute, not a new master |
| Location | `inventory_locations` | `location_ref` on a quantity observation. A Shopify or Tally location is an external identity that may later link here |
| Design / product | `products` | `catalogue_product` |
| Variant | Not a table yet. Colour and size live in stock metadata. `readStockIdentity` already accepts `variant_id` | `catalogue_variant`, and the contract in [05-product-inventory-contract.md](05-product-inventory-contract.md) |
| SKU | Merchant text on a product or variant | `merchant_identifiers.kind = sku` |
| Physical unit | `inventory_units` with permanent barcode | None, until a serialized receipt creates one through the existing purchase path |
| Customer | `customers` | `party` observed entity, usually as a party key |
| Supplier | `external_parties` | `party` |
| Purchase | Purchase documents and receipts | `purchase_document` |
| Sales order / visit | `sales_visits` and the Sales V2 order model | `commerce_order` |
| Invoice | Issued sales documents | `accounting_voucher` or a commerce total, linked with `invoices` or `summarizes` |
| Payment | Sales receipts and purchase payments | `payment` |
| Refund | Sales refund records | `refund` |
| Shipment | Not an operational table | `shipment` and `tracking_event` |
| Return | `sales_returns` for native returns | `return_record` |
| Accounting entry | Bridge / Zoho push tables | `accounting_voucher` |
| Advertising | None | `ad_daily` |
| Expense | None as a general ledger | `expense` |

## One observed table

`canon.observed_entities` holds every unadopted kind. Queryable columns are the ones constraints and reports need: kind, identity, quantity kind, currency, integer amount, event time, source time, freshness, normalizer, source version. The rest of the normalized record stays in Connect and is cited by `source_version_id`.

Views such as `observed_orders` can be added later as `where kind = 'commerce_order'`. They are not required to keep the meanings apart. The kind and the quantity kind do that.

This is smaller than the audit’s list of `observed_orders`, `observed_payments`, `observed_settlements`, `observed_shipments`, `observed_returns`, `observed_vouchers`, `observed_ad_daily` and `observed_expenses`. Those names remain the kind values. Separate tables are justified only when a later agent has a constraint that does not fit this shape. Allocations already have their own table because their sum is capped. Quantity kinds are a required column, not a second inventory ledger.

## Identity, observed, operational

```text
external identity 1 ── 0..1 current observed entity
observed entity     0..1 operational row, only after an approved adoption
external identity   0..n verified same_as links to operational or canonical ids
```

An observed entity can exist with no operational row. A native operational row can exist with no external identity. A link is how they meet. `same_as` is direct: a Shopify product linked to a Threadflo product, and a Tally item linked to the same Threadflo product, does not make the Shopify product identical to the Tally item. See [06-relationships-reconciliation.md](06-relationships-reconciliation.md).

## Scenarios in one model

| Scenario | Operational ledger | Observed layer |
| --- | --- | --- |
| A. Palki, Threadflo operations plus Tally | Purchase, production, sales, serialized units | Tally vouchers and accounting quantities |
| B. Palitu, read-only pilot | Empty or unused | Shopify, Razorpay, Shiprocket, Delhivery, Meta, Tally |
| C. Threadflo only | The operational tables | A `threadflo` projection of those tables, for the same intelligence contracts |
| D. Shopify only, or Tally only | Whatever the merchant already does in Threadflo | Only the connected provider. Metrics that need the other source return `insufficient_evidence` |
| E. Overlapping providers | Unchanged | Both observations, plus links. Conflicts stay as conflicts |
| F. Spreadsheet or unsupported ERP | Unchanged | Provider `file`, evidence quality `file_import`, dataset-scoped row identity |

No scenario adds a business-specific table.

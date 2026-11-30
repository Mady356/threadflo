# Shopify mapping

Adapter `shopify.research` 0.2.0, Admin GraphQL `2026-10`. Canonical provider `shopify`. Identity scope `account` (opaque GID within the confirmed shop), except inventory quantities (see below). Normalizer version `1.0.0`. Code: `lib/provider-normalizers/shopify.ts`.

## Datasets

| Connect object type | Normalizer id | Canonical output |
| --- | --- | --- |
| `order` | `shopify.admin-graphql.order` | 1 `commerce_order`, n `commerce_line`, n `refund` |
| `product` | `shopify.admin-graphql.product` | 1 `catalogue_product`, n `catalogue_variant` (embedded variants) |
| `variant` | `shopify.admin-graphql.variant` | 1 `catalogue_variant` |
| `inventory_item` | `shopify.admin-graphql.inventory` | n `inventory_snapshot`, one per level and named quantity |
| `location` | `shopify.admin-graphql.location` | Issue `no_canonical_kind:location` (C5). Location GIDs are kept on snapshots |
| `discount` | `shopify.admin-graphql.discount` | Issue `no_canonical_kind:discount` (C5). Discount amounts are on orders and lines |
| Other datasets | none | Issue `no_normalizer_for_object_type` |

## Field-level provenance

### `commerce_order` (object type `order`)

| Canonical | Source path | Notes |
| --- | --- | --- |
| `identity.externalId` | `id` | Must equal Connect `nativeId`, otherwise `payload_id_differs_from_native_id` and nothing is emitted |
| `occurredAt` | `processedAt`, else `createdAt` | UTC only |
| `currency` | `currencyCode` | Shop currency |
| `financialBasis` | — | `tax_inclusive`. Shopify's order total is the amount charged, which already includes tax and discounts |
| `money.total` | `totalPriceSet.shopMoney` | gross |
| `money.current_total` | `currentTotalPriceSet.shopMoney` | After edits and refunds |
| `money.tax` | `totalTaxSet.shopMoney` | tax, inside the total |
| `money.shipping` | `totalShippingPriceSet.shopMoney` | |
| `money.discount_in_total` | `totalDiscountsSet.shopMoney` | Already inside the total. Never subtracted again |
| `attributes.order_name` | `name` | |
| `attributes.financial_status` | `displayFinancialStatus` | Shopify's claim, not gateway evidence |
| `attributes.fulfillment_status` | `displayFulfillmentStatus` | |
| `attributes.cancelled_at`, `cancel_reason` | `cancelledAt`, `cancelReason` | The adapter also sets source state `cancelled` |
| `attributes.payment_gateways` | `paymentGatewayNames` | JSON list |
| `attributes.lines_complete` | `lineItems.pageInfo.hasNextPage` | `false` if pages were left uncollected |
| `attributes.refund_count` | `refunds.length` | |

### `commerce_line` (object type `order_line`)

| Canonical | Source path |
| --- | --- |
| `identity.externalId` | `lineItems.nodes[].id` |
| `referencedKeys` | `order` = order id, `variant` = `variant.id`, `product` = `product.id` (all established, same shop); `sku` = `sku` (not established) |
| `quantity.ordered`, `quantity.current` | `quantity`, `currentQuantity` |
| `money.unit_price`, `original_total`, `discounted_total` | `originalUnitPriceSet`, `originalTotalSet`, `discountedTotalSet` |
| `money.discount_allocated` | Sum of `discountAllocations[].allocatedAmountSet`. An empty list is zero |
| `money.tax` | Sum of `taxLines[].priceSet` |
| `financialBasis` | `unknown`. Depends on the shop's `taxesIncluded` |
| `attributes.sku`, `title`, `variant_title` | `sku`, `title`, `variantTitle` |

### `refund` (from `order.refunds[]`)

`identity` = refund GID. `money.amount` = `totalRefundedSet` (gross, tax-inclusive). `referencedKeys.order`. `attributes.refund_source = commerce_platform`. A refund without an amount is refused by the contract (`amount_missing_not_zero`).

### `catalogue_product` and `catalogue_variant`

| Canonical | Source path |
| --- | --- |
| Product `attributes.title`, `handle`, `status`, `vendor`, `product_type` | Same names |
| Product `attributes.image_refs` | `media.nodes[]` → `[{id, type, image}]` GIDs. Alt text and URLs stay in the original |
| Product `attributes.variants_complete` | `variants.pageInfo.hasNextPage` |
| Variant `identity.externalId` | `id` |
| Variant `referencedKeys` | `product`, `inventory_item` (established); `sku` (not established) |
| Variant `attributes.sku` | `sku`. A merchant code. Never identity |
| Variant `attributes.price_decimal`, `compare_at_price_decimal` | `price`, `compareAtPrice` as source text. No currency in this payload |
| Variant `attributes.options`, `inventory_policy`, `inventory_tracked`, `barcodes` | `selectedOptions`, `inventoryPolicy`, `inventoryItem.tracked`, `barcodes` |

### `inventory_snapshot` (object type `inventory_quantity`)

| Canonical | Source path |
| --- | --- |
| `identity` | Scope `parent`, `parentKey` = `inventoryLevels.nodes[].id`, `externalId` = quantity name |
| `quantityKind` | `mapSourceQuantity("shopify", name)` (Agent 2): `on_hand`→`recorded`, `available`→`available_to_sell`, `committed`, `reserved`, `incoming`, `damaged`, `safety_stock`, `quality_control` |
| `quantity.amount` | `quantities[].quantity` |
| `occurredAt` | `inventoryLevels.nodes[].updatedAt` (the level's effective time) |
| `sourceUpdatedAt` | The inventory item's `updatedAt`, from the envelope |
| `attributes.location_ref`, `inventory_item_ref`, `sku`, `tracked` | `location.id`, `id`, `sku`, `tracked` |
| `attributes.levels_complete` | `inventoryLevels.pageInfo.hasNextPage` |
| `attributes.measurement` | `provider_app_quantity_not_physical_count` |

## Unmapped fields

Kept in the original version and reachable through `originalRef`:

- Order: `transactions` (Shopify's view of gateway transactions; Razorpay is the gateway evidence), `fulfillments`, `shippingLines`, `discountApplications` (codes are sensitive), `agreements`, `customer` (sensitive; party keys need a tenant key, C6), `presentmentCurrencyCode`, `edited` history.
- Product: `description`, `descriptionHtml`, `tags`, `metafields`, `collections`, `options`, media alt text and URLs.
- Inventory item: `unitCost` (cost evidence exists, but COGS authority has not been decided), `requiresShipping`.
- Datasets with no normalizer: `shop`, `publications`, `markets`, `collections`, `metaobjects`, `transfers`, `order_returns`, `order_fulfillments`, `order_journeys`, `drafts`, `customers`, `abandoned_checkouts`, `fulfillment_orders`.

## Pagination and partial data

| Limitation | Verified |
| --- | --- |
| Orders root pages of at most 4 | Acceptance collected 6 orders through 2 root pages (page size 4) |
| Nested line items beyond 10 | Order `#1006` has 12 lines. The adapter fetched the second page through `Shopify_orders_lineItems`, and all 12 are normalized |
| Uncollected nested pages | `lines_complete: false` and completeness `partial` (normalizer test). Sales report status becomes `partial` and lists the orders |
| Orders older than 60 days need `read_all_orders` | Adapter rule. Coverage windows must say so |
| No deletion feed; absence is not deletion | Only `deletion` events change source state |
| Available quantity is the app's number | Never labelled `physical` |

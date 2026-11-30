# Product and inventory contract

For the later product, inventory and vision agents. This branch does not migrate `inventory_units` and does not change purchase or sales RPCs.

Existing reader: `readStockIdentity` in `lib/inventory/stock-identity.ts`. It already returns `legacy_serial`, `legacy_lot` or `variant_quantity`, and it does not derive a variant from a barcode or a name.

## Domain

```text
product (design)
  attributes that apply to the design
  optional category metadata
  optional production capability
  1 ── n variant
        option values (size, colour, other)
        sku, as a merchant identifier, not unique
        variant barcode, for quantity and batch modes
        tracking_mode: serialized | quantity | batch
        1 ── n inventory rows
              serialized: inventory_units, quantity 0 or 1, permanent barcode
              quantity: one row per variant and location, integer quantity
              batch: one row per variant, location and lot code
```

External catalogue entries link to a variant through an external identity. The link does not create stock. `linkCatalogueEntry` in `lib/canonical/measures.ts` is the contract: `inventoryUnitsCreated` is 0 even when an adoption has been approved. Stock is created only by the existing receipt, transfer, production or sale paths, after a tracking mode is known.

## Tracking modes

| Mode | Today | This contract |
| --- | --- | --- |
| `serialized` | `physicalIdentityVersion = 1`, immutable barcode, exact-piece sale, return, transfer and reservation | Unchanged. `assertSerializedUnit` requires a permanent barcode and a piece quantity of 0 or 1 |
| `quantity` | Legacy lot rows, consumed by `apply_stock_delta` and Sales V2 lot reservations | The generalization of legacy lots. `trackingModeForLegacyKind("legacy_lot")` and `"variant_quantity"` both return `quantity`. Historical rows stay rows |
| `batch` | Not implemented. “Lot” today means an aggregate quantity, not a traceable batch | A mode in the contract. Do not infer it from a legacy lot. A later agent adds `lot_code` only when a merchant confirms batch tracking |

`tracking_mode` lives on the variant. A product may carry a default used when a variant is created. It does not override a variant that already has a mode.

## Serialized guarantees that stay in force

`SERIALIZED_GUARANTEES`:

- Permanent barcode identity.
- Exact-piece custody.
- Sale and return integrity.
- Stock movement history.
- Reservation.
- Transfer.
- Production handover.

Backfilling Palki variants as `serialized` is metadata. It does not rewrite historical unit rows and it does not invent piece identities for a quantity row. `transitionTrackingMode` returns `inventsPieceIdentities: false` whenever it succeeds.

## Mode transitions

`transitionTrackingMode(from, to, onHand)`:

| Condition | Result |
| --- | --- |
| `from === to` | Allowed. `changed: false` |
| `onHand !== 0` | Refused, `stock_on_hand` |
| On-hand quantity is zero | Allowed. No historical pieces are created |

A merchant who wants to move a quantity variant to serialized units does that through the existing identify-and-label flow, which already turns a counted quantity into specific barcodes. The mode flag follows that flow. It does not replace it.

Receipts must read `tracking_mode` rather than infer serialization from `item_identity_version = 3` and a piece unit. That inference is the current purchase behaviour in `076_retail_purchase_identity.sql`, and it would serialize a box of identical caps. Changing the receipt RPC is a later agent, and only after the effective function body is snapshotted. See the impact map in [13-schema-and-migration-rfc.md](13-schema-and-migration-rfc.md).

## Shopify and Tally links

| External object | Links to | Does not do |
| --- | --- | --- |
| Shopify Product | Product / design, when a person or an approved rule says so | Create a product during read-only projection |
| Shopify ProductVariant and InventoryItem | Variant | Create `inventory_units` |
| Shopify quantity name | A quantity kind, via `mapSourceQuantity` | Become physical stock |
| Tally stock item | Product or variant, as the merchant decides | Become a barcode |
| Tally closing stock | Quantity kind `accounting` | Adjust `inventory_units` |

For a read-only pilot, intelligence runs on observed catalogue identities. Threadflo product rows are unnecessary until adoption.

`mapSourceQuantity` maps Shopify `on_hand` to `recorded`, not `physical`. Shopify `available` is `available_to_sell`. Shopify `committed` stays `committed` and is not assumed to equal `reserved`. Tally closing stock is `accounting`. A warehouse count is `physical`. An unknown name is preserved and is not comparable.

## Attributes, categories, production, vision

| Topic | Contract |
| --- | --- |
| Category | Optional metadata on the product. Not a code branch and not a check constraint |
| Production | Optional capability. Null means unknown, not “no production”. Native production tables stay the operational record when the capability is on |
| Product attributes | Describe the design: material, brand, HSN. Shared by its variants |
| Variant attributes | Describe the option: size, colour, and any option the merchant adds |
| Category extensions | A named attribute schema id, for example `headwear.cap.v1` or `apparel.saree.v1`, stored as data |
| Vision | Protocols and region names are data, as the audit’s vision note already recommends. This contract does not add a component-type check and does not train a model. An image links from a catalogue variant’s external identity to stored bytes. Coverage and similarity are intelligence kinds, not stock |

Garment component checks in migration `001` and vision region checks in `105` and `107` remain as they are until the vision and product agents replace them with protocol data. This contract tells them the replacement is data, keyed by schema id, and that serialized piece identity is independent of the schema.

## Labels

Serialized units keep permanent barcodes (`UF-…` today). Quantity and batch variants use one variant barcode printed in copies. The two barcode spaces are different merchant-identifier kinds. A scan of a variant barcode decrements quantity. A scan of a permanent barcode moves that unit. The sales exact-piece checks stay on the permanent-barcode path.

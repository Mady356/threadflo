# 05 — Product and inventory generalization

## 1. Category-specific assumptions (repository search)

Counts are files containing the term (case-insensitive) in application code (`lib app components services workers bridge-*`), operational migrations, and tests (`scripts e2e`).

| Term | Code | Migrations | Tests |
|---|---|---|---|
| saree | 53 | 6 | 96 |
| lehenga | 22 | 1 | 41 |
| dupatta | 28 | 1 | 26 |
| blouse | 24 | 1 | 29 |
| kurta | 34 | 1 | 210 |
| garment | 124 | 26 | 150 |
| fabric | 107 | 9 | 86 |
| karigar | 112 | 12 | 62 |
| motif | 88 | 17 | 84 |
| embroider | 51 | 5 | 52 |
| palki (tenant name) | 34 | 2 | 67 |

Most are labels, demo seeds and vision. The ones that **constrain data or behaviour**:

| # | Assumption | Evidence | Impact on caps |
|---|---|---|---|
| A1 | Serialization chosen at receipt by document version + piece unit | `076_retail_purchase_identity.sql` (`transition_purchase_invoice` patch: `countable := physical_identity and unit in ('pc','pcs','piece','pieces')`, comment "New garment receipts are serialized") | A cap business receiving 500 identical caps in `pcs` on a v3 document gets **500 serialized rows with 500 barcodes**. Lot behaviour requires a different unit or an older document version — an accidental switch. |
| A2 | Variant = colour/size in stock metadata; "variants" = sibling designs | `inventory_units.metadata.pieceColour/pieceSize`; `056:71-74`; `receipt-partitions.ts` | Caps with colour × size (S/M, adjustable) need SKU-level stock, reorder and Shopify mapping per variant. |
| A3 | Tenant-specific columns | `products.palki_sku`, `products.advayam_design_ref` (`004`) | Harmless but must not be reused for other tenants; move to `external_identities`/metadata. |
| A4 | Garment component vocabulary in CHECK | `product_components.component_type in ('body','border','pallu','blouse','dupatta','lehenga','chunni','sleeve','neckline')` (`001:52`) | Blocks cap components (crown, visor, closure) if components are used. |
| A5 | Vision views/regions in CHECK | `105:34,95` (`overview, body_detail, border_detail, pallu_detail, motif_detail`), `107:14` (`body, border, pallu, motif`) | See [06](06-vision-generalization.md). |
| A6 | `clothing_profiles` capture profiles | migration `030_smart_capture_v2.sql` | Rename-free extension: add category profiles. |
| A7 | Production always present; karigar terminology | `ModuleNavigation.tsx:6-11`; `insights.ts` "Overdue karigar work" | Online-only retailers see an irrelevant module. |
| A8 | Payment modes fixed for walk-in | `068:9` | Online orders (prepaid gateway, COD) are not representable as `sales_receipts`. |
| A9 | Fulfilment = physical handover | `sales_handovers`, held delivery | No courier shipments. |
| A10 | Pricing GST-inclusive retail rate per design/stock | `056` price read (`gst_inclusive_retail_rate`, "Stock-specific selling rates") | Works for caps; Shopify price per variant needs variant-level price. |
| A11 | Tax: HSN/GST per item tax profile | `item_tax_profiles`, `087_reviewed_gst.sql` | Category-independent mechanism; caps have their own HSN — data, not code. |
| A12 | Labels: permanent piece barcodes `UF-<uuid>` | `076`; `components/threadflo/PermanentLabels.tsx`; `app/print/barcode-labels/[id]` | Quantity SKUs need SKU barcode labels (print N copies of one code), not per-piece labels. |

## 2. Tracking modes

| Mode | Supported today? | How |
|---|---|---|
| Serialized | **Yes**, strong guarantees | `physicalIdentityVersion=1`, immutable barcode/product trigger, unique live barcode index, exact-piece sale/return/transfer checks (`lib/server/sales-workspace.ts:506`, `lib/production/transfers.ts:201`) |
| Quantity | **Yes, as "legacy lot"** | quantity rows consumed FIFO by `apply_stock_delta` (`015`) and by Sales lot paths (`20261124214554_sales_v2_source_lot_reservations.sql`) |
| Batch | **No** | no lot code/expiry; "lot" today means an aggregate row, not a traceable batch |

## 3. Proposed domain model

```
products (design)  1 ── N  product_variants (option_values, sku, barcode, price, tracking_mode, status)
product_variants   1 ── N  inventory_units (variant_id nullable; legacy rows null)
inventory_units:   serialized row (qty 0/1, permanent barcode)  |  quantity row (qty n)  |  batch row (qty n, lot_code)
external_identities: shopify.product → products; shopify.productVariant/inventoryItem → product_variants; tally.stockitem → product or variant (business decision)
```

- `tracking_mode in ('serialized','quantity','batch')` on **variant**, defaulting from a product-level default. Changing mode with stock on hand is forbidden (must zero or convert with an audited movement).
- The receipt decision in A1 becomes `tracking_mode = 'serialized'` instead of `item_identity_version = 3 and unit is pcs`. **Existing Palki behaviour is preserved by backfilling Palki variants/products as `serialized`** for current garment categories and leaving historical rows untouched (`readStockIdentity` already maps legacy rows).
- Barcode: serialized = per-unit permanent barcode (unchanged); quantity/batch = variant barcode (EAN/UPC or business code), printed in copies.
- Batch is **DEFER** unless Palitu answers that caps are tracked by production lot (Q-INV-4 in [10](10-palitu-business-requirements.md)).

### 3.1 Shopify mapping
- Shopify Product ↔ `products` (design); Shopify ProductVariant / InventoryItem ↔ `product_variants`. Mapped through `external_identities`, **not** a second product master.
- For the read-only pilot, **no Threadflo product rows are needed at all**: Intelligence can run on `observed_*` keyed by Shopify variant ids. Creating Threadflo products from Shopify is adoption (Layer 7) and waits for D-07.

## 4. Impact by workflow

| Workflow | Change for quantity/batch | Serialized guarantee kept by |
|---|---|---|
| Receiving | create one row per (variant, location, lot) with qty; no per-unit barcodes | mode check in `transition_purchase_invoice` |
| Transfers | quantity split/move via movement pairs (already in `apply_stock_delta` move semantics) | existing exact-piece transfer path |
| Reservations | quantity reservations per variant/location (Sales V2 lot reservations exist) | unchanged |
| Checkout | scan variant barcode → qty; lot pick FIFO or chosen batch | `sales-workspace.ts:506` check unchanged |
| Production | outputs may be quantity rows (already possible: `workspace.ts:827`) | unchanged |
| Returns | return to variant quantity row; batch if known | exact-piece returns unchanged |
| Stock counts | count by variant/location; variance → adjustment movement | per-piece scan unchanged |
| Opening inventory | quantity opening by variant (fits deferred branch after authority) | unchanged |
| Shopify sync | read-only first; two-way inventory push is P2 and needs `inventory_quantity` authority = Threadflo | n/a |
| Accounting exports | Tally stock item per variant or per design — **business decision** | unchanged |
| Label printing | SKU labels with copy count | permanent labels unchanged |

## 5. Business configuration (capability profile)

Use the existing (unused) `business_settings` key/value table rather than a new mechanism: one key `capability_profile` with
`{ production: bool, physical_retail: bool, online_channels: [..], external_fulfilment: bool, tracking_default: 'serialized'|'quantity', categories: [..] }`. Navigation (`ModuleNavigation.tsx`) and insight rules read it. `feature_flags` (unused) can be removed or left; do not build both. No V3 screen is redesigned — modules are hidden, not altered.

## 6. Migration implications
- Additive: `product_variants`, `inventory_units.variant_id` (nullable FK), `inventory_units.lot_code` (when batch approved), `tracking_mode`.
- Core RPCs patched by string replacement (F-017) must first have their **effective bodies extracted** from a fresh 207-migration install and committed as a reference snapshot; changes then go through `create or replace` of the full body with the existing replay/regression suites.
- Do not touch serialized rows. Backfill is metadata-only for Palki.
- Priority: **P2**. Not required for the read-only Palitu pilot.

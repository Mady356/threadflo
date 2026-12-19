# Inventory and variant infrastructure (Thread 2, P0)

Continues PR #102 (colourway stock ownership, migration `20261211100000`). Everything here ran on the local stack
or on throwaway databases with synthetic businesses. No hosted database, merchant data or deployment was touched.

## A. Variant identity

| Concept | Where it lives | Stable id |
| --- | --- | --- |
| Design | `products` row with no `parent_product_id` | product id |
| Variant (colourway, colour x size) | child `products` row, `metadata.colour`, `metadata.size` | product id. Renaming the colour or title changes nothing downstream. |
| Individual piece | `inventory_units` row with `metadata.physicalIdentityVersion = 1` | unit id and permanent `UF-<uuid>` barcode. They never change, including on reassignment and rollback. |
| Quantity stock | `inventory_units` row without a piece barcode | unit id. The variant is identified by `product_id`. |

The variant id is carried as `product_id` through purchase receipt (`commit_purchase_inward`,
`purchase_receive_remaining`), stock units, `inventory_movements`, transfers, job issue and receive, Sales,
customer returns, supplier returns (`commit_safe_purchase_return`) and order reservations. Each unit routed from a
design also keeps `metadata.designId`. Design-level figures are the sum of the design's colourways.

The variant rule, `colourway_variant_for(design, colour, size)`:
- It compares colours and sizes after lower-casing, trimming and collapsing spaces.
- If exactly one colourway matches both colour and size, it is used.
- Otherwise, if no colourway matches the size but exactly one colourway has that colour and no size, that one is used.

Anything else is never guessed. The stock stays on the design with `metadata.colourwayReview`, so a person can assign it. That covers:
- a blank colour
- a colour with no colourway
- an archived colourway
- a duplicate colour label
- a missing size when several sizes exist

Historical records keep their ids. Old pieces that re-enter stock on a design (for example, a return of a sale made before the change) follow the same rule.

## B. Inventory reconciliation

**Fixed in `supabase/migrations/20261212090000_variant_inventory_reconciliation.sql`**

- **Later receipts on a partly received purchase.** `purchase_receive_remaining` put the stock on the colourway but recorded the movement against the design. The units and the inward movement now both go to the colourway.
- **Routing on re-entry.** When the routing trigger moves a unit from a design to its colourway, the movement written in the same transaction follows it.
- **Paired reassignment movements.** `reassign_colourway_stock` now writes a design-side outflow alongside each colourway inflow. A one-time correction pairs earlier reassignments.
- **Supplier returns.** These had stopped finding colourway stock ("No verified eligible items remain").
  - `commit_safe_purchase_return` now takes the purchase line's colourway stock and records one return movement per colourway.
  - The Purchase return screen (`app/api/purchase-invoices/reversal/route.ts`) now lists colourway stock under its purchase line.
  - Checked in the app: 8 Olive and 6 Rust became eligible, and returning 1 Rust left 5 in stock with the movement on Rust.
- **Damaged customer returns on the legacy path.** The legacy product-level customer return (`commit_sales_return`) recorded a damaged return but put the piece back on sale. It is now held on hand as `damaged`, which matches the Sales visit return. Resellable returns are unchanged.

**What the suite covers**

`scripts/integration/variant-inventory-reconciliation.ts`: 15 of 15 steps pass. Evidence: `evidence/reconciliation.json`.

Each run creates a fresh synthetic business and calls the same database commands the screens call. After every step it checks three things:
- on-hand units (in stock, damaged or reserved) equal the signed movements, per product and location;
- no sellable stock is left on a design, except records marked for review;
- the sellable quantity of each colourway matches a hand-worked expected value.

The steps are:
- partial receipt, then the remainder on another date
- supplier return of one colour
- transfer between locations
- sale
- damaged return, then resellable return
- exchange
- karigar issue and receipt
- order reservation and cancellation
- two counters racing for the last unit (exactly one succeeds)
- colour x size receipt with an ambiguous piece held for review
- renamed and archived colourways
- an old barcoded piece re-entering stock

**Rerun of the phone walkthrough**

`scripts/integration/palitu-merchant-day.cjs`, day phase, with both migrations applied: 31 of 31 pass. Evidence: `evidence/merchant-day-rerun.json`. Its business reconciles for every product.

## C. Migration safety

**Read-only preview: `scripts/inventory/colourway-reassignment-preview.ts`**

```
node --import tsx scripts/inventory/colourway-reassignment-preview.ts "$DATABASE_URL" [--group <uuid>] [--json out.json]
```

How it runs:
- It is one SELECT inside `begin transaction read only`, and the transaction is rolled back.
- It uses none of the new functions, so it can run on production before the migrations.

What it shows:
- the businesses affected
- each design and variant affected
- quantity and inventory value (cost price x quantity) before and after
- the records that need review, with the reason for each
- how many barcoded pieces keep their barcode

**Rollback: `scripts/inventory/colourway-rollback.sql`**

It runs as one transaction:
1. Every unit that was reassigned goes back to its design, with paired movements. Ids and barcodes are unchanged.
2. The functions are restored to their definitions from before `20261211100000`.
3. The new triggers and functions are dropped.

Stock received directly on a colourway after the change stays on that colourway.

**Proof: `scripts/integration/colourway-migration-safety.ts`**

This runs only on a database named `threadflo_*` on loopback. It used a full copy of the local stack. All 6 stages pass:
1. Roll the copy back.
2. Add old-style stock (pieces and quantity rows, damaged, reserved, no colour, unmatched, archived, duplicate label, missing size).
3. Preview, then apply both migrations. The result must match the preview exactly.
4. Apply again. Nothing changes, and no movements are added.
5. Roll back. Every unit returns with the same barcode, and the old functions are back.
6. Apply again. The same units move to the same colourways.

At every stage, no other business's reconciliation changed. This run found a pairing bug in the one-time correction when the migrations were reapplied after a rollback; it is fixed.

Evidence: `evidence/migration-safety.json`.

## D. Shopify compatibility

`lib/provider-normalizers/variant-mapping.ts`, with the synthetic fixture `lib/provider-normalizers/fixtures/apparel-variants.ts`.
Tests: `scripts/provider-normalizers/shopify-variant-mapping-tests.mts`, 17 of 17 pass. Evidence: `evidence/shopify-variant-mapping.json`.

The tests go through the real `shopify.research` adapter, the Connect simulator, the normalizer and the projection worker.

**Mapping**

A Shopify variant (its GID within one shop) is proposed for a Threadflo variant only when all available signals agree on exactly one active colourway:
- the design name
- the Color/Colour and Size options
- the SKU, when both sides have one and it is unique on both sides

Following the existing rule that merchant SKUs and names are hints, not identity, nothing is attributed until the owner confirms. Covered cases:
- confirm and reject
- rename (the mapping holds the id)
- archive (attribution stops)
- duplicate colour labels (ambiguous until the owner picks one)
- Shopify-only products (unattributed)

**Orders**

Shopify units are attributed per Threadflo variant and summed per design. Repeated collection, Connect redelivery and worker restarts add no units. A refund lowers only that variant's current units, and an older version of the order arriving late does not restore them.

**Stock authority**

This uses the existing `lib/canonical/authority.ts` policies (`inventory`, with productRef = Threadflo variant id and locationId = Threadflo location). Covered setups:
- Threadflo alone
- Threadflo owns stock, and the Shopify difference is listed for review
- Shopify owns stock
- mixed by location
- Shopify disconnected, with and without an approved fallback
- two equal owners disagreeing (nothing is shown)
- Shopify reporting conflicting quantities (Shopify's value is not used)

Threadflo never writes to Shopify here and never turns a Shopify quantity into a Threadflo movement.

## Not covered here

- The migration-chain test (`scripts/integration-migration-chain-tests.ts`) is blocked in this container because `initdb` is not installed. The full-schema copy in C stands in for it.
- Shopify mapping is library and test level. It needs a screen for the owner to confirm proposals and a stored table for decisions. Both are product decisions and were not built.
- A real phone and real merchant data have not been used. Everything above is local and synthetic.

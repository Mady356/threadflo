# Palitu merchant day (synthetic cap seller)

A repeatable, credential-free acceptance run of one ordinary trading day on the merchant candidate
(`codex/merchant-pilot-closure` at `568c5b5c`). The business, people, supplier, GSTINs and products are fictional.
Every run registers a new merchant on a disposable local Supabase stack. No apps are connected.

## The day, and what we expect by hand

| Step | Action | Olive on hand | Rust on hand |
| --- | --- | --- | --- |
| 1 | Import a supplier, the Trail Cap design and two colourways (Olive, Rust) at ₹499 | 0 | 0 |
| 2 | Receive purchase SHM-0001: 10 Olive and 6 Rust at ₹200 + 5% GST (₹3,360) | 10 | 6 |
| 3 | Sell 3 Olive at ₹499, cash (₹1,497) | 7 | 6 |
| 4 | Return 1 Olive, saleable, cash refund (₹499) | 8 | 6 |
| 5 | Sign out, sign back in on a fresh browser | 8 | 6 |

Net sales: 2 caps, ₹998. The catalogue export should contain three records (one design, two colourways).

## Colourway stock and price (fix on this branch, 11 Dec 2026)

Approved direction: each sellable colourway owns its stock, and the design shows the sum of its colourways. Designs
without colourways keep the piece-by-piece barcode workflow.

**Where identity was lost.** Purchase receipt (`commit_purchase_inward`) wrote every colour partition onto the
**design** product and kept the colour only as a text label on the unit (`pieceColour`). Sales colourway cards and
Items "By variant" read stock by product, so the colourways showed Out of stock and 0 pcs while the design sheet showed
8 / 6. Price was lost at the same place: a received unit has no `selling_price`, and Sales treated "receipt without a
price" as "price pending", ignoring the ₹499 configured on the design and colourways.

**What changed**

| Layer | Change |
| --- | --- |
| Database (`supabase/migrations/20261211100000_colourway_stock_ownership.sql`) | A receipt partition whose colour (and size) names exactly one active colourway of the design is recorded on that colourway. A family with no barcoded history is received as quantity rows; one that already has barcoded pieces keeps permanent `UF-` pieces, now on the colourway. `metadata.tracking_mode` on the design can force either. A one-time backfill moves in-stock design rows with an unambiguous colour to their colourway, with an `adjustment` movement (`colourway_reassignment`) and `colourwayReassignedFrom` on the unit. Blank, unmatched or ambiguous labels stay on the design marked `colourwayReview`. A trigger applies the same rule when stock re-enters the shelf on a design (a pre-fix sale returned later). Barcodes never change. The sale price check accepts the catalogue fallback below when the receipt has no preset. |
| Price (`lib/threadflo/sales-pricing.ts` and its callers) | Receipt preset, then the colourway's own configured price (Item Master, record, price column), then the design's. Used by the Sales catalogue, the exact-piece picker, the confirm check and the local catalogue. Deliberate manager overrides and issued invoices are untouched. Returns keep the price on the original sale line. |
| Sales | Colourway cards show their own stock and price. The design card shows the sum of its colourways, and its sheet shows the per-colourway breakdown. Its add button opens the colourway choice instead of adding the design itself. |
| Items | The design's Stock & movements shows the colourway total, each colourway, and a "Not assigned to a variant" line when stock is still on the design for review. |

**Double counting.** A unit has one `product_id`. After the fix, the design total is computed only from its
colourways' rows, and the design's own sellable rows are shown separately for review, never added to the total. The
legacy run proves it: after a pre-fix return and a new receipt, the design holds 0 sellable rows and every surface
reads 9 + 10 = 19.

## Acceptance results

### New day after the fix (`evidence/colourway-fix/day`, production build, 31 of 31 steps)

| Surface after a fresh sign-in | Olive | Rust | Total |
| --- | --- | --- | --- |
| Hand calculation: received 10 / 6, sold 3 Olive, returned 1 Olive | 8 | 6 | 14 |
| Ledger (units owned by each colourway) | 8 | 6 | 14 |
| Movements on each colourway: inward − sale + return | 10 − 3 + 1 = 8 | 6 | 14 |
| Sales colourway card (sheet count) | 8 | 6 | — |
| Sales design detail | 8 | 6 | 14 |
| Items → Stock & movements | 8 | 6 | 14 |

* Staff add Olive from the **Trail Cap Olive** card and checkout shows `3 × ₹499` without typing a price. Invoice
  ₹1,497, refund ₹499 (the catalogue was raised to ₹549 before the return, and the refund stayed ₹499), net ₹998.
  Picking each colourway again after sign-in shows ₹499.
* **Variant price:** Ridge Cap design ₹599, Sand with its own ₹649, Slate with none. Checkout: Sand ₹649, Slate ₹599.
* **Piece-tracked:** Field Beanie (no colourways), 2 Charcoal pieces with `UF-` barcodes on the design. One is found by
  typing its barcode in the Sales scanner, sold at ₹349 and returned saleable. The same barcode is back on the shelf
  on the design.
* The catalogue price change between sale and return is applied in the database (labelled `database`). Everything
  else a merchant does is in the UI.

### Record created before the fix (`evidence/colourway-fix/legacy-*`)

1. `legacy-before`: the **previous** script (c3bf2e8f) on the **pre-fix** app and database. It passes its 20 steps while
   the colourway cards say Out of stock (findings F1, F1b, F2).
2. `audit-before`: the **new** audit on the same merchant, still pre-fix. It **fails**:
   "Trail Cap Olive: the colourway card says "Out of stock" while its ledger has 8 sellable units" (Rust: 6), and
   Items/Sales colourway counts are 0.
3. Apply the migration (backfill moves the merchant's 14 in-stock pieces; 0 need review). Start the fixed app.
4. `legacy-after`: the same merchant reads 8 Olive, 6 Rust, 14 total on every surface. A second Olive sold before
   the fix is returned and lands on Olive. A new receipt of 4 Rust lands on Rust. Every surface then reads 9 Olive,
   10 Rust, 19 total, and the design holds no sellable rows.

Before and after screenshots of the same colourways:

| | Before (pre-fix app) | After (fix + backfill) |
| --- | --- | --- |
| Sales colourway cards | [before](evidence/colourway-fix/audit-before/before-sales-colourway-cards.png) | [after](evidence/colourway-fix/legacy-after/legacy-after-sales-colourway-cards.png) |
| Sales design detail | [before](evidence/colourway-fix/audit-before/before-sales-design-detail.png) | [after](evidence/colourway-fix/legacy-after/legacy-after-sales-design-detail.png) |
| Items by variant | [before](evidence/colourway-fix/audit-before/before-items-by-variant.png) | [after](evidence/colourway-fix/legacy-after/legacy-after-items-by-variant.png) |

### Known limits

* `purchase_receive_remaining` (receiving the rest of a part-received purchase later) still writes its movement row
  against the design; the trigger moves the units themselves to the colourway.
* A design whose colourways differ only by size needs the size recorded on the receipt partition; otherwise the
  receipt stays on the design marked for review.
* Unassigned design stock is shown in Items for review but is not sold from the design card.
* Not exercised: a real phone camera scan (the barcode was typed into the scanner), printed labels, real merchant
  data, the hosted database. The migration has only been applied to the disposable local database.

## Coverage: UI or the screen's endpoint

The script labels every step. Registration, every import, the purchase, the sale, the return, sign-out, sign-in,
the Sales, Items and invoice reads, and the export are driven in Chromium at 390 × 844. Two setup forms are posted to
their own endpoints: Business details (GST registration) and the item tax review. The database is read only to
check the results, and once to raise the catalogue price between the sale and the return. A barcode is typed into
the Sales scanner; a phone camera scan and printing were not exercised.

## Shopify order replay (where the branches meet and diverge)

`scripts/provider-normalizers/shopify-replay-tests.mts` uses the existing synthetic provider fixtures. It replays
Shopify orders in five ways: unchanged re-collection, Connect re-delivery, a worker restart that lost its
acknowledgements, an older order edit arriving late, and the same native order id in a second shop. On the candidate
and on the intelligence stack (`codex/product-stock-agent-v3` `625e7d1f`, `codex/cash-reconciliation-agent-v2`
`aee4c1d7`), sales by variant and the Product & Stock agent's connected sales stay at 3 / 1 / 2 units.
**A replay doesn't count a sale twice.**

The two models meet at one place and diverge right after it:

* **Candidate.** Shopify orders are external evidence only. Nothing creates a Threadflo sale or moves Threadflo
  stock (`lib/provider-normalizers/shopify.ts`). In the merchant day, an online sale leaves Threadflo stock unchanged
  unless staff also record it.
* **Intelligence stack.** A Product & Stock policy maps **one Threadflo product** to **one Shopify variant** at one
  location, and chooses exactly one authority each for stock and sales (`product_stock_policies`). Authority is
  exclusive, so a sale isn't summed from both systems. There is also no cross-system key, so a cap sold online and
  recorded again at the counter would be counted once under whichever authority is chosen, and missed under the other.
* **Divergence point.** For a colour-variant cap, Shopify sells colourways as variants. Before the colourway fix the
  candidate kept the colour on pieces of the design (F1), so the colourway records that would match Shopify held zero
  Threadflo stock. With the fix, each colourway owns its stock and can map one-to-one to a Shopify variant. This
  comes from reading the code and policy schema. The agent's database read was not executed against the
  merchant-day data.

## Run it

```sh
# 1. Disposable Supabase (uses the release harness config; Docker Hub images)
SUPABASE_INTERNAL_IMAGE_REGISTRY=docker.io npx supabase@2.72.7 start --exclude realtime,imgproxy,postgres-meta,studio,edge-runtime,logflare,vector,supavisor
npx supabase@2.72.7 status -o json > local-status.json   # site_url http://127.0.0.1:3271, email confirmations on
# 2. App on 127.0.0.1:3271 (build + start, or dev)
node scripts/integration/real-auth-server.mjs 3271 local-status.json build
node scripts/integration/real-auth-server.mjs 3271 local-status.json start &
# 3. The day (about 25 s in production mode) and the replay check (no stack needed)
node --import tsx scripts/integration/palitu-merchant-day.cjs local-status.json evidence/merchant-day
node --import tsx scripts/provider-normalizers/shopify-replay-tests.mts
# 4. Audit or continue an existing merchant (used for the pre-fix record)
MERCHANT_DAY_PHASE=audit  MERCHANT_DAY_OWNER=evidence/old/owner.private.json node --import tsx scripts/integration/palitu-merchant-day.cjs local-status.json evidence/audit
MERCHANT_DAY_PHASE=legacy MERCHANT_DAY_OWNER=evidence/old/owner.private.json node --import tsx scripts/integration/palitu-merchant-day.cjs local-status.json evidence/legacy
```

The script exits non-zero when a step fails or a defect is detected. Findings are written to `results.json`.
`*.private.json` files hold the run's local login and must not be committed.

## Evidence

* [`evidence/candidate-568c5b5c`](evidence/candidate-568c5b5c/results.json): the unmodified candidate. D1 is
  detected, and the day stops at the purchase with D2 ([screenshot](evidence/candidate-568c5b5c/03-purchase-blocked.png)).
* [`evidence/fixed`](evidence/fixed/results.json): this branch in production mode. All 20 steps complete, with zero
  page errors. Screenshots 01–13 and the exported CSV are included.
* `evidence/shopify-replay-*.log`: the replay results on the candidate and on the intelligence stack.
* [`evidence/colourway-fix`](evidence/colourway-fix): the colourway stock and price fix: `day`, `legacy-before`,
  `audit-before` and `legacy-after`, each with `results.json`, its log and screenshots.

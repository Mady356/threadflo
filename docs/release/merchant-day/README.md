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

## What each screen showed after signing back in

| Surface | Olive | Rust | Matches? |
| --- | --- | --- | --- |
| Hand calculation | 8 | 6 | — |
| Database (in-stock pieces) | 8 | 6 | Yes |
| Sales → Trail Cap product sheet, per colour | 8 | 6 | Yes |
| Sales → "Trail Cap Olive" / "Trail Cap Rust" cards | Out of stock | Out of stock | **No** (F1) |
| Items → Trail Cap → Stock & movements, by variant | 0 pcs | 0 pcs | **No** (F1) |
| Sales invoices list | 3 pcs · Settled · ₹1,497 | — | Partly. The return appears only inside the invoice (F4) |
| Invoice detail | ₹1,497 billed, Returned value ₹499 | — | Yes |
| Products to CSV export | no quantity column | no quantity column | Can't compare. Out of scope by design (F3) |

## Findings

| ID | Severity | What a merchant sees | Status |
| --- | --- | --- | --- |
| D1 | Blocks setup | After reviewing a CSV and pressing **Back to settings** without confirming, the file picker disappears for every list (items, suppliers, customers). The only way forward is to confirm the file they abandoned. | **Fixed** on this branch. Leaving a review that was never confirmed releases the picker. Interrupted or partly confirmed imports still keep **Check previous import**. |
| D2 | Blocks receiving | **Purchase → Enter manually → Add invoice item → choose a saved item** always fails with "Could not verify invoice designs". The picker drops the item's supplier article, and exact matching then rejects the selected design. The line even reads "Supplier article CAP-TRAIL", but that value is the business code. | **Fixed** on this branch. The selected item carries its saved supplier article. |
| F1 | High (pilot decision) | Purchase records colours as pieces of the **design**. The imported colourway variants (`CAP-TRAIL-OLV`, `CAP-TRAIL-RST`) never receive stock. Sales shows them as Out of stock, and Items shows 0 pcs per variant, while 14 caps are on the shelf. | Founder decision, not changed: either receive against variants, or stop importing colourways as separate sellable records. |
| F2 | Medium | The design's imported ₹499 price is not applied to received pieces. Every sale shows "Price pending", and staff must type the price at checkout. | Founder decision. Changing it alters how prices are recorded. |
| F3 | Info | The catalogue export carries no stock. This is the documented contract. Stock can't be checked from the export. | Documented |
| F4 | Low | The invoice list doesn't show the return. | Not changed |
| Setup | Info | Purchase needs business GST details and an approved item tax review first. A manual purchase from a supplier without a GSTIN, with GST above 0%, can only set CGST+SGST or IGST from a sheet that its own tax-review prompt hides. Entering the buyer GSTIN works around it. | Recorded. Not changed because it is a GST workflow. |

## Coverage: UI or the screen's endpoint

The script labels every step. Registration, every import, the purchase, the sale, the return, sign-out, sign-in,
the Sales, Items and invoice reads, and the export are driven in Chromium at 390 × 844. Two setup forms are posted to
their own endpoints: Business details (GST registration) and the item tax review. The database is read only to
check the results. Physical barcode scanning and printing were not exercised.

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
* **Divergence point.** For a colour-variant cap, Shopify sells colourways as variants. The candidate keeps the colour
  on pieces of the design (F1). The design can map to only one Shopify colourway, and the colourway records that
  would match Shopify hold zero Threadflo stock. This conclusion comes from reading the code and policy schema. The
  agent's database read was not executed against the merchant-day data.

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
```

The script exits non-zero when a step fails or a defect is detected. Findings are written to `results.json`.
`*.private.json` files hold the run's local login and must not be committed.

## Evidence

* [`evidence/candidate-568c5b5c`](evidence/candidate-568c5b5c/results.json): the unmodified candidate. D1 is
  detected, and the day stops at the purchase with D2 ([screenshot](evidence/candidate-568c5b5c/03-purchase-blocked.png)).
* [`evidence/fixed`](evidence/fixed/results.json): this branch in production mode. All 20 steps complete, with zero
  page errors. Screenshots 01–13 and the exported CSV are included.
* `evidence/shopify-replay-*.log`: the replay results on the candidate and on the intelligence stack.

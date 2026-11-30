# Product and operations generalization

Branch `feature/product-operations-generalization`, based on the reviewed canonical checkpoint `2aae4e0d995a3ad1bda7c4bfebb8b8220aafac32` (PR #56 head, verified before branching). One application: Palki's approved V3 behaviour is unchanged, and the same model supports a quantity business such as Palitu.

Nothing here is merged, deployed or applied to a hosted project. No real merchant data was read. The two schema/RPC migrations are **proposed** files, outside `supabase/migrations`, and need founder approval and coordinated migration ids.

| Area | Status |
| --- | --- |
| Effective-body snapshot of 25 inventory functions | Done, with a drift check |
| Variants, tracking mode, attribute schema id (P01) | Proposed, tested on throwaway clusters |
| Receipt and stock-delta bodies (P02) | Proposed, generated from the snapshot, tested |
| Capability profile | Implemented in code, not wired to screens |
| Category attribute schemas | Implemented as data |
| Digital PDF invoices | Implemented in the existing worker; live in code on this branch |
| UI changes | Listed for founder review, none made |

## 1. Existing functionality reused

| Need | Reused |
| --- | --- |
| Tracking modes, transitions, serialized guarantees | `lib/canonical/measures.ts` (Agent 2). Not redefined. The SQL guards apply the same rule as `transitionTrackingMode` |
| Legacy row reading | `readStockIdentity` already returns `variant_quantity` when `variant_id` is set |
| Quantity stock | Existing quantity rows ("legacy lots"), `apply_stock_delta`, Sales V2 source-lot reservations. No new stock table |
| Serialized stock | `physicalIdentityVersion = 1`, `UF-` barcodes, `guard_retail_piece`, exact-piece Sales paths. Untouched |
| Capability storage | The existing, unused `business_settings` key/value table (key `capability_profile`). No new table and no use of `feature_flags` |
| Invoice upload | Purchase already accepts one PDF or up to eight photos (`PurchaseCamera`, `invoiceFiles`, `invoice-ingestion`). Verified, unchanged |
| Invoice processing | The durable capture job, `executeInvoice` checkpointing, `inspectCapturePDF`, `documentExtractionService`, contract `purchase_invoice_compact_v2`, `invoiceToPurchaseFields`, the review form and holds |
| Duplicates | `duplicate_supplier_invoice` in `transition_purchase_invoice` plus migration 051's keep-both/replace resolution |
| Test databases | `scripts/vision-real-schema-harness.ts` throwaway PostgreSQL 17 with the full 207-migration chain |

## 2. Product and variant architecture

```
products (design, supplier-scoped as today)
  category, attribute_schema_id (e.g. apparel.saree.v1, headwear.cap.v1), tracking_mode_default
  1 ── n product_variants (sellable)
        sku           merchant identifier, NOT unique
        barcode       variant barcode for quantity stock, unique among live variants, never UF-
        option_values size / colour / any merchant option; unique per product among live variants
        attributes    variant-level attribute values
        tracking_mode serialized | quantity | batch
        1 ── n inventory_units (variant_id, nullable)
              serialized: one row per piece, qty 0/1, permanent UF- barcode
              quantity:   one row per (variant, location, receipt partition), qty n
```

- Product = design identity. Supplier-scoped designs stay separate product rows; variants never merge designs.
- External catalogue identity stays in canonical `external_identities` → variant. Linking does not create stock (`linkCatalogueEntry`), and nothing here creates products from a catalogue.
- Optional individual physical units: only serialized variants (or legacy v3 garment receipts) get piece rows.
- Location: unchanged `inventory_locations`; quantity rows are per location.
- Category: `products.category` (existing) and `attribute_schema_id` (data, no per-category tables or checks).
- A product with no variants behaves exactly as today. Single-variant products are allowed but not assumed.

## 3. Inventory tracking rules

Decision at receipt (`receipt_tracking_mode`, P02):

1. Line has a variant → that variant's mode (share-locked, must belong to the product and business, active).
2. No variant, product has live variants → refused `variant_required`.
3. No variant → `products.tracking_mode_default` if set.
4. Otherwise the **legacy inference, unchanged**: `item_identity_version = 3` and a piece unit → serialized (initial receipt); piece unit → serialized (later receipt).
5. `batch` → refused `batch_tracking_not_enabled` (contract mode only; no `lot_code` until a merchant demonstrates batch tracking).
6. Serialized with a non-piece unit → refused `serialized_requires_piece_unit`.

Guards (P01):

| Rule | Error |
| --- | --- |
| Mode change with stock on hand (variant or product default) | `tracking_mode_stock_on_hand` |
| Archive a variant with stock | `variant_stock_on_hand` |
| Variant moved to another product / tenant | `immutable_variant_product`, `variant_product_outside_business` |
| Stock row linked to another product's variant | `variant_outside_product` |
| Variant link changed once set | `immutable_variant_link` |
| New on-hand stock without a variant on a product that has live variants | `variant_scope_required` (all insert paths, including older ones) |
| `apply_stock_delta` consuming or merging across variants | `variant_scope_required` (P02) |

"On hand" = quantity > 0 and status not sold, returned, written off or archived.

Quantity rows created by splits keep the variant: `insert ... select row.*` copies (Sales V2, Production) carry the appended column automatically; `apply_stock_delta` and `commit_safe_purchase_return` now copy it explicitly.

## 4. Business capability configuration

`lib/business/capability-profile.ts`, stored in `business_settings` under `capability_profile`:

```json
{ "version": 1, "capabilities": { "production": false, "ecommerce": true }, "trackingDefault": "quantity" }
```

- Capabilities: purchase, production, sales, inventory, accounting, ecommerce, intelligence.
- No row → every module on (Palki needs nothing). Only an explicit `false` turns a module off.
- Purchase, Sales and Production require inventory.
- Malformed stored values are errors, never silently "everything on".
- `visibleModules` filters `ModuleNavigation.MODULES`. It is **not wired**: hiding Production is a screen change for founder review.

Category attributes: `lib/products/attribute-schemas.ts`. Known keys are type-checked, merchant keys are kept, missing values stay missing. Ids match the P01 check. Sent to Agent 4 (vision) to key protocols on.

## 5. Invoice upload and extraction

Inspected path: Purchase upload → `/api/capture/invoices/start` → durable capture job → `runInvoice` → `documentExtractionService` → `invoiceToPurchaseFields` → existing review form → existing confirmation (`transition_purchase_invoice`). Before this branch a PDF was sent to the provider as a file.

Change, inside `runInvoice` only (`pdfInvoiceSource`):

1. Original PDF stored as before; never modified.
2. `inspectCapturePDF` (existing) validates structure, page count 1–30, refuses encrypted, malformed and fake PDFs with the existing message.
3. `readPdfText` (pdf.js, in a worker limited to 256 MB and 15 s, no rendering, no eval, no fonts, no XFA) reads each page's text layer and rebuilds rows and columns from glyph positions.
4. A page is native when it has ≥ 40 letters/digits, contains digits, < 2 % undecodable glyphs (`U+FFFD`, private use, `(cid:n)`), and is not an image page with only a thin typed stamp (< 300 characters).
5. All pages native → one `text/plain` source with `=== Page n of N ===` markers goes to the **same** extraction contract and provider, as `input_text`. The PDF bytes are not sent.
6. Any page scanned, mixed or unreliable, or a text-layer failure → the original PDF goes through the existing visual path, unchanged. No digital PDF is rasterized.
7. `extraction_source` (`pdf_text`, `pdf_visual`, `images`) is recorded in the job checkpoint and result.
8. Review and confirmation are unchanged; duplicate detection is unchanged and source-independent.

Extraction prompt: now names caps and other categories, asks for article codes, SKUs and units exactly as printed, and states that a missing value is null, never 0. The legacy `/api/ocr` prompt no longer says "textile business". No other processor is used; the provider remains the existing configured one, and text mode sends less data than before.

Missing-value fixes found while testing:

- An unreadable printed freight/packing/other amount was mapped to `0`. It now maps to `null`.
- Unreadable charges produced a review issue but no financial hold, so posting could proceed. `charges` issues are now financial holds (shown by the existing review form).

## 6. Legacy compatibility

- P01 + P02 on a populated chain: every existing stock row, product code and `UF-` barcode unchanged.
- A legacy receipt after P01 + P02 produces the identical row shape (3 serialized pieces for a v3 garment line; one quantity row for metres).
- 20 of the 25 snapshotted functions are byte-identical after P02; 5 are replaced exactly as generated.
- Photo capture, multipage photos and scanned PDFs take the same path as before.
- `readStockIdentity` already understands `variant_id`. Historical rows keep `variant_id = null`.

## 7. Proposed migrations

| File | Kind | Content |
| --- | --- | --- |
| `proposed-migrations/P01_product_variants.sql` | Additive | `product_variants`, `inventory_units.variant_id`, `products.tracking_mode_default`, `products.attribute_schema_id`, guards, RLS on, client roles revoked |
| `proposed-migrations/P02_receipt_tracking_mode.sql` | RPC replacement | `receipt_tracking_mode` + full bodies of `transition_purchase_invoice`, `commit_purchase_inward`, `purchase_receive_remaining`, `apply_stock_delta`, `commit_safe_purchase_return` |

P02 is **generated** by `scripts/product-ops/generate-p02.ts` from `effective-functions/` plus 21 listed edits, each required to match exactly once. Reviewers read the edit list, not 600 lines. No migration does string patching at run time. P01 and P02 must ship together and in that order. `effective-functions/` holds the bodies of 25 functions from a fresh install, with `manifest.json` hashes; `scripts/product-ops/effective-functions.ts` fails if the chain drifts from them.

## 8. UI changes requiring founder approval

None made. In priority order for a quantity business:

1. Purchase review line: choose a variant (size, colour) when the product has variants, sending `variantId`. Without it, receipts for variant products are refused (`variant_required`), not mis-recorded.
2. Product setup: tracking mode, attribute schema, variant list (options, SKU, variant barcode).
3. Labels: variant barcode labels printed in copies, next to the existing permanent piece labels.
4. Navigation: hide Production (and later other modules) from the capability profile via `visibleModules`.
5. Sales checkout: scan a variant barcode to take a quantity.
6. Review form: show an unreadable charge as blank rather than `0` (today `freight: result.freight_amount || 0`; the hold message already appears).
7. Optional: a "read from digital PDF" note on the review screen from `extraction_source`.

## 9. Test results

Run: `npm run test:product-ops`. Throwaway clusters only.

New:

| Suite | Result |
| --- | --- |
| Effective-body snapshot drift (25 functions) | PASS |
| P02 regenerated from snapshot + edits | PASS |
| Inventory generalization (17 checks, full chain + P01 + P02) | PASS |
| Digital invoices (8 checks, 10 synthetic PDFs) | PASS |
| Capability profile and attribute schemas (4 checks) | PASS |

Inventory checks: legacy rows unchanged; legacy receipt shape unchanged; 20 functions unchanged; 500 quantity caps → 1 row of 500 and 1 inward movement; serialized garments → UF- pieces linked to the variant; exact-piece custody guard kept; same SKU on two variants; unscoped/foreign-variant receipts refused; partial sale 120/500 → 380, return 7 → 387, over-return refused; variant splits keep the variant and cross-variant sale/return fail closed; transfer 100 exact; concurrent 300 + 300 against 500 → second refused, 200 left; mode change refused with stock and allowed at zero; barcode/option/link/tenant guards; serialized metres and batch refused; client roles denied; V3 `transition_purchase_invoice` receive with `variantId` → one row of 300; duplicate invoice (case/spacing differ) refused with no stock; later receipt of the remaining 380 → one row on the same variant.

Digital invoice checks: garment and cap text PDFs with different layouts (GSTINs, invoice no/date, article codes, SKUs, quantities incl. 42.50 m, rates, discounts, freight, packing, CGST/SGST/IGST, totals, row order); multipage continued table; scanned, mixed, image-with-stamp and garbled layers go visual; original PDF bytes preserved for visual; encrypted, corrupt and fake PDFs refused; request uses the same contract and provider, `input_text` only, no PDF bytes; scanned PDF and two photos unchanged; `extraction_source` recorded and review contract unchanged; inconsistent total blocks posting; unreadable freight stays null and blocks posting; one-PDF-or-photos selection rules unchanged.

Existing regressions (all PASS): `vision-provider-tests`, `invoice-files-tests`, `invoice-draft-tests`, `invoice-tax-reference-tests`, `invoice-ocr-normalize-smoke`, `invoice-dispatch-tests`, `purchase-entry-pdf-tests`, `test:purchase-source`, `test:canonical`, `test:smart-capture`, `test:capture-v2`, `test:inventory`, `test:ops-security`, `test:production:contracts`, `test:production:planning`, `test:sales:v2` and `integration-migration-chain-tests` — see the PR for the final batch output.

Typecheck: no errors from this branch. The only `tsc` errors are pre-existing BigInt-target errors in `lib/canonical` and `scripts/canonical` from the canonical baseline.

Not run: browser suites, live/API suites against a running server, hosted databases, a real provider call.

## 10. Remaining risks

1. Older product-level paths (`commit_sale`, `commit_sales_return`, legacy `commit_godown_transfer`, `commit_job_issue`/`commit_job_receive`, Sales V2 returns without a source row) **fail closed** for products with several variants. Variant-scoped versions, or verification that Sales V2 always picks rows by id, are needed before Palitu uses variants operationally.
2. Variants are unusable from screens until UI item 1 is approved; until then caps work through `tracking_mode_default = 'quantity'` on products without variants.
3. P01/P02 ids are placeholders. Another agent's migration touching any of the 5 replaced functions must regenerate P02 (the drift check fails first).
4. The text-layer classifier thresholds are from synthetic fixtures. Real supplier PDFs (with approval) should be sampled before relying on the ratio of text to visual reads.
5. Text mode removes the visual signal (logos, stamps, handwriting). Handwritten corrections on a digital PDF are not seen. Pages with any image and little text go visual.
6. `reverse_charge` still defaults to `false` when missing (`ocr-contract.ts`). Left unchanged because GST treatment is a business decision.
7. Shared files with Agent 1: `lib/server/vision-provider.ts`, `lib/server/ocr-service.ts` (one prompt sentence), `lib/server/invoice-worker.ts`. No route files touched.
8. Batch tracking is refused, not implemented.

## Coordination

| Agent | Item | State |
| --- | --- | --- |
| Agent 2 (canonical) | Product identity follows `05-product-inventory-contract.md`; `lib/canonical` consumed, not modified. P01 adds `product_variants` in the operational schema, not `canon` | Not reachable from this session; recorded here |
| Agent 4 (vision) | Attribute schema ids and the product/variant attribute split | Message sent |
| Agent 1 (OCR authorization) | Shared lib files above; no route changes | Not reachable from this session; recorded here |
| Agent 5 (normalizers) | Shopify variant ↔ `product_variants` via external identity; no stock creation | No change needed |

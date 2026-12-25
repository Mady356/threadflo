# Wholesale catalogue agent

**Status:** first version, build-for-review only. Recorded in the Brain under INT-AGT-008 (requested by the founder in chat on 19 Dec 2026). It is **not** one of the six approved agents (INT-AGT-001 to 006), is not activated, has no route, worker or UI, and has never run against live data. The design was **not** checked against the Brain directly (not reachable from the build environment); it follows a read-only summary of INT-AGT-007, INT-AGT-005, INT-AGT-006, INT-CORE-001/002 and MAP-001 supplied with the brief.

## Purpose

Indian ethnic-fashion wholesalers sell to boutiques mostly through catalogue PDFs shared on WhatsApp. This agent turns a product snapshot and a catalogue request into:

1. a **catalogue plan**: ordered pages (cover, product sections, contact page), each product with hero photo reference, title, business code, short reviewed details, the buyer tier's price, MOQ and pack;
2. a list of **excluded items with reasons**;
3. a **PDF** rendered from the plan with `pdf-lib` (the library the sales invoice, receipt and job-slip PDFs already use, see `lib/server/share/sales-invoice.ts`);
4. a **WhatsApp share plan**: message text per buyer for staff to send themselves, each buyer pointed at the catalogue for their own tier.

## Where it lives

| Path                                                 | What                                                                                               |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `lib/intelligence/wholesale-catalogue/types.ts`      | Snapshot, request and plan types                                                                   |
| `lib/intelligence/wholesale-catalogue/plan.ts`       | `planCatalogue(snapshot, request)`: pure planner                                                   |
| `lib/intelligence/wholesale-catalogue/share.ts`      | `planCatalogueShare(snapshot, request, buyers)`: per-buyer share drafts                            |
| `lib/intelligence/wholesale-catalogue/render-pdf.ts` | `renderCataloguePdf(plan, { font?, images? })`: PDF bytes, no I/O                                  |
| `lib/intelligence/wholesale-catalogue/text.ts`       | Shared helpers (cleaning, redaction, money/date format, stable hash); also used by buyer follow-up |
| `scripts/agents/wholesale-catalogue-cli.ts`          | Offline CLI: local JSON in, JSON out, optional local PDF                                           |
| `scripts/agents/wholesale-catalogue.test.ts`         | Tests (node:test)                                                                                  |
| `fixtures/agents/wholesale-catalogue/snapshot.json`  | Synthetic fixture (fictional names, placeholder numbers)                                           |

No better-fitting home existed: `lib/intelligence/product-stock/` is the Product & Stock agent's replenishment engine and `lib/share/` holds record-share adapters for existing documents, not plans.

## Inputs

`CatalogueSnapshot`: `merchantId`, `capturedAt`, `tiers` (configured tier ids, e.g. `retail`, `wholesale`, `distributor`), and `products[]` with:

- `id`, `businessCode`, `title`, `category`, `fabric`, `arrivedOn`, optional `madeToOrder`;
- `facts[]` of `{ label, value, reviewed }`. Only `reviewed: true` facts are ever shown;
- `photos[]` and `heroPhotoRef` (must be one of the photos);
- `variants[]` of `{ id, design, colourway, sizes, availableUnits }`, where `availableUnits: null` means **unknown**, never zero;
- `prices[tier] = { pricePaise, moq, moqUnit?, pack? }` with pack such as "Set of 4 sizes";
- source-only fields that are never surfaced: `description`, `costPricePaise`, `internalNotes`.

`CatalogueRequest`: `id`, `title`, `asOf`, `filter` (categories, fabrics, price band on the buyer tier's price, `newSince`), `buyerTier`, `stockDisplay` (`levels` or `availability`), `branding` (business name, logo ref, GSTIN, `showGstin`, contact line), optional `sectionBy`, `productsPerPage`, `staleAfterDays`.

Share buyers: `{ id, name, tier, contactName?, phone?, optedOutOfCatalogues? }`. `phone` is never read into output.

## Outputs

`CataloguePlan` with `status` (`planned` or `abstained`), `fingerprint` (stable per merchant + request + tier), `revision` (changes when any used input changes), `pages`, `excluded[]` (`out_of_stock`, `no_hero_photo`, `price_missing_for_tier`, `unreviewed_facts`, plus `variant_out_of_stock` for single variants), `caveats`, `evidence.productIds` and `authorizedActions: []`.

Stock labels: `Made to order`; `Available` or `N pcs available` only for a known positive count in a fresh snapshot; `Stock to be confirmed` for unknown, invalid (negative) or stale counts. Verified zero variants are left out; a product whose variants are all verified zero is excluded as out of stock.

`SharePlan`: one plan per tier actually needed, and a draft per buyer with `status` (`ready_for_staff` or `held`), hold reasons (`tier_not_recorded`, `unknown_tier`, `opted_out`, `catalogue_abstained`, `no_products`), the plan revision and an opaque file name to attach, message text, `channel: "staff_whatsapp"`, `autoSend: false`.

## What it never does

- Never puts another tier's price into a plan, page, PDF, file name or message: the planner copies only `prices[buyerTier]`, and each buyer is planned for their own tier. Tier names never appear in buyer-facing text.
- Never shows cost price, internal notes, free-text descriptions or unreviewed facts. Phone numbers and emails inside reviewed facts are redacted (merchant's own contact line is kept as written).
- Never presents unknown stock as available.
- Treats all source text as data: injected instructions in descriptions, facts or buyer names change nothing; unusual buyer names fall back to a neutral greeting.
- Never sends, schedules or publishes anything, and never writes merchant records (`authorizedActions: []`). Staff send through their usual channel (INT-AGT-006). It does not touch Shopify listings (INT-CORE-001, INT-AGT-005).

## Abstention and caveats

Abstains (no pages) for a tier that is not configured or an invalid catalogue date. Caveats for: stale snapshot, unreviewed facts left out, redacted contact details, missing business code, duplicate business codes, invalid stock counts, invalid GSTIN when display was requested, and an empty catalogue.

## Exhibition mode (melas and trade shows)

**Status:** build-for-review, added 20 Dec 2026 at the owner's request (INT-AGT-008). Off. There is no route, worker or UI. Everything it produces is a proposal: `authorizedActions: []` and `createsOrders: false`. No order, buyer or stock movement is created in Threadflo.

`lib/intelligence/wholesale-catalogue/exhibition.ts` holds the code. Fixture: `fixtures/agents/wholesale-catalogue/exhibition.json`, which reuses the products in `snapshot.json`. Tests: `scripts/agents/exhibition.test.ts` (`npm run test:agents:exhibition`).

1. **`planExhibition(snapshot, request)`** takes a chosen `selection` of product ids, one `buyerTier` and the event's name, venue and dates. It runs `planCatalogue` on only the selected products, so every tier rule above holds. It shows only that tier's price; it never shows cost, internal notes, descriptions, unreviewed facts or other tiers; and unknown stock is never shown as available. Each kept design gets a **short code**: 4 characters from an alphabet without 0/O/1/I/L, derived from the merchant and product id. The code is stable whatever the selection order, and colliding codes are lengthened to 6. Selected ids missing from the snapshot give a `selection_not_found` caveat. Products that fail the catalogue rules appear in `excluded` with the catalogue's reasons.
2. **`renderExhibitionPdf(plan, options)`** uses the existing `renderCataloguePdf` (pdf-lib). It prints "code · #SHORT" beside each design's price and puts the event name and dates on the cover. There is **no QR code**: no QR library is installed, and adding a dependency was out of scope.
3. **`plan.orderSheet`** is the order-capture sheet structure:
   - header: buyer name (required), phone (optional, Indian mobile shape), GSTIN (optional) and city (optional);
   - lines: short code or design code, colourway, size and quantity;
   - `choices` list per design the colourways and sizes actually on the stall. Verified-zero variants are left out.
4. **`validateCapture(plan, capture)`** checks the following:
   - It matches codes case-insensitively, with or without "#".
   - It flags `unknown_design`, `unknown_colourway`, `size_not_offered` and `invalid_quantity`.
   - It marks lines below the tier's MOQ, checked only when the MOQ is in pieces.
   - It checks the GSTIN with `gstinState` from `lib/tax/gst.ts`: format plus state code. There is no checksum or portal lookup. An invalid GSTIN is left out and a caveat says so.
   - Phone numbers are only checked for shape and are never copied into output.
5. **`reconcileExhibition(plan, captures, stock, { samplesSellable?, existingBuyers? })`** is the end-of-day proposal. Stock counts are `{ variantId, size?, onHandUnits, samplesCarried? }`, per size or per variant. Each line gets one of these statuses:
   - `ok`;
   - `needs_samples`: enough only if display samples are sold;
   - `oversold`, with `shortByUnits`;
   - `stock_unknown`: no record, a null count or an invalid count. This is never treated as zero or as enough.
   - `stock_conflict`: whole-variant and per-size rows, or duplicate rows;
   - `made_to_order`.

   Short lines get a `proposedAllocation` in capture-time order for staff to accept or change. `sampleReturnCheck` lists the samples carried, so they can be counted back. Each capture becomes an `exhibition_order_confirmation` Buyer Follow-up candidate with one of three statuses: `confirm_order`, `confirm_revised_quantities` or `needs_details`. Candidates are matched to an existing buyer **only by an exact valid GSTIN**; a similar name gives `name_only_needs_check`. Each candidate has an indicative value (tier price × quantity, before GST) and a staff draft (`autoSend: false`). Caveats cover captures timestamped outside the event dates and possible duplicate captures (same GSTIN or phone).

**Thresholds.** These are this agent's choices, not calibrated on real data:

- samples are not sellable by default;
- allocation runs in capture-time order;
- short codes are 4 characters;
- the catalogue's own staleness rule applies (default 1 day).

**Abstains on.**

- invalid or missing event dates;
- an empty selection;
- a tier that is not configured, or an abstained catalogue;
- reconciliation of an abstained plan.

**Safety.** Buyer names, notes and codes on captures are data. Notes are never copied. An unusual name becomes "Buyer (name to check)" and the capture needs details. Drafts carry no phone, email, GSTIN, other buyers' names or other tiers' prices; there is an injection test.

**Open questions for the owner.**

- Should the PDF carry a real QR code, and if so which library and what payload: a product page, or a WhatsApp prefill?
- Who may sell display samples at a mela, and at what price?
- Is first-come allocation right, or do existing buyers get priority?
- Does a captured order become a Sales visit, an estimate or a draft order once confirmed? (Nothing is created today.)
- Should GSTIN be checked against the GST portal before confirmation?
- Are stall stock counts per size or per variant in practice?

## Activation

Off. There is no route, worker, UI or flag. Before any activation the owner would need to: approve INT-AGT-008 scope in the Brain; confirm which tiers exist per merchant and who may see which; confirm what "reviewed fact" maps to in Threadflo's product records; decide whether the catalogue reads stock from the verified Threadflo stock read model; and approve where rendered PDFs are stored and who can download them.

## Limitations, not verified

- Data shapes are a proposed adapter contract, not read from live tables. They are modelled on how existing code treats prices in paise, business codes (`lib/business-product-codes.ts`) and unknown vs zero stock (Product & Stock agent).
- Photos are drawn only when their bytes are passed in; otherwise a labelled placeholder box is drawn. No image fetching or resizing.
- Without a TrueType font the PDF falls back to Helvetica and prints "Rs." for "₹". The CLI uses `public/fonts/threadflo/Inter-VariableFont.ttf`, embedded in full as the sales invoice does (about 0.5 MB per PDF).
- No GST computation; prices are shown as recorded per tier. No Hindi or regional-language text yet.
- Not checked against the Brain; not run on merchant data; no visual review by the founder.

## Reproduce

```bash
npm run test:agents:wholesale-catalogue
npm run test:agents:exhibition
node --import tsx scripts/agents/wholesale-catalogue-cli.ts fixtures/agents/wholesale-catalogue/snapshot.json --pdf /tmp/catalogue.pdf
node scripts/ci/fast-checks.mjs --list | grep wholesale-catalogue
```

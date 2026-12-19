# Listing Studio

**Status: build-for-review only (INT-AGT-008).** Not one of the six approved agents (INT-AGT-001–006). The founder asked for a first version in chat on 19 Dec 2026. It is off: no route, no worker, no UI, no deployment. It has not been run on merchant data. This design was **not checked against the Threadflo Brain** from this environment. The Brain rules cited below come from a read-only summary supplied with the build brief.

## Purpose

Listing Studio turns a design's product photos and **reviewed** Product Passport facts into a Shopify-ready **draft** listing. The owner reviews it, and staff work through a checklist. It works for any category: caps, kurtas, sarees, dupattas, lehengas and others.

It proposes. It never publishes, never calls Shopify and never writes a Threadflo record (INT-CORE-001, INT-AGT-005, MAP-001).

## Where it lives and why

`lib/intelligence/listing-studio/` sits next to the other evidence-only agents (`product-evidence.ts`, `visual-attributes.ts`, `product-stock/`, `creative/`). It is read/propose logic over Passport evidence, so it does not belong in `lib/passport/` (UI and contract code) or `lib/integrations/shopify/` (sync and confirmation code).

| File               | Role                                                                                                               |
| ------------------ | ------------------------------------------------------------------------------------------------------------------ |
| `types.ts`         | Snapshot types.                                                                                                    |
| `background/`      | The background step: cut-out, mask checks, white or scene backdrop, product-pixel check. See below.                |
| `image-metrics.ts` | Sharp measurements of a local photo. Blur reuses the Laplacian proxy in `lib/intelligence/image-quality.ts`.       |
| `image-qa.ts`      | Pure image checks, hero choice, missing angles by category, and the per-photo processing plan.                     |
| `content.ts`       | Accepted-fact rule, value safety checks, title, description, tags, SEO, handle and size chart.                     |
| `variants.ts`      | Verified colourways and sizes become Shopify options and variants. SKU, barcode and HSN come from the Item Master. |
| `studio.ts`        | Puts the draft together and builds the review checklist, case key and revision, and the catalogue gap report.      |

## What it reuses

- **Reviewed facts.** The rule matches `prepareCustomerReply` in `lib/intelligence/product-evidence.ts`. A field becomes a claim only when it has a `reviewId`, a value, no conflicts, and an accepted basis.
  - Fabric, fibre, craft, zari, origin, care and size label need a declared basis: supplier, manufacturer or label.
  - Colour, pattern, closure, neckline, sleeve and fit also accept `staff_observed` and `measured`.
  - Measurements accept `measured` or a declared basis.
  - `visual_inference`, `merchandiser_tagged` and `legacy_imported` are never accepted.
- **Variant identity.** Rows use `ThreadfloVariant` and `label()` from `lib/provider-normalizers/variant-mapping.ts`. Listed variants are owner-confirmed rows of the channel variant review (`lib/integrations/shopify/variant-review.ts`, migration `20261213100000_channel_variant_confirmation`).
- **Item Master.** `business_item_code` becomes the SKU, along with `barcode` and `hsn_sac` (`lib/os-types.ts` `ItemMaster`).
- **Photo roles.** Roles come from smart-capture `Asset.roles` (`front`, `back`, `side`, `rear`, `pallu`, `border_detail`, `blouse_piece`, `label`, `interior`, …), which the Passport gallery (`lib/passport/media.ts`) exposes.
- **Image approach.** The Creative pipeline (`lib/intelligence/creative/render.ts`) pads the original photo (`fit: "contain"`) and never regenerates product pixels. Listing Studio plans images the same way.

## Input: snapshot (`threadflo.listing-studio.snapshot.v1`)

```
{ schema, generatedAt, businessId,
  products: [{ designId, code, title (internal, never copied), category,
               evidence: { retrievedAt, fields: ProductEvidence.fields-like } | null,
               evidenceGap?: "permission_denied" | "not_captured",
               photos: [{ id, roles[], main?, colourwayId?, metrics: ImageMetrics | null, file? }],
               colourways: [ThreadfloVariant & { verified, itemMasterId, available: number|null, evidence? }],
               supplierDescription?, ocrText? }],
  itemMasters: [{ id, business_item_code, barcode, hsn_sac, status }],
  shopify: { asOf, confirmedMappings: [{ threadfloVariant, shopifyVariant }] } | null }
```

- `available: null` means the stock is unknown. It is not zero.
- `shopify: null` means the catalogue was not read.
- Colourway `evidence` carries variant-scope facts, such as measurements for each size.

The example is `fixtures/agents/listing-studio/snapshot.json`. It contains only fictional products.

## Output (`threadflo.listing-studio.v1`)

The top level has `authority: "propose_only"`, `authorizedActions: []`, a result for each product, `gapReport` and `caveats`.

Each product result has:

- `status`: one of `ready_for_owner_review`, `needs_staff`, `already_listed` or `abstained` (no evidence or no permission).
- `reasons`: reason codes.
- `caseKey`: stable for each business and design.
- `revision`: a hash of the result. It changes whenever the evidence changes, and re-running the same input gives the same value.
- `draft`: a `productCreate`-like object with `title`, `descriptionHtml`, `productType`, `vendor: null`, `handle`, `tags`, `options`, `variants`, `media` and `seo`, and **`status: "DRAFT"`**, which is forced and frozen.
  - Each variant has `price: null` and an `inventoryItem` that carries the SKU and HSN.
  - Each media entry has its processing plan.
- `claims`: each accepted fact with its observation and review IDs.
- `staffToConfirm`: each slot that was not used, with the reason. Possible reasons:
  - `not_reviewed`, `suggestion_not_reviewed`, `conflicting_observations`
  - `basis_not_accepted:<basis>`
  - `unsafe_value:<contact_details|price_or_stock_claim|markup|instruction_like_text|value_too_long>`
  - `absent`
- `sizeChart`: reviewed measurements only.
- `imageQa`:
  - `hero`, with a reason
  - `missingAngles`
  - for each photo: `issues` and a `plan` (output 1:1 or 4:5, `fit: contain`, crop `none` or `pad_to_aspect`, background `keep`, `studio_white` or `lifestyle_scene`, `backgroundStatus: needs_provider`, `productPixelsPreserved: true`, `retake`)
  - `excludedFromMedia`
- `variants.excluded`: possible reasons are `different_design_not_pooled`, `not_verified`, `archived`, `already_on_shopify`, `option_value_missing` and `duplicate_option_values`.
- `checklist`: items of kind `confirm_fact`, `photo`, `variant`, `recheck` or `owner_decision` (price, inventory policy, background provider, approve publish). Each item carries a `blocking` flag.
- `untrustedText`: `present_not_used` or `absent`, for the supplier description and the OCR text.

### Image checks

These run with Sharp on local bytes only:

- Resolution: shortest side under 800 px gives a warning; under 500 px blocks.
- Aspect ratio.
- Blur: Laplacian variance under 40 blocks; under 90 gives a warning.
- Exposure: mean luma under 70 or more than 30% near-black pixels blocks, and blur is then not assessed. A bright, clipped photo gives a warning.
- Background: border luma standard deviation over 18 means a busy background. A plain background with a colour tint (chroma over 12) gives a warning.
- Colour mismatch: the photo's dominant colour is compared with the reviewed colourway. A ΔE76 over 40 blocks, with the message "Photo colour may not match fabric". Only body views are compared (front, overview, back, side, body or material detail), because pallu, border, label and blouse shots often contrast. Colour names with no reference value abstain.

### Gap report

For each product, the gap report lists the reasons it is not listing-ready: `evidence_unavailable`, `no_hero_photo`, `missing_angles`, `unreviewed_facts`, `colour_cast_risk`, `image_quality`, `photos_not_measured` and `variant_mapping_missing`.

It also lists verified colourways that are in stock (`available > 0`) and have no confirmed Shopify mapping. This is a selection list for the owner, and nothing is listed automatically (INT-CORE-001). When Shopify was not read, this list is `null` and a caveat explains why.

## What it never does

- It never publishes, calls Shopify or any network service, writes records, or sets a draft status other than `DRAFT`.
- It never states a price, stock level, discount, delivery promise, profit or margin. Variant `price` is always `null`, and `finance.profit` stays disabled.
- It never makes a claim from an unreviewed, conflicting or inferred fact, from the supplier description, or from OCR text. Those texts are data and are never instructions.
- It never copies a phone number, email address, URL or markup into listing copy.
- It never pools distinct supplier designs or guesses between duplicate variants (INT-CORE-002). It never invents a SKU, barcode or HSN.
- The engine itself never calls a model. The separate background step (below) does, only when a model folder is configured.
- It never uses one merchant's data for another (INT-AGT-007).

## Activation

Activation is off and there is no entry point. Before it is used, the owner must approve each of these:

1. Adding Listing Studio to the approved agent list, with a capability and one owner per consequential action (INT-AGT-007).
2. A read path that builds the snapshot from Passport evidence, Item Master rows and the confirmed variant review for one merchant, with the usual permission scoping.
3. A storefront preview and approve flow through the authorised workflow (INT-AGT-005). Pushing a draft to Shopify is a separate, owner-approved step for each listing. This build has no such step.
4. Calibrate the background step on 20–30 real Palitu photos, including sarees, sheer dupattas and heavy borders.

## Limitations and what was not verified

- These Brain decisions could not be read from here: INT-AGT-007/008, INT-AGT-005, INT-CORE-001/002 and MAP-001 come from the supplied summary only.
- No real photos were used. The thresholds are calibrated on synthetic generated images and need checking on real merchant photos and phone cameras.
- The dominant colour is the mean of the centre pixels that differ from the border. Busy backgrounds, mannequins or models will skew it. The colour table holds common English names only, and other names abstain.
- Hero choice and angle coverage rely on the capture roles being correct. Image content is not checked against the role.
- The size chart needs variant-scope reviewed measurements. Product-level measurements are used when there are no size variants.
- The option name is `Colour`, which the variant review accepts. The shop's own option naming was not checked.
- The snapshot builder, Shopify handle uniqueness and Shopify's own validation were not exercised.
- No whole-repo typecheck or `test:fast` was run for this build. Only this agent's tests, prettier and eslint were run.

## Reproduce

```
npm run test:agents:listing-studio
node --import tsx scripts/agents/listing-studio-cli.ts fixtures/agents/listing-studio/snapshot.json
node --import tsx scripts/agents/listing-studio-cli.ts <snapshot.json> --measure   # measures photo `file`s next to the snapshot
```

## Background step (`background/`)

Owner choice, 19 Dec 2026: open-source cut-out on Threadflo's own worker now; AI-generated lifestyle scenes as the next step, built to the same rules.

**How it works** (`renderListingPhoto`):

1. Orient the photo. Run one or two cut-out models: `scripts/listing_studio_segment.py`, ONNX on CPU, offline, with pinned SHA-256 weights. Photos never leave the host.
2. Check the mask (`mask-qa.ts`). A blocking issue means no image is made.
3. Build the backdrop: plain white, a solid colour, or a scene from a reviewed preset.
4. Composite with Sharp. Every fully opaque product pixel is copied byte-for-byte, and this is checked on the raw image before JPEG encoding (`product_pixels_changed` throws). The product is never enlarged. A product the photo cuts off stays flush with that canvas edge.
5. Return a candidate with provenance (model ids, checksums, licences, scene preset and seed) and a disclosure line. `requiresReview: true`, `authorizedActions: []`. Nothing is stored, published or overwritten.

**Models** (`segmenter.ts`, weights from the rembg v0.0.0 GitHub release; set `THREADFLO_LISTING_SEGMENT_MODEL_DIR`, optionally `THREADFLO_LISTING_SEGMENT_MODELS`):

| Model                   | Licence    | Peak memory (CPU, measured)      | Use                                           |
| ----------------------- | ---------- | -------------------------------- | --------------------------------------------- |
| `u2net`                 | Apache-2.0 | ~0.8 GB, ~1 s                    | default, first model                          |
| `isnet-general-use`     | Apache-2.0 | ~1.1 GB, ~2 s                    | default, second model for the agreement check |
| `birefnet-general-lite` | MIT        | over 6 GB, killed on a 7 GB host | finer edges; needs a GPU or a larger worker   |

**Mask checks** (`MASK_THRESHOLDS`, calibrated on the repo's sample photos only):

- Blocking: no product found; mask covers the whole frame; mostly semi-transparent (`mask_ghosted`); the two models cut out different things (overlap under 50%).
- Review: soft edges (sheer fabric); product cut off by the photo frame; a second large piece (hand, hanger, mannequin, other garment); models overlap under 85%; product small in frame because the photo is low-resolution.

**What we saw on the sample photos (19 Dec 2026):**

- A clean on-model studio shot: both models agree (overlap 98.8%) and the cut-out is good.
- Shop-floor photos with racks, hands, people and other garments: both models fail. The checks block two of them and send the rest to review.
- So capture guidance (plain background, one garment, nothing in hand) matters as much as the model. For cluttered photos, the next model to try is SAM 2.1, prompted with the garment box; it is already in the AI worker.

**Scenes** (`scene.ts`):

- A scene model gets only a reviewed preset (`SCENE_PRESETS`: fixed prompt and negative prompt, no placeholders) plus the empty box where the product will stand. It never gets the photo, product facts or any merchant text.
- Scene checks: blank scene (blocking); detail right behind the product; product colour too close to the scene.
- `ProceduralSceneProvider` is a non-AI colour sweep. It works today and is the test double.
- An AI-generated scene is always `candidate_needs_review` and carries a disclosure line naming the model.
- No generative model is connected yet. One needs a GPU host and a licence check before choosing: candidates are FLUX.1-schnell (Apache-2.0) and SDXL base (OpenRAIL++-M).

**Offline CLI:** `THREADFLO_LISTING_SEGMENT_MODEL_DIR=/models/bg node --import tsx scripts/agents/listing-studio-background-cli.ts --out <dir> [--style white|scene:<preset>] [--shadow] <photos…>`

**Tests:** `npm run test:agents:listing-studio-background` runs 13 tests without models. With the weights present, a 14th test runs the real models on the sample kurta.

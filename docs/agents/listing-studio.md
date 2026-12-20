# Listing Studio

**Status: build-for-review only (INT-AGT-008).** Not one of the six approved agents (INT-AGT-001–006). The founder asked for a first version in chat on 19 Dec 2026. It is off: no route, no worker, no UI, no deployment. It has not been run on merchant data. This design was **not checked against the Threadflo Brain** from this environment. The Brain rules cited below come from a read-only summary supplied with the build brief.

## Purpose

Listing Studio turns a design's product photos and **reviewed** Product Passport facts into a Shopify-ready **draft** listing. The owner reviews it, and staff work through a checklist. It works for any category: caps, kurtas, sarees, dupattas, lehengas and others.

It proposes. It never publishes, never calls Shopify and never writes a Threadflo record (INT-CORE-001, INT-AGT-005, MAP-001).

## Where it lives and why

`lib/intelligence/listing-studio/` sits next to the other evidence-only agents (`product-evidence.ts`, `visual-attributes.ts`, `product-stock/`, `creative/`). It is read/propose logic over Passport evidence, so it does not belong in `lib/passport/` (UI and contract code) or `lib/integrations/shopify/` (sync and confirmation code).

| File                | Role                                                                                                               |
| ------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `types.ts`          | Snapshot types.                                                                                                    |
| `background/`       | The background step: cut-out, mask checks, white or scene backdrop, product-pixel check. See below.                |
| `image-metrics.ts`  | Sharp measurements of a local photo. Blur reuses the Laplacian proxy in `lib/intelligence/image-quality.ts`.       |
| `image-qa.ts`       | Pure image checks, hero choice, missing angles by category, and the per-photo processing plan.                     |
| `content.ts`        | Accepted-fact rule, value safety checks, title, description, tags, SEO, handle and size chart.                     |
| `variants.ts`       | Verified colourways and sizes become Shopify options and variants. SKU, barcode and HSN come from the Item Master. |
| `studio.ts`         | Puts the draft together and builds the review checklist, case key and revision, and the catalogue gap report.      |
| `colour-truth.ts`   | Swatch-and-card colour check against the product photo (ΔE2000 and a plain direction). See "Capture tools".        |
| `detail-crops.ts`   | Proposes close-up crops (border, neckline, motif) from a hero photo; renders them byte-identical.                  |
| `bulk-catalogue.ts` | Groups a shoot folder into product and colourway candidates; hands each to the studio as a draft skeleton.         |
| `search-terms.ts`   | Buyer search words (English, Hindi, Hinglish) from reviewed facts only.                                            |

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
npm run test:agents:listing-studio-capture   # colour truth, detail crops, bulk grouping
npm run test:agents:listing-studio-search    # buyer search words
node --import tsx scripts/agents/listing-studio-capture-cli.ts colour --photo p.jpg --swatch s.jpg --card x,y,w,h --fabric x,y,w,h [--grey]
node --import tsx scripts/agents/listing-studio-capture-cli.ts crops --kind saree --missing "border close-up" [--out dir] hero.jpg
node --import tsx scripts/agents/listing-studio-capture-cli.ts group <photos…>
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

## Capture tools (20 Dec 2026, build-for-review)

The owner asked for these on 20 Dec 2026. They sit under INT-AGT-008 with the rest of Listing Studio: build-for-review, not accepted scope. Each tool is a pure or local-Sharp function. Each result carries a stable `fingerprint`, a `revision` hash of the result, and `authorizedActions: []`. None of them writes a record, calls a network service or calls a model. **Every threshold below is this agent's choice, not calibrated on real data.** All tests use synthetic generated images and fixtures (`fixtures/agents/listing-studio/{colour-truth,detail-crops,bulk-catalogue,search-terms}.json`).

### Colour truth (`colour-truth.ts`, `checkColourTruth`)

**What it does.** Staff shoot one daylight photo of the fabric next to a white or grey reference card, and mark the card box and the fabric box. The swatch is neutralised by the card (von Kries: one gain per linear-light channel, so the card becomes its nominal reflectance: 0.9 for white, 0.18 for grey). The swatch's mean colour becomes Lab (D65). The product photo's garment colour is the mean over the cut-out mask (alpha ≥ 128), or over a centred box of 30% of each side when there is no mask. The output is ΔE2000 (`colour-science.ts`, checked against the Sharma et al. test pairs), a verdict and a plain direction, such as "Photo looks redder and darker than the fabric".

**Thresholds** (`COLOUR_TRUTH_THRESHOLDS`):

- ΔE2000 ≤ 3 means `matches`; up to 6 means `review`; above 6 means `mismatch`.
- A direction is reported for a shift of at least 2 in lightness, 2.5 in chroma or 2.5 in ΔH. Hue words follow the hue circle: red, yellow, green, blue.

**Never.** It never recolours the photo (`recoloured: false`, `productPixelsPreserved: true`). For a mismatch, it proposes a retake or a white-balance fix at capture.

**Abstains on:**

- `no_swatch_photo` or `no_reference_card`
- `box_out_of_bounds` or `boxes_overlap`
- `reference_clipped`: more than 2% of card pixels have a channel at or above 250
- `reference_too_dark`: mean card luma under 40
- `reference_not_uniform`: card luma standard deviation over 14 (the box takes in shadow, fabric or fingers)
- `reference_too_small` or `swatch_too_small`
- `swatch_clipped`
- `mask_size_mismatch`
- `mask_too_small`: under 2% of the frame or under 2,000 pixels
- `photo_clipped`: more than 25% of garment pixels clipped

**Open questions:**

- The card's real reflectance is assumed, not measured. A cheap card that isn't neutral will bias every result.
- A mean colour flattens a printed or woven fabric. Multi-colour fabrics may need the dominant colour cluster instead.
- The product photo's exposure is taken as shot. So "darker" can also mean the photo was underexposed, and that is the point of the check.
- Should the check run automatically when a swatch is attached, or only on request?

### Detail-shot proposals (`detail-crops.ts`, `proposeDetailCrops`, `renderDetailCrops`)

**What it does.** From one hero photo, plus the cut-out mask if there is one, it proposes up to 3 square crops where the garment has the most texture. Texture is the mean full-resolution luma gradient, |dx| + |dy|, per analysis cell. Cells on the garment's silhouette are ignored. Without a mask, the garment is wherever the colour differs from the photo border by more than 40.

Crops are chosen by energy. First comes the best crop for each missing angle (from image-qa `missingAngles`) that a position rule can fill, then the strongest remaining texture. Crops may not overlap by more than 0.1 IoU.

**Roles come from position rules only:**

- `border_detail` for a saree, dupatta or kurta (for a lehenga, `hem_detail`): the crop reaches the garment's bottom edge (within 5% of its height) and its centre is in the lower 40%.
- `neckline_detail` for a kurta: the crop reaches the top edge, its centre is in the upper 40%, and it is horizontally centred (within 20%).
- Everything else is `detail_candidate`, which fills no angle.
- The pallu is never labelled.
- Staff confirm every role (`staffConfirmRole: true`).

**Resolution.** A crop's side is max(1024 px, 20% of the short side). It must be no more than 50% of the short side, otherwise the tool abstains with `insufficient_resolution`. So it needs a photo of at least 2048 px on the short side. `scale` is never above 1, so nothing is upscaled. The image-qa plan asks for 2048 px detail outputs; this tool defaults to 1024 px (a parameter) because a 2048 px close-up would need a 4096 px photo. Open: how a 1024 px crop meets the 2048 px plan without being enlarged.

**Rendering.** `renderDetailCrops` cuts each rectangle from the oriented photo with Sharp `extract`. It checks every byte against the source pixels before lossless PNG encoding, and throws `crop_pixels_changed` if any differ.

**Abstains on:** `insufficient_resolution`, `mask_size_mismatch`, `garment_region_unknown` (garment under 5% or over 98% of the frame), and `no_textured_region` (no crop reaches mean energy 4 with at least 70% garment coverage). Plain fabric therefore gets no proposal.

**Open questions:**

- On a draped saree, the bottom of the garment box is not always the border.
- Is energy a good proxy for "the motif buyers want to see"?
- Should a crop below 2048 px be offered with a "lower zoom" note, or not at all?

### Bulk photos to catalogue groups (`bulk-catalogue.ts`, `groupCatalogue`, `describePhoto`)

**Input.** Many photos, each with an id, an optional file name, optional EXIF capture time (ISO), an optional embedding and an optional descriptor.

**Embedding shape.** The embedding is `Pick<Embedding, "modelId" | "modelVersion" | "dimension" | "normalization" | "vector">`, taken from `lib/visual-decomposition/contracts.ts`. That is the repo's DINOv2 ViT-S/14 384-D L2 vector (`DINO_MODEL` in `lib/visual-decomposition/pretrained.ts`).

**Which signal is used:**

- When every photo has a valid embedding from the same model and version, products are grouped by cosine similarity.
- Otherwise every photo uses the offline descriptor (caveat `embedding_fallback`). The descriptor is a 64-bit dHash from a 9×8 greyscale copy, for structure, and a 4×4×4 RGB histogram of non-background pixels, for colour.
- A photo with no descriptor becomes a singleton with reason `source_missing:no_descriptor`.

**Grouping.** Clustering is average-linkage agglomeration with deterministic tie-breaks. The order of the input photos doesn't change the result.

**Thresholds** (`BULK_THRESHOLDS`):

- Same product: cosine ≥ 0.86 or dHash similarity ≥ 0.84.
- Review band: cosine 0.78–0.86 or dHash 0.72–0.84. These pairs are listed in `ambiguousPairs` and not merged.
- Colourways inside a product: histogram intersection ≥ 0.72; 0.55–0.72 goes to review. With embeddings but no pixels, colourways stay `unsplit`.
- Weak signals apply only to pairs already in the review band or above: same file stem +0.03, file numbers within 3 +0.02, capture times within 120 s +0.03. All weak signals together add at most +0.05. They can lift a review-band pair over the line, but they never merge photos that don't look alike.
- Batches over 500 photos abstain (O(n³) clustering).

**Output.** Groups with confidence (`high` when the weakest pair is at least 0.05 over the line), singletons and ambiguous pairs, plus `mergesIntoExisting: false`.

Each group and singleton carries a draft `ProductInput`: no title, no category, `evidence: null`, `evidenceGap: "not_captured"`, photos with empty roles and draft colourway ids. The studio abstains on these until staff attach reviewed facts. File names are untrusted. They are used only for stem and number adjacency and are never copied into output (there is an injection test).

**Open questions:**

- dHash tolerates only small framing changes. In synthetic tests a 2% shift already drops similarity to about 0.86. Real reshoots of the same product will often fall to review, or be split, unless DINOv2 embeddings are supplied.
- The CLI does not read EXIF yet, so capture time is not used there.
- Matching against existing products is deliberately not done.

### Buyer search words (`search-terms.ts`, `searchTerms`)

**Vocabulary.** `VOCABULARY` holds 34 terms:

- weaves: banarasi, kanjivaram, chanderi, paithani, patola, ikat, jamdani, kota doria
- regions: lucknowi, jaipuri, rajasthani, bengal
- fabrics: silk, cotton, tussar, georgette, chiffon, organza, linen, crepe
- work: zari, zardozi, gota patti, bandhani, leheriya, chikankari, kalamkari, ajrakh, hand block print, mirror work
- occasions: wedding, festive, party wear, daily wear

Each term has an English, a Devanagari and Hinglish spellings, plus the fact slots that must hold a reviewed value naming it. **The table was drafted by this agent** (`VOCABULARY_STATUS = "draft_for_owner_review"`). The owner and a native speaker should review it, especially the Hindi forms.

**Rule.** A term is used only when an accepted fact (from `resolveFacts`: reviewed, accepted basis, no conflict) in one of the term's slots names it. The module never receives photos, supplier descriptions or OCR text. Examples:

- "Banarasi red" in the colour slot does not give `banarasi`.
- A printed look ("Bandhani print") is tagged `bandhani print`, not `bandhani`.

**Occasion slot.** A new `occasion` slot (`merchandising.occasion`, declared or `staff_observed`) feeds search words only. It never goes into the description.

**Stricter claims.** On top of `unsafeReason`:

- Purity ("pure", "100%", "genuine", "real zari") and handloom ("handloom", "handwoven") wording needs a declared basis.
- Certification ("Silk Mark", "GI", "Handloom Mark", "certified") needs `label_declared`.
- Otherwise the fact is refused (`unsafe_claim:<risk>:basis_<basis>`).
- Claims that pass are listed in `ownerConfirm`.

**Output.** `listingContent` now also returns `search`, `seoKeywords` and `hindiLine`. The product result carries `search`, which is null when no draft was made. The output holds:

- `terms`, with observation and review ids
- `tags` (English and Hinglish, at most 20), kept separate from the Shopify `tags`
- `seoKeywords` (at most 12)
- an optional `hindiLine`, marked `needs_native_speaker_review`
- `refused`

Existing draft tags and copy are unchanged.

**Open questions:**

- Should search tags be merged into the Shopify tags, and with what cap?
- Should the Hindi line appear in the description or only in metadata?
- Which basis should purity claims need: is supplier-declared enough, or only label-declared?

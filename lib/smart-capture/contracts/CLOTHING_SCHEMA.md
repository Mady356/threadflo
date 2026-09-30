# Clothing Breakdown Schema v1.0.0

## Status and intended use

This is a proposed Threadflo-specific seed contract, not an industry taxonomy or a statement that the repository already implements it. The supplied examples are fictional JSON fixtures. No photo or invoice was analysed to create them. Existing item/variant, price, inventory, sales, alteration and permission records remain authoritative in their own modules.

The JSON Schemas use Draft 2020-12. The v1 registry has 40 available attributes; 19 can be proposed by the image-only model. These are optional capabilities, not 40 required controls. The first-pass UI should emphasise category confirmation, the visible body colour, pattern, motif/layout, decorative appearance and relevant border/pallu fields. Enrichment must not block saving a Basic item.

## Logical structure

```
Existing item + explicit scope (design / variant / lot / piece)
  -> components (a single saree, or kurta + associated dupatta, etc.)
      -> logical region slots (body, border_1, pallu, front, neckline, etc.)
      -> sparse immutable observations
          -> attributed image / document / record / measurement evidence
          -> explicit accept / reject / clear events
              -> derived catalogue values
```

This is an API/snapshot shape, not a mandate for a table per node. Reuse existing models. Store model responses separately from canonical server-authored provenance and review actions. No model output may set a reviewer, organisation, effective permission or accepted catalogue value.

`components[].category` and `catalogue_kind` are assigned by the existing Item Master/user workflow, or `unknown` until resolved. The raw adapter's `category_suggestion` does not establish a reviewed category automatically. Unknown-category capture can return component-level appearance suggestions while category-specific region work waits for a valid template.

One component has `role=primary`. Associated components can be observed without being included in the sold package. `package.relationship` requires a declaration or physical check. A photo showing another garment is not sufficient. An uncut blouse-piece section is a region of the saree; do not create a second stock item merely because the section is visible.

Region slots describe expected parts, not fixed crops or proof that a part is in the image. A saree may have two independently described borders with different IDs and the same `kind=border`. Use neutral labels when upper/lower orientation is not established. A blouse component can have a neckline; the saree itself cannot.

## Category templates

| Component category | Available region kinds |
|---|---|
| `saree` | `body`, `border`, `pallu`, `blouse_piece_section` |
| `dupatta` | `body`, `border`, `end_panel` |
| `kurta` | `front`, `back`, `neckline`, `collar`, `sleeve`, `cuff`, `hem`, `yoke`, `placket`, `lining` |
| `blouse` | `front`, `back`, `neckline`, `collar`, `sleeve`, `cuff`, `hem`, `yoke`, `placket`, `lining` |
| `lehenga` | `front`, `back`, `panel`, `waistband`, `hem`, `border`, `lining` |
| `dress` | `front`, `back`, `neckline`, `collar`, `sleeve`, `cuff`, `hem`, `yoke`, `placket`, `lining` |
| `bottom` | `front`, `back`, `panel`, `waistband`, `hem`, `lining` |
| `jacket` | `front`, `back`, `neckline`, `collar`, `sleeve`, `cuff`, `hem`, `yoke`, `placket`, `lining` |
| `fabric` | `surface`, `selvedge` |
| `unknown` | None until the category is established |

`region_id:null` targets the component as a whole. Do not duplicate a whole-component observation into every region. Product sets are compositions, not a reason to apply a shared colour or fabric to every component.

## Observations and uncertainty

An observation holds `observation_id`, `target`, `attribute_key`, `availability`, typed `value`, `basis`, `evidence_ids`, optional `confidence_band`, `producer`, `run_id`, `created_at`, optional `raw_text`, and optional `supersedes_observation_id`.

| Availability | Meaning | Value |
|---|---|---|
| `value` | A supported candidate exists. This does not mean it is accepted. | Typed value |
| `unknown` | The field was attempted but not resolved. | `null` |
| `not_visible` | The relevant part was not visible in the inspected images. | `null` |
| `not_applicable` | The field does not apply to the established category/target. | `null` |
| No observation | Not analysed yet. | No record |

An empty array is never the default for an unknown multi-value property. `plain_surface` is a positive observation of the inspected region, not absence of data. A folded-away pallu is not a plain pallu. Unknown package inclusion is not false.

## Source basis is not review status

`visual_inference` is an appearance proposal; `staff_observed` is a recorded physical inspection; `supplier_declared`, `manufacturer_declared` and `label_declared` remain declarations; `measured` needs a real measurement record; `merchandiser_tagged` is a merchandising decision; `legacy_imported` preserves uncertain historical meaning. `unestablished` is allowed only for non-value states.

Accepting an observation selects it for catalogue use but never changes its basis. In particular, accepting “silk, supplier-declared” is not laboratory verification of pure silk. Recording a certificate's wording is not verifying the certificate. Actual certification verification is outside v1.

Model confidence is `low`, `medium`, `high` or `null`. It is uncalibrated model metadata, not an accuracy guarantee. Do not present high confidence as reviewed. Use real validation data before any automatic acceptance policy.

Review events are append-only with a strictly increasing sequence. Accept selects one observation for its target/attribute; Reject rejects that candidate without clearing another selection; Clear explicitly removes the current selection. Reanalysis is append-only and does not change selections. The `supersedes_observation_id` link alone never overwrites a reviewed value.

## Field registry

All values below are versioned operational seeds for merchandiser review. `Other` requires retained raw text and is not the same as unknown. Optional values must not become mandatory onboarding questions.

| Attribute key | Type / seed values | Visual-model eligible? | Priority |
|---|---|---|---|
| `package.relationship` | included, optional, display_only | No | important |
| `colour.primary` | black, white, ivory, beige, brown, grey, red, maroon, pink, peach, orange, yellow, mustard, green, teal, blue, navy, purple, lavender, gold_tone, silver_tone, copper_tone, multicolour, other | Yes, as a suggestion | core |
| `colour.secondary` | black, white, ivory, beige, brown, grey, red, maroon, pink, peach, orange, yellow, mustard, green, teal, blue, navy, purple, lavender, gold_tone, silver_tone, copper_tone, multicolour, other | Yes, as a suggestion | core |
| `colour.shade_label` | Source-preserving text | No | optional |
| `colour.relationship_to_body` | matching, tonal, contrasting, mixed | Yes, as a suggestion | optional |
| `pattern.family` | solid, stripes, checks, dots, floral, geometric, abstract, figurative, mixed, other | Yes, as a suggestion | core |
| `motif.family` | floral, paisley, leaf, vine, geometric, bird, animal, human_figure, architectural, lettering, abstract, other | Yes, as a suggestion | core |
| `motif.layout` | scattered, regular_repeat, grid, small_repeated_butti, large_repeated_butta, continuous_jaal, bands, central_feature, edge_only, other | Yes, as a suggestion | core |
| `motif.density` | sparse, medium, dense | Yes, as a suggestion | optional |
| `surface.sheen` | matte, soft_sheen, lustrous, metallic_looking, mixed | Yes, as a suggestion | optional |
| `surface.texture` | smooth_looking, slub_like, crinkled, ribbed, pile_like, net_like, other | Yes, as a suggestion | optional |
| `surface.sheerness` | visibly_sheer, appears_opaque | Yes, as a suggestion | optional |
| `work.appearance` | print_like, woven_pattern_like, embroidery_like, metallic_thread_like, sequin_like, bead_like, mirror_like, applique_like, cutwork_like, plain_surface, other | Yes, as a suggestion | core |
| `work.technique` | printing, embroidery, woven_pattern, zari_work, gota_patti, zardozi, mirror_work, sequin_work, beadwork, applique, cutwork, lacework, tie_dye, block_print, other | No | optional |
| `edge.finish` | straight, scalloped, fringed, tasselled, lace_like, piped_like, other | Yes, as a suggestion | optional |
| `border.visual_width` | narrow, medium, broad, mixed | Yes, as a suggestion | optional |
| `saree.form` | unstitched_drape, pre_draped, ready_to_wear, other | No | optional |
| `materials.fibre_composition` | Constituents with fibre + nullable percentage; percentages_complete flag | No | important |
| `materials.fabric_name` | georgette, chiffon, organza, satin, velvet, net, crepe, tissue, brocade, other | No | important |
| `materials.structure` | woven, knitted, nonwoven, other | No | optional |
| `trade.style_names` | banarasi, kanjivaram, chanderi, paithani, bandhani, patola, ikat, other | No | optional |
| `provenance.origin` | Source-preserving text | No | optional |
| `provenance.loom_method` | handloom, powerloom, other | No | optional |
| `provenance.zari_composition` | Source-preserving text | No | optional |
| `provenance.certification_text` | Source-preserving text | No | optional |
| `dimensions.length` | Positive amount + mm/cm/m/inch/yard | No | optional |
| `dimensions.width` | Positive amount + mm/cm/m/inch/yard | No | optional |
| `dimensions.border_width` | Positive amount + mm/cm/m/inch/yard | No | optional |
| `dimensions.weight` | Positive amount + g/kg | No | optional |
| `size.label` | Source-preserving text | No | optional |
| `size.system` | Source-preserving text | No | optional |
| `construction.stitching_status` | stitched, unstitched, semi_stitched | No | optional |
| `silhouette.cut` | straight, a_line, flared, fitted, relaxed, other | Yes, as a suggestion | optional |
| `neckline.shape` | round, v_neck, boat, square, sweetheart, halter, other | Yes, as a suggestion | optional |
| `collar.type` | mandarin, shirt, shawl, peter_pan, other | Yes, as a suggestion | optional |
| `sleeve.length` | sleeveless, short, elbow, three_quarter, long | Yes, as a suggestion | optional |
| `sleeve.style` | regular, puffed, bell, raglan, other | Yes, as a suggestion | optional |
| `closure.type` | buttons, zip, hook_and_eye, drawstring, ties, elastic, other | Yes, as a suggestion | optional |
| `styling.occasions` | wedding, festive, party, daily_wear, formal, casual, other | No | optional |
| `care.instructions` | Source-preserving text | No | optional |

### Important field rules

- `colour.primary` is observed under the available lighting. `gold_tone`, `silver_tone` and `copper_tone` are colours, not metal composition. Store per-region observations when body, border and pallu differ.
- `colour.shade_label` preserves merchant/supplier wording. Normalise aliases per organisation without deleting original text; do not globally equate every burgundy, wine and maroon entry.
- `pattern.family`, `motif.family` and `motif.layout` are different. The dictionary uses butti/butta/jaal as operational layout labels; a merchandiser should approve the rubric. Density is qualitative visible coverage, not stitch count or a physical measurement.
- `work.appearance` distinguishes visual appearance from `work.technique`. An embroidery-like surface does not establish a named craft, who made it, or how it was made.
- `materials.fibre_composition` does not allow visual inference or ordinary staff visual inspection in v1. Retain supplier/label declarations. A declared fibre without a percentage stays `percentage:null`; never infer 100%. If percentages are complete, all must be present and total 100 within a 0.01 percentage-point representation tolerance; totals above 100 are rejected.
- Fabric/trade construction names do not determine fibre. Trade style names do not determine geographical origin or authenticity.
- Measured dimensions need measurement evidence. A label dimension remains label-declared, not measured. Never convert crop pixel width into centimetres without a valid scale/calibration. `border.visual_width` is a qualitative alternative, only when appropriate context is visible.
- Actual garment weight, fit size, material softness and fibre purity are not image-derived fields. Sheerness is explicitly appearance under the view's backing/light, not a measured transparency property.
- `size.label` and `size.system` are source-preserving. Do not turn S/M/L into body measurements. `styling.occasions` is owner/merchandiser tagging, not the occasion of a customer's visit.
- When categories change, do not reinterpret old region IDs. Invalidate affected active suggestions and retain historical evidence and reviews. A held/altered/damaged piece should not change the base design profile.

## Evidence and geometry

The evidence registry supports image locators, quoted document text, prior record fields, attributed staff notes and measurement records. Source references must exist and be authorised. The offline validator checks local references, not truth or storage access.

Image boxes are normalised `[x, y, width, height]` relative to the full upright source image or upright rendered PDF page. Page numbers are one-based; plain image sources have `page_number:null`. Retain the EXIF-orientation/PDF-render relationship to the immutable original. For uncertain localisation use `bbox:null`; never imply precise grounding using a made-up crop.

Original assets and derivatives are separated in `capture-asset.schema.json`. Transform mapping direction is derivative-normalised -> upright-source-normalised. Identity/resize maps can be identity in normalised coordinates. Projective mappings need an invertible homography. Nonlinear dewarp needs a dense map or an honest unavailable mapping; do not claim a homography covers a nonlinear operation.

The original checksum/storage key is a reference to the immutable acquired file, not a promise of full sensor resolution. Verify actual source dimensions. Generated derivatives must not overwrite it. Preserve bytes privately and restrict downloads; public thumbnails need not expose original metadata.

## How to use these contracts in the repository

1. Keep acquisition/storage, visual proposals and canonical review as separate trust boundaries.
2. Generate types/runtime validation from the authoritative registry/schema using the existing stack. Translate API DTOs where a provider supports only a subset of JSON Schema; always validate the canonical server payload after translation.
3. Use the raw visual contract only for image-observable fields. Declarations use an independent text/evidence adapter. The server maps producers and authenticated context, validates asset/target IDs, and assigns immutable provenance.
4. Replay review events, or use a transactionally maintained projection, to obtain current catalogue choices. Default sales/report filters should use selected values. Unreviewed search may be provided as an explicit labelled option.
5. Version the organisation's vocabulary separately from the schema structure. The supplied files compile only the seed version. A custom registry must be resolved from authenticated organisation context and validated; the model cannot register a new enum or migrate the schema.
6. Preserve old fields and raw values in migrations. Mark unclear historical semantics as legacy-imported rather than fabricate fibre/technique provenance.

## Deliberately outside v1

Inventory ledgers, SKU creation/merging, prices, tax classification, forecasts, certification verification, human identity/demographics, fitted body measurements, automatic colour calibration, training/fine-tuning and universal fashion taxonomy coverage. Segmentation masks/embeddings may be stored as versioned processing artefacts, not treated as verified garment labels.

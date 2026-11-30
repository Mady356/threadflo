# 07 — Visual similarity

Module: `lib/vision/category/similarity.ts`.

## Kinds

| Kind | Basis | Status it can reach |
|---|---|---|
| `identical_product` | A verified canonical `same_as` link (`identitiesEqual`), set by a person or a deterministic key | `established` |
| `same_image_bytes` | Equal `sha256` | `established` — and explicitly *not* evidence of the same product: merchants reuse photographs across colourways and bundles |
| `visually_similar` | Image-level DINOv2 cosine | `provisional_ranking` or `above_calibrated_threshold` |
| `similar_shape` | Region-level cosine on component regions | same |
| `shared_decoration` | Region-level cosine on `decoration` regions (cap) / `motif` (saree) | same |
| `similar_colour` | CIE76 ΔE between photographic primary colours | same |
| `similar_region_attribute` | Same value of one attribute, **accepted by a person on both products** | `established` |

## Boundaries

- Different businesses → `tenant_boundary`. Different attribute schema ids (`products.attribute_schema_id`) or protocols → `category_boundary`. Same product → `self`.
- Vectors are compared only when the full space key matches: attribute schema id, protocol, model id, model version, preprocessing, dimension, level, region. A DINOv2 upgrade does not compare with old vectors.
- Thresholds are explicit objects (`id`, `version`, `kind`, `value`, `calibrated`, `evaluationManifestId`). Without a calibrated threshold, findings are `provisional_ranking`. With a threshold, findings below it are dropped.
- Every comparison returns `mergesProducts: false` and `proposesLink: false`. `commercialIdentity` is true only when a verified link already exists.

## Why not a canonical link

The canonical `Relation` set has no "similar to", and `same_as` must not be used for resemblance. `proposeLink` already refuses a probabilistic `verified` `same_as` (tested here). If near-duplicate review is wanted, Agent 5 / the canonical owner should add a `resembles` candidate relation that can never verify; until then similarity stays a vision finding shown in review.

## Calibration needed

Thresholds must come from human-judged pairs on authorized photographs (08). The audit's synthetic gallery measurement (2,000 vectors, 2.3–5.8 s retrieval) is a scale check, not a threshold.

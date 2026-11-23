# Phase 3B handoff

Phase 3A is commit `df7de003d732772553af418f2dc3293bf20df580` on `codex/vision-phase3-region-specialists`, PR https://github.com/Mady356/threadflo/pull/24. It stacks on Phase 2 `5a3e452`. PRs #19 and #22 stay open. Do not merge them. Do not apply migrations `105`, `106`, or `107`. Do not turn on `THREADFLO_REGION_SPECIALISTS` in production.

The private Google handoff was not readable (HTTP 401). This file is the handoff for the next phase.

## What Phase 3A already records

One saved human region can produce a reviewable evidence row. The row cites the capture asset, original SHA-256, generation, asset version, orientation, and geometry. Body, border, and pallu regions get an observed CIELAB value from the existing photographic extractor. A motif region gets a provisional candidate list or an explicit abstention. Pattern and border geometry are separate tasks and both return `unsupported`.

Nothing in that row accepts a product attribute, a motif name, stock, a purchase, or a sale. `attributesAccepted` and `motifIdentityAccepted` are forced false. Migration `107` only stores this evidence. The garment worker and `visual_pipeline_runs` are unchanged.

## Pins

- Colour method: `masked_CIELAB_D65`. Preprocess: upright rotation, white flatten, sRGB. Physical fabric colour: unknown. No calibration profile exists.
- Features: `threadflo.dinov2-vits14-384@1.0.0`. Preprocess: `imagenet-resize-224-bicubic@1.0.0`. Dimension: 384. Entry point: existing `scripts/vision_pretrained.py` through `embedPinnedRegion`. A missing interpreter or weight file is `not_run`.
- Gallery: `threadflo.saree-motif-gallery@keyless-fixture-v1`. Not validated. Same business, same model, same version only.
- Research flag: `THREADFLO_REGION_SPECIALISTS=1`. Default off.

## Keyless example, not a saree result

A synthetic 48×72 red rectangle produced observed Lab `L 38.69, a 56.4, b 28.817`, display `#b02030`, physical fabric colour unknown. The motif task returned `no_reliable_match`. The top keyless candidate, `fixture-near`, had cosine `0.9998` and `identityAccepted: false`. The vector source was `keyless-fixture`, not a live DINOv2 crop of a saree.

## What Phase 3B should do

1. Add a human review queue for `vision_region_specialist_evidence`. Review can confirm or reject the evidence. It must not write product attributes.
2. Replace the empty production gallery with a business-owned reference set. Give that set its own version pin. Keep the keyless fixture for regression tests only.
3. Run the pinned DINOv2 crop on an authorized stored photograph and check that the vector length, model id, model version, and preprocess match the pins above. Record `not_run` when the worker is absent.
4. Leave pattern and border geometry `unsupported` until a separate model is pinned and tested.
5. Leave fabric colour uncalibrated. A later calibration task has to record the illuminant and the target. Do not infer a physical dye colour from the photograph.

## Do not do

- Do not start Phase 4.
- Do not claim motif recognition accuracy from the keyless cosine.
- Do not add another worker, queue, or image bucket.
- Do not let a similarity score set `motifIdentityAccepted`.
- Do not apply migration `107` to hosted Supabase until a reviewer accepts it.

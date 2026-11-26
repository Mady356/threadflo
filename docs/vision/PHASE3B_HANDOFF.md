# Phase 3B handoff

Phase 3A is commit `df7de003d732772553af418f2dc3293bf20df580` on `codex/vision-phase3-region-specialists`, PR https://github.com/Mady356/threadflo/pull/24. It stacks on Phase 2 `5a3e452`. PRs #19 and #22 stay open. Do not merge them. Do not apply migrations `105`, `106`, or `107`. Do not turn on `THREADFLO_REGION_SPECIALISTS` in production.

The private Google handoff was not readable (HTTP 401). This file is the handoff for the next phase.

## What Phase 3A already records

One saved human region can produce a reviewable evidence row. The row cites the capture asset, original SHA-256, generation, asset version, orientation, and geometry. Body, border, and pallu regions get an observed CIELAB value from the existing photographic extractor. A motif region gets a provisional candidate list or an explicit abstention. Pattern and border geometry are separate tasks and both return `unsupported`.

Nothing in that row accepts a product attribute, a motif name, stock, a purchase, or a sale. `attributesAccepted` and `motifIdentityAccepted` are forced false. Migration `107` only stores this evidence.

## Pins

- Colour method: `masked_CIELAB_D65`. Preprocess: upright rotation, white flatten, sRGB. Physical fabric colour: unknown. No calibration profile exists.
- Features: `threadflo.dinov2-vits14-384@1.0.0`. Preprocess: `imagenet-resize-224-bicubic@1.0.0`. Dimension: 384. Entry point: existing `scripts/vision_pretrained.py` through `embedPinnedRegion`. A missing interpreter or weight file is `not_run`.
- Gallery: `threadflo.saree-motif-gallery@keyless-fixture-v1`. Not validated. Same business, same model, same version only.
- Research flag: `THREADFLO_REGION_SPECIALISTS=1`. Default off.

## Keyless example, not a saree result

A synthetic 48×72 red rectangle produced observed Lab `L 38.69, a 56.4, b 28.817`, display `#b02030`, physical fabric colour unknown. The motif task returned `no_reliable_match`. The top keyless candidate, `fixture-near`, had cosine `0.9998` and `identityAccepted: false`. The vector source was `keyless-fixture`, not a live DINOv2 crop of a saree.

## What this branch does

The evidence hash ignores cache status, so a retry of the same crop returns the saved row. DINOv2 runs inside the existing garment worker under job kind `motif_feature`. The HTTP request only queues that job. A reviewed product-target crop can enter a checksummed gallery snapshot. Draft crops stay with the employee who captured them. Another employee, including a manager, cannot use that draft as a retrieval query. Search returns an uncalibrated top-K list and does not accept an identity. Real-saree retrieval is `NOT_EVALUATED — insufficient independently reviewed real-garment evidence`. The next handoff is `docs/vision/PHASE4_HANDOFF.md`.

The snapshot checksum is the immutable membership and provenance record: eligible reference id, revision, vector-content hash, crop provenance hash, model, preprocessing, and crop recipe. `crop_sha256` is the SHA-256 of the original photograph hash joined to the region geometry. It identifies that crop recipe. It is not a hash of rendered crop pixels. A group label is read from the latest review event at retrieval time and is not part of the checksum. Revoking a reference leaves the stored snapshot unchanged and suppresses that reference when the snapshot is read.

Pattern, border geometry, and fabric calibration stay as Phase 3A left them. Migration `108` is unapplied. Do not apply `105`, `106`, `107`, or `108` to hosted Supabase. `THREADFLO_MOTIF_GALLERY` defaults off.

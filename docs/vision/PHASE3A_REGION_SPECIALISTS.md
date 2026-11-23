# Phase 3A region specialists

Depends on Phase 2 commit `5a3e45243059ec3049bacc563c053718e0c2fd69`. Migration `107` is additive and unapplied. It stores derived evidence for a saved human region. It does not replace `visual_pipeline_runs` or the garment worker.

The research path is off unless `THREADFLO_REGION_SPECIALISTS=1`. Purchasing, stock, sales, and product attributes do not read these rows.

Pins:

- Colour: `masked_CIELAB_D65` after upright rotation. Physical fabric colour stays unknown. There is no calibration profile.
- Features: frozen `threadflo.dinov2-vits14-384@1.0.0`, preprocess `imagenet-resize-224-bicubic@1.0.0`, 384 dimensions. The existing `scripts/vision_pretrained.py` worker is the only DINOv2 entry. A missing interpreter or weight file records `not_run`.
- Gallery: `threadflo.saree-motif-gallery@keyless-fixture-v1`, not validated. Candidates are limited to the same business, model, and version. The keyless fixture always abstains (`no_reliable_match`). A score never sets `motifIdentityAccepted`.
- Pattern and border geometry: `unsupported`. No specialist is pinned for either task.

A saved region is evidence. Superseded, removed, invoice, or inactive photographs are refused before a model runs. Repeated analysis of the same business, photograph, revision, and model pin reuses the cached vector. The Google handoff document was not readable from this environment.

# Phase 3B

The handoff for the next phase is `docs/vision/PHASE3B_HANDOFF.md`.

Do not treat the keyless fixture as saree recognition accuracy.

Phase 3B can add a human review queue for these evidence rows, a business-owned reference gallery with its own version pin, and a measured check that the live DINOv2 crop matches the pinned preprocess on authorized photographs. Pattern and border geometry stay unsupported until a separate model is pinned and tested. Calibration of fabric colour is a different task. None of this should write product attributes, stock, purchases, or sales.

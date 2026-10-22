# Design Fingerprint v6 — native-pixel development experiment

## Outcome

This is a completed **v5-seeded crop-refinement experiment**, not a validated new whole-image motif detector. Production behavior, weights, source photos and the v5 run are unchanged.

All 48 supplied judgments were frozen with exact categories and the provenance **assistant-proposed, explicitly user-reviewed and approved**. The user's conversation attestation supersedes the package's original draft flag. This is not blinded annotation or authenticated identity. The original package remains unchanged. Confirmation time is unknown (not invented); import time is recorded.

Snapshot: `benchmarks/reviews/v5-human-reviewed-motifs/b0a3c63e3a1e0a1da868c865f9ff99a9b90c8f196f9770fd5bc53c933ea2ad53/snapshot.json`.

The snapshot checks review IDs, allowed categories, source/region/prototype identity, original boxes, manifest image byte hashes and PDF hash. Its content hash is verified on reuse. Never edit this snapshot in place. Rights remain unknown/restricted as originally recorded; no production training authorization is granted.

## Approved development evidence

| Motif decision | Count |
|---|---:|
| provisional_keep | 4 |
| needs_better_crop | 18 |
| reject_as_motif | 7 |
| duplicate_proposal | 3 |

Pair decisions: 2 visually different, 12 not assessable, 2 uncertain. These are whole-photo/candidate suggestion judgments, not localized confirmed motif-pair identities. Not-assessable/uncertain are never negatives. No confirmed positive pair exists in this package.

Original reviewed reasons are retained verbatim and separately from computed diagnostics. No invented manual failure codes are assigned. The v5 provisional-usefulness fraction is 4/32, not a fully accepted extraction accuracy.

## Experiment

The 16 source photographs are **500 × 500 native pixels**. Extraction goes back to these source bytes, not upscaled v5 thumbnails. New crops remain native-resolution. Standard model-input resizing is not detail recovery.

Six paths reuse the existing pipeline:

1. Original v5 crop (32).
2. 2.5× contextual window, bounded to original image (32).
3. Repeated-occurrence medoid of observed native crops (2 available).
4. Existing SAM2, bounded contextual box prompt, parent-mask/window intersection (32).
5. Existing frozen DINOv2 dense-patch correspondence proposals (13 available).
6. Existing SIFT local scale/rotation correspondence proposals (6 available).

These produce 117 variants, not 117 confirmed motifs. Native shortest dimensions range from 9 to 96 pixels. SAM is constrained but can still refine a whole patch rather than a complete motif. DINO patch grids remain coarse. No missing correspondence is fabricated.

Repeat search uses grayscale normalized template correlation at scales 0.85/1/1.15 and rotations −15/0/15°, threshold 0.84, at most 12 nonoverlapping occurrences. Transformed templates are matching-only; stored crops are always actual observed pixels. No generative reconstruction or pretrained model downloads.

The heuristic quality gate considers repeat support, parent coverage, marked ignore overlap, grayscale contrast, Laplacian detail and an extreme native-resolution floor. Boundary completeness, unmarked text, mask accuracy and occlusion remain explicitly unverified. No OCR, category, filename or PDF text enters model inputs. Marked exclusions are neutralized before model calls and reject searchable crop boxes.

The automatic selector retained 26 original crops, chose 2 SAM-refined crops, and abstained on 4 seeds. After the exact approved exclusions and same-photo geometric deduplication, 18 unverified candidates remain. Two additional overlapping proposals were consolidated. This is **not evidence of improved quality**: variants from 5 of the 7 rejected v5 seeds passed the automatic gate. The reviewed exclusion prevents those from becoming searchable candidates. Manual filtering must not be confused with automatic detector performance.

## Retrieval and holdout

The report compares color DINO, grayscale DINO, edge orientation, contextual geometry and a fixed combined structure score. Palette distance is separate. Similarity is not an identity probability. RGB/gray comparisons use the existing frozen 384D DINO representation. No backbone training.

Recall@1/5, ROC-AUC, cross-color recall and false-match rate remain **NOT_EVALUATED**: neither a reliable localized positive/negative comparison set nor exhaustive relevance labels exist. Approved pair judgments are displayed without converting them to localized labels. Similar is not identical. Color or embedding proximity never creates positive truth.

67 images are reserved outside the reviewed images, duplicate groups and source pages. They are not evaluated in v6. They share the PDF source domain and prior v5 prediction exposure, so they are **not independent validation**. New source/design-disjoint, permission-confirmed photos with localized positive and negative labels are required for that gate. All reviewed v5 images are now development data regardless of their historical partition.

Versioned color and layout fingerprints are copied unchanged. Folded/partial intrinsic layout stays NOT_COMPARABLE. No product identity, commercial colorway, Passport or cross-business search mutation occurs.

## Commands

From repository root, using installed models only:

```sh
PYTHONPATH=scripts PYTHONDONTWRITEBYTECODE=1 HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1 THREADFLO_VISION_DEVICE=cpu .venv-benchmark-grounded/bin/python -m scripts.vision_benchmark.motif_v6 --archive /Users/maadhavangupta/Downloads/Threadflo-v5-assisted-review.zip
PYTHONDONTWRITEBYTECODE=1 .venv-benchmark-grounded/bin/python -m scripts.vision_benchmark.motif_v6_report
PYTHONDONTWRITEBYTECODE=1 .venv-benchmark-grounded/bin/python -m unittest scripts.vision_benchmark.motif_v6_tests
```

The first command refuses to reuse a run with a different code/config/snapshot identity. Preserve the run and version the next experiment when changing algorithms. Per-photo result caches avoid redoing unchanged inference. The initial failed import-path attempt is retained separately as `v6-motif-extraction-initial-import-failure`; it is not the measured run.

Open `benchmarks/results/v6-motif-extraction/report.html`. The offline page has native crop comparisons, occurrence overlays, approved-decision filtering, source photos, ranked representation comparisons and exact pair judgments. It does not save new human approvals.

Final inference run: approximately 57.3 seconds on CPU, no final inference failures; excludes earlier setup, failed attempt, gallery rendering and QA. Approximately 42 MB with occurrence overlays; excludes shared models/cache and the immutable annotation archive. 127 benchmark tests passed at implementation time. The original v5 directory inventory was verified unchanged across execution.

## Decision

- Consistent problem: tiny/fragmentary crop proposals, supported by 18 recrop requests; quality gates also accept invalid recurring detail.
- Original pixels can provide context but not restore detail absent from 500px photos.
- Repetition-guided quality improvement and reduced fragmentation are not established by new human labels. Most selected crops are unchanged originals.
- Cross-color retrieval and grayscale advantage remain unmeasured, not disproven.
- The bottleneck is **extraction quality plus insufficient localized comparison truth**, not demonstrated backbone inadequacy.
- Principal next action: collect permission-confirmed high-resolution textile/detail photographs with complete repeated-unit boxes/masks, actual same-motif colorways and visually similar hard negatives. Keep source/design groups separate; include plain fabric, dense borders, buta, folds and partial motifs.
- Foundation-model fine-tuning is not justified by these results.

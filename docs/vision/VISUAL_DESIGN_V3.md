# Visual design benchmark v3

Benchmark only: no production model selection, Product Passport writes, source
dataset edits, material/craft targets, or foundation-model fine-tuning.

## Measured findings

The same 97 v2 photographs completed inference (74 development / 23 holdout).
All photographs come from one PDF; the existing coarse annotations originated
as assistant drafts and were explicitly human-confirmed. This is not an
independently delineated, multi-shop generalization test.

| Real holdout measurement | Result |
|---|---:|
| Unambiguous reviewed color patches | 32 |
| Ground-family accuracy, unmatched patches count as UNKNOWN | 43.8% |
| Ground-family macro-F1 | 0.485 |
| Matched-only color accuracy, 24 patches | 58.3% |
| Largest-color-cluster baseline, same 32 patches | 50.0% |
| Hybrid positive-region recall | 34.8% |
| Unchanged v2 hybrid positive-region recall | 39.1% |
| v3 hybrid proposals per image | 4.17 |
| v2 hybrid proposals per image | 9.70 |

The new continuity-aware ground ranking does **not** beat the largest-cluster
baseline. The more compact hybrid decomposition does **not** improve v2's
positive-region recall. Do not promote either algorithm or tune them using this
holdout. DINO-partition reconstruction reaches 43.5% positive-region recall,
but was not selected as a new winner from holdout. Meaningfulness, precision,
noise, and usefulness still need exhaustive annotations and human ratings.

The public five-class motif logistic head scores 0.741 forced macro-F1 on 198
AI4Culture holdout images (856 train / 189 validation). Selective macro-F1 is
0.749 at 99.0% coverage. This is a **different taxonomy** from v0's six-class
pattern experiment: checkered and plaid both map to broad `check_like`, while
original labels and historical results remain intact. This is not proof of an
improvement over v0 and not real-retailer motif accuracy.

Twelve development images underwent neutral occlusion using existing
human-confirmed text polygons. Seven changed at least one broad color or motif
prediction: five ground-family changes and three motif-family changes across
25 candidate surfaces. This tests downstream sensitivity with upstream masks
and regions held fixed; it does not test mask/category stability. Occlusion also
removes appearance, so changes are not proof of reading writing. No OCR is used.

The new analysis stage averages 1.08 s/image (p50 0.82 s, p95 2.52 s) in recorded
CPU measurements, including DINO initialization where incurred. Grounding/SAM
were reused from v2; this is neither total production latency nor a controlled
warm-run speed comparison. Implementation smoke-test failures and repairs are
retained in `implementation-attempts.json`; final inference has zero failures.

## Architecture and data model

1. Reuse the frozen v2 Grounding DINO/SAM2 geometry and fixed
   `color_dino_texture` grouping. Physical identity is still unverified.
2. Measure colors and texture **inside each predicted surface**. Grouping LAB
   features remain separate from product-facing color observations.
3. Compare color/texture, DINO-patch, SAM-internal, and hybrid region sources.
   Reconstruct a bounded set of large connected seeds and assign nearby pixels
   within the parent. This is a geometric proposal, not decorative truth.
4. Pool no human labels into inference. Use the existing DINOv2 loader on
   neutral-background masked crops for surfaces and primary hybrid regions.
5. Apply the public frozen-feature logistic head as an explicitly unvalidated
   real-domain motif suggestion. Alternative-source candidates keep embedding
   fields null; no claim that every alternative has been represented.
6. Keep optional garment semantics UNKNOWN and offer a pure, non-persisting
   Passport preview. Reviewed values > trusted declarations > visual suggestions;
   raw measurements remain separately available.

`visual-design.schema.json` defines surface → internal-region → optional motif
instance hierarchy. Runtime vocabulary and review validation are in
`design_schema.py`. Every region has a parent, coverage, mask, color/texture
features and motif summary. Motifs never become root surfaces. Arrangement,
density, scale, spacing and decorated-area ratio remain unknown/null when there
is no defensible detector or label. Partition coverage is not decorated area.

Color retains RGB/LAB statistics, swatches, relative coverage, continuity and
low-frequency consistency. The fixed ground score combines coverage (.35),
connectedness (.30), low-frequency consistency (.20), and spatial spread (.15).
Clipping/shadow diagnostics can lower quality; lighting cast cannot be calibrated
from these images alone. Broad HSV-based family names are hypotheses, not exact
catalog shades. No material claim is inferred from yellow/brown or grey colors.

Texture retains intensity entropy, edge density, local contrast and a histogram.
It does not infer silk, cotton, weave, manufacturing process, or craft technique.

Embeddings use the `motif_similarity_not_design_identity` index type. The report
shows hash-selected development-region nearest neighbors, clearly unreviewed.
Similarity never establishes product identity.

## Review workflow

Physical grouping still comes first: the existing 40-image queue has **zero**
explicit physical group IDs. The evaluator accepts human IDs from that queue or
the v3 page, validates unchanged polygon geometry, and keeps development/holdout
pair scores separate. DINOv2 pair ROC-AUC requires both positive and negative
pairs. No DINOv3 checkpoint was found locally, so its comparison is NOT_EVALUATED;
the existing v2 prepared adapter remains available for a future authorized run.

The v3 review queue contains 50 duplicate-group-unique images selected by rare
existing photo-form tags and stable hashing, not model correctness. Actual motif
diversity is not yet known. Twenty-five are targeted for exhaustive regions.
Twenty queries have six candidate partners each: 120 **unlabeled** motif pairs.

On the existing local polygon page:

- Select a textile polygon and assign physical group IDs where known.
- Set optional motif family, arrangement, density, relative scale, visibility,
  ground family, display shade and accent families. Blank/unknown is allowed.
- Explicitly confirm the **new design labels**. Earlier mask approval does not
  verify these fields. Assistant drafts cannot count as human design truth.
- Draw/refine internal-region polygons, select a textile parent and a neutral
  type. Existing v2 partial regions are context until their parent is confirmed.
- Only declare exhaustive coverage after ALL meaningful regions are annotated.
  Exhaustive flags are per parent; they cannot turn the entire image exhaustive.
- Reveal candidates separately to rate USEFUL / PARTIAL / NOISY / USELESS.
  Candidate viewing is recorded. Labels should be made without copying outputs.
- Review motif pairs visually, ignoring written labels. Optional similarity is
  separate from broad family and never implies same design.
- Save locally. Human name/provenance, version and history use the existing
  review infrastructure. No upload, production authentication or cloud service.

No new design, exhaustive-region, usefulness or pair labels have been fabricated.
The new fields start unreviewed, even though the old mask review names remain.
Keep frozen textile geometry unchanged for comparable grouping scores; corrected
textile geometry requires a new mask-scoring snapshot.

## Evaluation rules and missing evidence

Old color strings are normalized only through explicit unambiguous mappings.
Compound labels such as `burgundy_gold` and `red_yellow` are excluded, never
guessed. There are 128 eligible color patches across development and holdout.
Matching uses frozen human visible patches at IoU ≥ .5; matched-only and
end-to-end color metrics are both shown. These are not confirmed physical-group
metrics. Macro-F1 uses truth-supported partition classes; confusion matrices
also retain predicted-only families. Accuracy is not silently conditioned on
successful matching.

Partial decoration positives permit recall/overlap, not precision. Exhaustive
regions permit proposal precision and false-positive fraction; usefulness and
noise remain separate human judgments. New motif-family, arrangement, density,
scale, accents and calibrated representative-color error currently lack truth.
Do not infer RGB/LAB targets from color names. Motif retrieval metrics require
adjudicated pairs; Recall@K is restricted to reviewed candidate pools with both
positive and negative examples. That representation evaluation is explicitly
human-ROI-assisted, not automatic discovery performance.

Machine outputs: `design-results.jsonl`, `design-scores.jsonl`, standard
`results.jsonl` / `summary.json`, public head metrics, text comparisons, raw
hierarchies, and hashed review snapshots. Historical v0/v1/v2 file inventories
are SHA-checked before reporting. Inference caches include pixels, geometry,
head checksum, algorithm/loader hashes and package versions; no filename or
annotation text enters models. Public train/validation/holdout and duplicate
groups are preserved; thresholds use validation only.

## Commands

From repository root, use the existing isolated benchmark environment:

```sh
export PYTHONPATH="$PWD/scripts"
export PYTHONDONTWRITEBYTECODE=1 OMP_NUM_THREADS=4 LOKY_MAX_CPU_COUNT=4
export HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1 THREADFLO_VISION_DEVICE=cpu
.venv-benchmark-grounded/bin/python -m scripts.vision_benchmark.design_benchmark
# Once, before any pair reviews (refuses to replace a reviewed pool):
.venv-benchmark-grounded/bin/python -m scripts.vision_benchmark.design_pairs
.venv-benchmark-grounded/bin/python -m scripts.vision_benchmark.design_evaluate --text-sensitivity
.venv-benchmark-grounded/bin/python -m scripts.vision_benchmark.report --run-id v3-visual-design
.venv-benchmark-grounded/bin/python -m scripts.vision_benchmark.review_real_assets --run-id v3-visual-design --port 3043
npm run test:vision-benchmark
```

After human review, rerun **evaluate and report only**. No model rerun is required
for ordinary label scoring. Group/pair labels and model predictions are separate.
All generated models, images, annotations, caches and reports use existing ignored
benchmark directories. No new dependencies or dataset/model downloads were used.
Source rights remain unknown/restricted; no production training is authorized.

## Recommendation and training decisions

Keep the measured v2 proposal path, resolve physical identity, and collect the
targeted design labels. Do not promote the new color ranking or hybrid regions.
This run is a measurement/annotation harness, not a validated design-understanding
production system.

| Task | Decision |
|---|---|
| Color | Improve/validate measurements and semantic normalization first; learned illumination correction is not justified by this small test alone. |
| Motif family | A tiny frozen-DINO head is viable on public data; real transfer is unvalidated. No backbone fine-tuning. |
| Arrangement | Geometry versus classifier remains undecided without reliable instances or real labels. |
| Internal regions | Compactness is not quality; exhaustive regions and usefulness must decide pretrained versus custom training. |
| Texture | Measurement is available; no evidence yet justifies a semantic classifier. |

Verification: 86 unit/integration tests passed, source PDF SHA256 unchanged,
historical benchmark integrity checked. Browser review fields, candidate preview,
and report rendering were checked at desktop and 390×844 report viewport; no
relevant console errors or page-level overflow. All 436 local image/debug links
resolve. A synthetic fixture tests local save/history persistence; no real human
labels were saved by browser QA. Cross-browser and full annotation-session UX
remain untested. Browser plugin absent; the available CUA browser/Playwright
surface was used for rendered validation.

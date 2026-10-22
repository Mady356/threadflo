# Pretrained bake-off: human review preparation

This is an **in-progress** benchmark, not a measured model comparison. Production,
`v0-first`, and `v0-real-pdf` are unchanged. No candidate has been promoted or
fine-tuned. No new model dependencies have been installed.

## Human review queue

`v1-pretrained-bakeoff` contains 100 unique PDF-photo candidates: all 16 previously
approved examples plus 84 deterministically sampled candidates. Prior assistant
reviews are not copied. New candidates must still pass human eligibility review.
Round-robin strata use page ranges, aspect ratio, pixel area, and coarse RGB color.
Duplicate clusters contribute at most one representative. No complete DINO pool
was available, so this is not DINO-cluster sampling. Image-form diversity must be
checked with human tags; page/color diversity cannot establish semantic coverage.

The fixed group-hash partition is 76 development / 24 holdout before annotation.
Annotate across both partitions. Do not choose holdout examples based on model
performance. The initial target is 30–50 adjudicated images and 20–30 images with
neutral decorative labels. A model winner cannot be declared from this queue.

```sh
.venv-vision/bin/python -m scripts.vision_benchmark.bakeoff_queue
.venv-vision/bin/python -m scripts.vision_benchmark.review_real_assets --run-id v1-pretrained-bakeoff --port 3041
```

Preparation refuses existing run IDs, preserving reviews. The first command has
already been run; normally start only the review server. Open
`http://127.0.0.1:3041/`. No cloud upload or production authentication is involved.

1. Enter your name; keep provenance **Human reviewer**.
2. Choose Product photo and Visual benchmark eligible, or reject/leave uncertain.
3. Tag image forms from pixels, never from written text.
4. Draw separate polygons for visible textile patches. Finish each polygon.
   Drag vertices to refine; select a polygon to edit/delete it. Use the same group
   ID for disconnected patches belonging to the same physical textile.
5. Change New polygon type to Ignore / negative region for person, background,
   text overlays, or uncertain pixels. Person/background remain negative regions
   for leakage measurement; text/uncertain pixels are excluded from scoring.
6. On the smaller decorative subset, draw neutral decorative regions. No neckline,
   cuff, material, or technique labels. Visible-text boxes support the existing
   occlusion experiment; do not transcribe writing.
7. Mark human adjudication complete only after outlining all visible textile
   patches. Save locally. Drafts can be saved without checking completion.

The annotation view contains no candidate predictions. Leave pipeline-quality
ratings blank while creating ground truth. Review histories, server timestamps,
monotonic review versions, and original dimensions are retained. Regions are
stored as normalized polygons in `surface-annotations.jsonl`, separately under
`surfaces`, `ignore_regions`, and `decorative_regions`. Source pixels stay intact.
Rights remain unknown; production training remains forbidden.

## Harness foundations / remaining work

`candidates/base.py` defines capability declarations, a pixels-only inference
boundary, fixed developer prompts, versioned cache identity, automatic versus
exemplar-assisted modes, and per-model failure isolation. It does **not** yet
implement candidate execution or disk cache orchestration.

`bakeoff_metrics.py` supplies foreground IoU/Dice/precision/recall, annotated
background/person leakage, Hungarian instance matching (IoU >= 0.5), and a
minimum-30 unique human-adjudicated-image gate. Merge/oversegmentation are
diagnostics: a prediction covering >=10% of more than one truth region is a
merge; multiple predictions each covering >=10% of one truth region indicate
oversegmentation. These are explicit heuristics, not retail usefulness metrics.
Missing person/background annotations yield null leakage, not zero.

Prompt selection rejects holdout data, mixed interaction modes, duplicate
observations, and unequal image cohorts. Full grouping/decoration evaluation,
candidate adapters, model registry, isolated CUDA package, representation runs,
and side-by-side reports remain to be implemented and executed. Human annotation
can proceed now without waiting for those model installations.

Current decision: **INSUFFICIENT_EVIDENCE**. Keep production unchanged and collect
human ground truth. Custom fine-tuning is not justified by the present evidence.

## Human-confirmed baseline scoring

The user subsequently reviewed the queue and explicitly approved the assistant
drafts. The local run now has 97 human-adjudicated eligible images and 3 confirmed
exclusions. Original assistant provenance, review history, manual edits, and the
confirmation event remain available. This is assistant-assisted human confirmation,
not independent blind human mask creation. Permission for production training
has not changed.

```sh
PYTHONDONTWRITEBYTECODE=1 .venv-vision/bin/python -m scripts.vision_benchmark.evaluate --run-id v1-pretrained-bakeoff --dataset real
PYTHONDONTWRITEBYTECODE=1 .venv-vision/bin/python -m scripts.vision_benchmark.score_real --run-id v1-pretrained-bakeoff
PYTHONDONTWRITEBYTECODE=1 .venv-vision/bin/python -m scripts.vision_benchmark.report --run-id v1-pretrained-bakeoff
```

The first command runs the unchanged classical/SAM2/DINOv2/mapper/resolver pipeline
on approved photographs only. Qwen is off by default. The evaluator receives
image pixels only; masks, source names, and review fields never enter inference.
Existing traces are reused by `evaluate`; use a new run for changed pipeline code
because its legacy trace cache is not a content-versioned candidate cache.

`score_real` verifies image bytes/pixels and annotation identity, drops duplicate
groups, and reports development and holdout separately. Its fixed protocol is
saved with code/annotation hashes. It writes `mask-scores.jsonl`,
`mask-summary.json`, standard `results.jsonl` / `summary.json`, and both
`mask-report.html` and `report.html`. Reports include all images in queue order
with original, human masks, current grouped surfaces, visible classical patches,
SAM surface-prompt masks, and decorative overlays. Historical v0 runs are untouched.

Three output views are diagnostic, not three newly trained candidates. SAM masks
come only from existing classical **surface** box prompts; decoration-prompt SAM
masks are excluded from that foreground view. SAM proposals do not currently
replace the baseline's grouped surfaces. Mask count is not used as accuracy.

Text/uncertain masks are excluded from scoring. Explicit person/background masks
remain negatives, overriding coarse overlapping textile polygons. Foreground IoU,
Dice, precision, recall, and non-textile leakage are measured against the textile
union. Explicit person/background leakage has its own annotation denominator.
Hungarian mask matching uses IoU ≥ 0.5. Instance units are visible patches, **not**
known physical textile identities. Merge/split indicators are geometric diagnostics.

Decorative annotations are positive and non-exhaustive: only labeled-region recall,
positive-pixel coverage, and matched IoU are valid. Precision, noise and usefulness
are not reported as measured. Same-physical grouping IDs, structured real category
and pattern labels, calibrated color truth, and original/occluded comparisons are
still missing. Frozen DINO classifier predictions are observations, not scored
accuracy on this real cohort. Other pretrained candidates remain NOT_EVALUATED.

The cohort comes from one PDF and includes previously audited examples. Scores
describe this curated real-photo benchmark, not general retail-photo prevalence.
Do not tune thresholds/prompts against the published holdout, or use baseline
inadequacy alone to justify custom fine-tuning before stronger candidates run.

### Measured baseline after confirmation

All 97 eligible images completed (74 development, 23 holdout). On the 23-image
holdout, current grouped surfaces scored 73.7% foreground IoU, 27.2% visible-patch
recall, and 14.7% non-textile leakage. Existing SAM2 surface-prompt proposals
scored 79.9%, 72.1%, and 19.5%, respectively: better coverage, but more leakage.
These are per-image means, not a production model improvement. Current decorative
proposals matched none of the 23 annotated holdout decoration regions at IoU ≥ 0.5;
their positive-pixel coverage was 0.9%. This exposes a broad-region/granularity
problem, not measured decoration precision or exhaustive ornament detection.

End-to-end runtime averaged 4.86 seconds per image (p50 4.18, p95 9.16) on this
local CPU run. No Qwen/category/pattern accuracy or text-sensitivity comparison
was measured. Keep production unchanged; next compare better surface prompting
and selection on development images, before making a training decision.

```sh
PYTHONDONTWRITEBYTECODE=1 .venv-vision/bin/python -m unittest \
  scripts.vision_benchmark.tests scripts.vision_benchmark.pdf_tests \
  scripts.vision_benchmark.bakeoff_tests
```

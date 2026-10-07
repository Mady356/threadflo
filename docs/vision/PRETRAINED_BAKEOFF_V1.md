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

```sh
PYTHONDONTWRITEBYTECODE=1 .venv-vision/bin/python -m unittest \
  scripts.vision_benchmark.tests scripts.vision_benchmark.pdf_tests \
  scripts.vision_benchmark.bakeoff_tests
```

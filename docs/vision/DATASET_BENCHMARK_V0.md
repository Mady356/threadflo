# Threadflo dataset benchmark v0

An offline, candidate-only experiment using data already on disk. No downloads,
foundation-model fine-tuning, production queue jobs or Product Passport writes.

## Historical native-image inventory (`v0-first`, 2026-10-07)

The later `v0-real-pdf` extension recovers photos from the PDF without changing
this historical baseline. See [Real PDF photo recovery](#real-pdf-photo-recovery-v0-real-pdf).

| Source | Valid images | Labels / use |
| --- | ---: | --- |
| AI4Culture pattern archives | 1,245 | Six broad pattern classes |
| AI4Culture color archives | 2,405 | 15 color labels; inventory only in experiment v0 |
| IndoFashion | 106,166 | 15 original categories in newline-delimited JSON |
| `datasets/real` | 0 | One `CS 21-4-26.pdf`, excluded; no photo extraction performed |

All 109,816 image records decoded successfully; no corrupt images were found.
Counts include duplicates and overlapping archive datasets, not unique products.
AI4Culture annotations are located in its `color_detection_dataset` directory,
including the pattern annotation JSON. Pattern pixels are in `pt1.tar.gz` and
`pt2.tar.gz`; color pixels in `col1.tar.gz` through `col3.tar.gz`.
IndoFashion JSON files contain one record per line despite their `.json` suffix.
Its train/validation/test files contain 91,166 / 7,500 / 7,500 records.

## Rights and safety

AI4Culture's included README expressly distinguishes its repository license from
image licenses. Manifests preserve the per-image license URI/status, including
unknown, CC BY, CC BY-NC-ND and public-domain declarations. This is provenance,
not legal clearance. All production permissions remain false.

IndoFashion is `research_only`, `production_training_allowed=false`. Real data
defaults to unknown permission and is not assumed to be a usable product photo.
No model from this harness is loaded by production code. Do not publish generated
image galleries or export their images without separate rights review.

## Taxonomy

`scripts/vision_benchmark/mappings.json` is the explicit mapping table. The original
label is never overwritten. Pattern classes are `floral_like`, `geometric`,
`striped`, `checked`, `plaid`, and `dotted`; checks and plaids remain distinct.

The category experiment uses existing Threadflo categories: saree, blouse, dupatta,
kurta, lehenga and jacket. `kurta_men` and `women_kurta` both map to kurta;
`nehru_jackets` maps to jacket. Footwear, gowns, sherwanis and unsupported/compound
bottom classes remain unsupported rather than receiving an approximate mapping.
This is a six-category benchmark, NOT a 15-class or gender classification claim.

## Commands

Use the existing `.venv-vision` environment (Pillow, NumPy, SciPy, scikit-learn,
joblib, PyTorch and the existing offline vision dependencies). No installation or
download is performed by these commands. `THREADFLO_VISION_DEVICE` can be `cpu`,
`mps`, `cuda` or `auto`; the chosen device must actually be available.

```sh
export PYTHONDONTWRITEBYTECODE=1
export HF_HUB_OFFLINE=1
export TRANSFORMERS_OFFLINE=1
export THREADFLO_VISION_DEVICE=mps

.venv-vision/bin/python -m scripts.vision_benchmark.inventory
.venv-vision/bin/python -m scripts.vision_benchmark.prepare
.venv-vision/bin/python -m scripts.vision_benchmark.embed --dataset ai4culture
.venv-vision/bin/python -m scripts.vision_benchmark.train --dataset ai4culture
.venv-vision/bin/python -m scripts.vision_benchmark.embed --dataset indofashion --per-class 1000
.venv-vision/bin/python -m scripts.vision_benchmark.train --dataset indofashion --per-class 1000
.venv-vision/bin/python -m scripts.vision_benchmark.qwen --dataset ai4culture --budget-seconds 180 --timeout-seconds 90
.venv-vision/bin/python -m scripts.vision_benchmark.qwen --dataset indofashion --budget-seconds 180 --timeout-seconds 90
.venv-vision/bin/python -m scripts.vision_benchmark.evaluate
.venv-vision/bin/python -m scripts.vision_benchmark.text_sensitivity
.venv-vision/bin/python -m scripts.vision_benchmark.text_sensitivity --qwen-pairs
.venv-vision/bin/python -m scripts.vision_benchmark.report
.venv-vision/bin/python -m scripts.vision_benchmark.check_sources --full
npm run test:vision-benchmark
```

All task commands accept `--run-id` where applicable, defaulting to `v0-first`.
`npm run vision:benchmark -- --run-id another-run` executes the sequence.
Use a new run ID when changing experiment settings. Cached embeddings are reused.
Omit `--per-class` for the entire supported category manifest; use the SAME cap for
embedding generation and training. The first run's cap selects 1,000 duplicate
groups per class, not exactly 1,000 images. It produced 7,058 images / 6,000 groups.
Sampling uses an independent hash namespace from split assignment.

## Leakage prevention

Inventory reads and verifies original bytes. Archives are never extracted into
source directories: regular image members are copied to content-addressed cache
paths, without trusting archive paths or extracting links. Source snapshots permit
size/mtime and direct-image SHA256 verification after the run.

Exact bytes, upright-pixel hashes, 64-bit perceptual hashes (Hamming distance <=4)
and exact source-object/image identities create connected duplicate groups across
the inventory BEFORE splitting. No seller titles or brands define model inputs.
Group hash splits use seed `20261007` and 70/15/15 cutoffs. Groups with conflicting
normalized labels for the same task are quarantined. Near-duplicate grouping is a
minimum defense, not proof that all product/style leakage is eliminated. pHash can
over-group visually similar plain images; quarantine counts are reported.

The first preparation found 80,466 groups and quarantined 13,024 manifest rows
across tasks. The eligible pattern task has 1,243 images (856/189/198). Supported
IndoFashion has 57,051 images before the bounded first-run sample. The sampled
category split is 4,948/1,033/1,077.

Inference receives RGB pixels only. Labels, source names, folders, titles, brand,
URLs, captions and annotations are evaluator-side data. Pixels are rewrapped to
discard EXIF/comments before inference. Qwen uses the existing `vision_semantic`
model loader and checkpoint, with a benchmark-only strict task prompt and common
vocabulary. It is a bounded-task baseline, not identical to the full production
surface-hypothesis prompt. Unsupported responses are UNMAPPABLE, not nearest-label
guesses. Qwen prompts explicitly prohibit written text as evidence; this does not
prove that a vision-language model ignores text embedded in pixels.

## Frozen features and tiny models

The embedding adapter calls the existing `vision_pretrained.run_dino` unchanged.
A pixel packing wrapper batches neutral crops through its original 224-pixel
preprocessing and 384D frozen backbone. Cache keys include dataset, opaque image
ID, byte hash, model/preprocessing version and surface pipeline version.

Candidates: logistic regression (`C=10`, at most 1,000 iterations) and a 64-unit
MLP (200-iteration maximum, early stopping inside the training partition).
Hyperparameters are fixed before holdout evaluation. Abstention thresholds are
chosen only on validation data, maximizing coverage subject to at least 90%
observed precision and five answered examples. If no threshold qualifies, all
answers abstain. This target is not a guarantee on holdout or a calibrated confidence.

The report includes forced and selective metrics, per-class metrics, confusion
matrices, model bytes, and latency. `precision_when_answered` is micro accuracy
among non-abstained answers. Embedding time is amortized batch inference time;
classifier time is amortized predict-probability time, excluding image decoding.
Pipeline stage times and model initialization times are reported separately.
No fine-tuning is justified or performed: representation quality, source-domain
generalization and real-photo gaps must be understood first.

## Qwen and partial comparisons

Qwen has per-request and total time budgets. Failure never enters the production
queue and never blocks DINO training. Requested-but-unrun holdout images are
NOT_EVALUATED; actual failed calls are INFERENCE_FAILURE. Reports distinguish
completed-only scores, requested denominators and matched-image DINO comparisons.
An incomplete Qwen subset cannot establish a full-holdout winner.

## Full pipeline, real data and manual review

The gallery runs classical surfaces, SAM, DINO, pure canonical mapping and the
resolver in an isolated profile with category unknown. Nothing is accepted or
persisted into product knowledge. Qwen is optional (`evaluate --qwen-limit N`)
because full surface-hypothesis inference is slow. A missing semantic result does
not remove colors, surfaces or pattern measurements. Source, surface and decoration
overlays and complete stage traces are saved per image.

The visual gallery contains 20 high-confidence correct classifier examples,
20 low-confidence correct examples (a partial-success proxy) and 20 confident
classifier errors. These are NOT claims of manually verified whole-pipeline
quality. A separate outcome-independent 12-image IndoFashion sample is included.
Gallery extremes cannot estimate failure prevalence. Do not infer surface quality
from category correctness.

`manual-reviews.jsonl` supports every requested discovery/grouping/color/pattern/
decoration/category rating, unsupported claims, text suspicion, notes, reviewer,
and multiple failure tags. Null means unreviewed, not correct or false. Existing
reviews are never overwritten. Agent-assisted visual audits must identify the
reviewer as such and are not automatically human ground truth or training labels.

In `v0-first` there were NO eligible real images: the only real source was a PDF.
No PDF pages were silently used as garments. The subsequent PDF extension below
adds deliberately reviewed recovered photos; real category accuracy and domain
degradation still require adjudicated labels.

For text sensitivity, reviewers mark `has_visible_text=true`, `reviewer`, and
normalized `[x,y,width,height]` boxes around visible writing in review JSONL.
`text_sensitivity` masks those boxes with neutral gray on a derivative and compares
classifiers and full surface outputs. It never runs OCR, fills in textile texture,
uses writing as truth, or modifies original files. A changed prediction establishes
sensitivity to occlusion, not proof of reading. Qwen pair results remain explicitly
NOT_EVALUATED unless separately run; absent boxes produce no invented result.
Use `text_sensitivity --qwen-pairs` to attempt bounded paired pattern inference;
this does not silently imply a paired category evaluation.

## Output and interpretation

Generated files are gitignored:

- `datasets/manifests/*-v0.jsonl`: versioned local manifests.
- `benchmarks/cache/`: neutral source copies and embeddings.
- `benchmarks/artifacts/<run_id>/`: candidate-only sklearn artifacts; load trusted local files only.
- `benchmarks/results/<run_id>/results.jsonl`, `summary.json`, `report.html`.
- Per-dataset predictions, Qwen status, stage traces, overlays and manual reviews.

Never git-add raw datasets, models, caches or image-rich HTML. Code, schemas,
mapping tables, tests and this documentation are the tracked deliverables.
External-domain scores are not shop-photo scores, production readiness, calibrated
confidence or improvements over a baseline that was not measured. The first
decision is to collect consented real shop photos with surface masks and visibility
labels; this task cannot honestly recommend Qwen LoRA from the available real data.

## First measured run: `v0-first`

Inventory decoded 3,650 AI4Culture image records (1,245 pattern and 2,405 color),
106,166 IndoFashion images, and zero real photographs. These are image-record
counts, not deduplicated counts. The real folder contains one excluded PDF.

| Task | DINO logistic macro-F1 | DINO MLP macro-F1 | Qwen macro-F1 |
| --- | ---: | ---: | ---: |
| Pattern | 0.661 | 0.570 | 0.093 (86/198 evaluated) |
| Category | 0.954 | 0.950 | 0.485 (85/1,077 evaluated) |

Pattern uses all 1,243 eligible records after conflict quarantine: 856 train,
189 validation, 198 holdout. Category is a bounded six-class experiment with
1,000 sampled duplicate groups per class: 7,058 images, split into 4,948 train,
1,033 validation, 1,077 holdout. It is not a score across all 15 original classes.
On the same images completed by Qwen, logistic macro-F1 was 0.688 for pattern and
0.953 for category. Qwen's incomplete subsets and frequent unmappable pattern
outputs prevent a full-holdout claim about its underlying visual capability.
The baseline uses bounded 32-token structured answers, not free-form reasoning.

Pattern logistic answered 96.5% of holdout with 79.1% precision when answered;
MLP answered 79.3% with 82.2% precision. Validation's target precision did not
generalize to holdout; do not describe thresholds as a guaranteed quality level.
Both category classifiers answered 100%, with 95.7% and 95.4% precision respectively.
Pattern logistic's weakest class was checked (F1 0.294); floral-like was strongest
(F1 1.000 on 68 holdout examples), not evidence of universal floral recognition.

Classical/SAM/DINO/mapper/resolver traces completed for 72 external images without
stage errors. Full-pipeline Qwen semantics were NOT_EVALUATED in those traces;
the separate task-specific Qwen baseline above must not be conflated with them.
The gallery contains 60 classifier-selected examples and 12 independent audit
examples, not 60 human-verified best/partial/worst pipeline judgments.

An assistant visual audit of the 12 outcome-independent IndoFashion images found:
person pixels included in 10, surfaces merged in 7, noisy decorative regions in 6,
missed decorative regions in 6, wrong pattern in 5, missed surfaces in 4, wrong
color in 3, and oversegmentation in 3. These overlap and are neither human ground
truth nor real-shop failure rates. SAM mask correctness was not independently
rated. Category failure did not erase independent surface/color observations.

Two manually marked watermark occlusions changed one logistic prediction and
neither MLP prediction. One also changed surface count. Occlusion removes visual
content as well as writing: this is sensitivity, not proof of text reading.
Paired Qwen inference did not complete and remains NOT_EVALUATED.

**Decision: (1) collect better surface masks**, on consented real Threadflo-style
photographs. External category recognition is already promising, while surface
isolation/grouping needs evaluation and the current real-photo benchmark is empty.
No model is promoted, no LoRA is justified, and real-domain degradation is unknown.

Verification: 18 harness tests passed, TypeScript `--noEmit` passed, and source
integrity checks passed for 106,183 files (including direct-image SHA verification).
The static report passed Chromium checks at desktop 1440×1000 and mobile 390×844:
72 cards, all 216 images decoded, working metric expanders, no console errors or
horizontal overflow. Latencies mix cold/warm execution and concurrent workload;
they are diagnostic measurements, not controlled hardware comparisons.

## Real PDF photo recovery (`v0-real-pdf`)

This extends the same manifest, duplicate clustering, pixel boundary, pipeline,
candidate classifiers, manual reviews, text-sensitivity system and report. It is
not invoice OCR, document classification, a separate model stack or fine-tuning.
The measured `v0-first` results are preserved. PDF commands refuse that run ID.

### Tools already installed

Poppler `pdfinfo`, `pdfimages` and `pdftoppm` provide bounded subprocess parsing,
original JPEG extraction where available, lossless decoded raster extraction and
fallback rendering. Existing Pillow/NumPy/OpenCV/psutil provide pixel filtering,
region proposals and memory monitoring. No dependency was installed or downloaded.
Optional installed `pdfplumber` in the bundled Codex Python runtime supplies image
object IDs and placement geometry only. It never extracts or returns page text.
Set `THREADFLO_PDF_GEOMETRY_PYTHON` to another existing Python with pdfplumber if
needed. Without it, placement is explicitly unavailable; image dimensions/PPI and
page dimensions conservatively identify page-sized raster objects.

### Workflow

```sh
.venv-vision/bin/python -m scripts.vision_benchmark.extract_real_pdfs --run-id v0-real-pdf
.venv-vision/bin/python -m scripts.vision_benchmark.review_real_assets --run-id v0-real-pdf
# Open http://127.0.0.1:3038/ and save eligibility / polygon reviews locally.
.venv-vision/bin/python -m scripts.vision_benchmark.evaluate --run-id v0-real-pdf --dataset real
.venv-vision/bin/python -m scripts.vision_benchmark.text_sensitivity --run-id v0-real-pdf
.venv-vision/bin/python -m scripts.vision_benchmark.report --run-id v0-real-pdf
.venv-vision/bin/python -m scripts.vision_benchmark.check_sources --pdf-run-id v0-real-pdf
npm run test:vision-benchmark
```

`extract_real_pdfs --refilter` reapplies pixel filters to cached assets without
parsing PDFs again; it rechecks source SHA256 first. `review_real_assets --refresh`
reapplies saved reviews and regenerates the run-local manifest/annotations.
`--import-reviews path.jsonl` validates and imports local review records.
Optional `evaluate --qwen-limit N` enables existing visual-only semantics on N
selected photos. Qwen is not necessary for surface/color analysis or DINO output.
PDF-derived pattern/category predictions reuse trusted `v0-first` artifacts and
their original validation thresholds; they do not fit new models or invent labels.

### Extraction and eligibility gates

1. Hash the PDF, enumerate pages and embedded raster occurrences, record xref,
   dimensions, color mode, compression and available placement rectangles.
2. Extract original JPEG bytes where supported or decoded lossless raster pixels.
   Preserve extracted bytes separately and normalize upright RGB pixels in neutral,
   content-addressed `benchmarks/cache/pdf-assets/<pdf-sha>/` files.
3. Filter tiny assets, extreme aspect ratios and low-entropy graphics. Blank margins
   are ignored only when calculating entropy; the actual photograph is NOT cropped.
   Multi-surface, folded, partial and unknown-category photographs are not rejected
   for those properties. Rejected assets remain visible in the review's All view.
4. Withhold page-sized raster objects. If direct recovery yields no usable candidate,
   render at requested 220 DPI, capped at 3,200 pixels per side, then propose bounded
   continuous-tone regions. No OCR boxes, labels or page headings are used. Entire
   page components covering over 85% of the render are withheld. Region proposals
   are conservative and can miss photos: they always require review. No complete
   page is silently approved as a garment image.
   Rendered-crop approval additionally requires explicit confirmation that the
   crop preserves the complete photograph and its multiple textile surfaces.
5. Run existing SHA/pixel-hash/pHash duplicate clustering. Keep every occurrence's
   page/source provenance, but only one representative can enter main evaluation.
   `source_group_id` preserves page membership separately from duplicate identity.
6. Reviewer selects PRODUCT_PHOTO / NOT_PRODUCT_PHOTO / UNCERTAIN, independently
   of VISUAL_BENCHMARK_ELIGIBLE / TEXT_SENSITIVITY_ONLY / EXCLUDE / pending review.
   No garment category is requested at this gate. All assets begin unapproved.

Visible writing is true/false/null (unknown). `text_boxes` are normalized
`[x,y,width,height]`, consistent with the existing manual text-sensitivity system.
They are never transcribed. Eligible photos may contain embedded writing, but it
is not ground truth. Neutral-box comparisons measure occlusion sensitivity, not
proof that a model read text. Text-sensitivity-only assets do not enter the main
real-image evaluation. Surrounding PDF text never reaches a vision component.

### Local review and masks

The review page offers candidate filtering, dimensions/provenance/duplicate status,
eligibility, optional non-category image-form tags, quality ratings and visible-text
boxes. After approval, draw a coarse polygon per textile surface; select it to drag
vertices, edit optional ground color/group/visibility, or delete it. Relationships
default to unknown. Save persists to local JSONL; reloading restores polygons.
Image-load transitions clear the old canvas and prevent annotating stale pixels.

The page binds only to `127.0.0.1`, has no production auth or cloud calls, validates
Host/Origin and requires an unpredictable review token for writes. Source PDFs
and arbitrary filesystem paths are not HTTP routes. Review changes have a local
history file. Reviewer provenance distinguishes `human_verified` masks from
`assistant_draft`; neither grants training permission.

Run-local generated files (already covered by `.gitignore`):

- `pdf-extraction.json`: per-PDF counts, limits, failures, timing and SHA integrity.
- `pdf-candidates.jsonl`: every recovered occurrence, filters and duplicate groups.
- `asset-reviews.jsonl`, `asset-review-history.jsonl`: eligibility and annotation edits.
- `real-manifest.jsonl`: reviewed manifest snapshot, separate from `v0-first`.
- `surface-annotations.jsonl`: original dimensions/hash, normalized polygons,
  optional surface metadata and reviewer status; see `surface-annotation.schema.json`.
- Existing `manual-reviews.jsonl`, `results.jsonl`, `summary.json`, gallery and report.

Rights remain `unknown`, `production_training_allowed=false`. Group/split metadata
does not authorize training. No Passport record, queue job or reviewed knowledge
is changed. Only future permission-cleared, human-verified masks could support a
separate supervised segmentation experiment.

### Parser limits

512 MiB PDF input; 200 pages; 5,000 image occurrences; 64 objects/page; 16 million
decoded pixels/image; maximum image side 12,000; aggregate declared pixels below
900 million; render side at most 3,200; at most 24 proposed regions/page.
Each parser process has a 150-second wall deadline, 120-second CPU limit, 512 MiB
single-file output limit, 128 descriptors and a 3 GiB resident-memory watchdog.
On platforms supporting it, a 3 GiB virtual-memory limit is also applied; macOS
refuses RLIMIT_AS, so resident memory is polled instead. Polling can briefly
overshoot; this is defense-in-depth, not a claim of perfect parser isolation.
Corrupt/encrypted/oversized assets are recorded as failures, not sent to models.
No shell interpolation, embedded JavaScript, attachment launch or link following.
Every parsed source PDF is rehashed after extraction and in integrity verification.

### First real PDF run: measured decision

Inspected only `datasets/real/CS 21-4-26.pdf`: 145 pages, 2,304 raster occurrences,
2,196 distinct object IDs. Recovered 2,304 raster assets: 2,292 candidates and 12
low-entropy placeholder exclusions. Duplicate detection found 108 copies in 88
non-singleton groups, leaving 2,195 unique photo candidates. One fallback page
(145) yielded zero crops. No extraction failures. PDF SHA256 unchanged.

Sixteen deterministic unique candidates received explicitly assistant-only visual
eligibility and quality audits; all 16 completed classical/SAM/DINO/mapper/resolver.
2,179 unique candidates remain pending (2,276 unreviewed candidate occurrences).
No human eligibility/quality review or real surface-mask annotation is claimed.
The one narrow-photo false rejection found during QA was recovered by the blank-
margin-aware entropy fix; this did not crop its source pixels.

Overlapping form tags among the 16: 13 folded textiles, 8 multi-surface, 2 partial
garments, 2 close-ups, 1 full garment, 15 category-ambiguous views. These are not
category labels and are not model inputs.

Assistant ratings of classical proposals (SAM mask accuracy independently unmeasured):

| Observation | Result across 16 reviewed photos |
| --- | --- |
| Surface discovery | 15 partial, 1 wrong |
| Surface grouping | 1 correct, 8 merged, 7 oversegmented |
| Foreground isolation | 1 correct, 15 background included |
| Color | 6 correct, 6 partial, 4 wrong |
| Pattern arrangements | 11 partial, 5 wrong |
| Decorative regions | 14 partial, 2 useless |
| Category / unsupported-claim accuracy | Not evaluated |

Top overlapping real-only tags: BACKGROUND_INCLUDED 15, DECORATIVE_REGION_MISSED
10, SURFACE_MERGED 8, SURFACE_OVERSEGMENTED 7, DECORATIVE_REGION_NOISY 7,
PATTERN_WRONG 5, COLOR_WRONG 4, SURFACE_MISSED 3. These are small assistant-audit
counts, not adjudicated human performance rates. External rates remain separate.

Fifteen of the 16 photos visibly contain writing. Two manually boxed occlusion
comparisons left both DINO pattern and both category classifier answers unchanged;
surface/color outputs changed in both (one surface count changed 4→5). This is not
evidence that Qwen ignores writing: Qwen and its paired tests were NOT_EVALUATED.
Category strength and significant DINO degradation versus IndoFashion cannot be
established without legitimate real-image labels; confidence is not accuracy.

Principal next action: **collect human-verified textile surface masks**, prioritizing
foreground/background boundaries, folded/layered pieces, pale textiles and decorative
borders on these approved real photos. Current evidence supports a surface-quality
problem, but does not establish a numerical category-vs-segmentation comparison.
Human surface masks created in this run: **0**. No fine-tuning or model promotion.

### PDF extension verification and changed files

The PDF extension adds `extract_real_pdfs.py`, `pdf_placements.py`,
`review_real_assets.py`, `real_review.html`, `real_predictions.py`, `pdf_report.py`,
`pdf_tests.py` and `surface-annotation.schema.json` under `scripts/vision_benchmark`.
It updates the existing `core.py`, `evaluate.py`, `manifest.schema.json`,
`report.py`, `text_sensitivity.py`, `check_sources.py`,
`scripts/vision-benchmark-pipeline.ts`, the benchmark test command in `package.json`,
and this README. Existing benchmark `.gitignore` rules already exclude all new
generated assets, reviews, caches and reports. Unrelated pre-existing edits were
not reverted or incorporated into the task.

Tests include embedded JPEG, surrounding text isolation, multiple images, tiny
logos, reused-object duplicates, flattened-page fallback, text-heavy negatives,
intact multi-surface pixels, malicious dimensions, corrupt PDFs, source hashes,
eligibility gating, polygon validation/persistence, rendered-boundary confirmation,
text-only exclusion, blank-margin regression and historical-run protection.
The combined suite has 36 passing tests; TypeScript `--noEmit` and diff checks pass.

Browser plugin was unavailable; installed Playwright Chromium was used at desktop
1440×1000 and mobile 390×844. Page identity, nonblank rendering, console health,
no error overlays and responsive bounds passed. Synthetic-only UI tests saved and
reloaded a polygon/text box, refined a vertex, and verified tokenless writes return
403. The real report loaded all 16 cards / 48 images, with working detail toggles.
Screenshots were visually inspected. UI test masks are not real dataset annotations.
Remaining risks: no human mask ground truth, no adjudicated real categories, no
Qwen real evaluation, no Safari/Firefox QA, and conservative fallback can miss or
poorly frame images (hence its mandatory boundary review).

Measured extraction took 303.7 seconds for the 203.6 MB PDF on this host. The 16
real runs averaged about 0.92 s classical + 2.00 s SAM/DINO wall time (cold/warm
mixed); mapper/resolver averaged about 3.3 ms combined. These are diagnostic host
timings, not a controlled speed comparison. PDF/raw/normalized caches occupy about
1.0 GiB locally. No production request path or production latency was changed.

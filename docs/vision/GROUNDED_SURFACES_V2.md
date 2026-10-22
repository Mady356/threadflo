# Grounded surfaces benchmark v2

This is a benchmark-only proposal/grouping/internal-region experiment. It does
not fine-tune anything or change Product Passport, production selection, or queues.
Historical `v0-first`, `v0-real-pdf`, and `v1-pretrained-bakeoff` are not overwritten.

## Measured result

Completed 518 development comparisons (74 images × seven prompts), followed by
one frozen holdout pass on 23 images. Prompt G, **piece of fabric**, won development.
All 541 final proposal comparisons and 97 postprocessing records succeeded.
Initial environment-setup failures remain recorded separately, not erased.

| Holdout output | Foreground IoU | Visible-patch recall | Patch precision | Non-textile leakage |
|---|---:|---:|---:|---:|
| Current Threadflo surfaces | 73.7% | 27.2% | 17.4% | 14.7% |
| Existing SAM2 proposals | 79.9% | 72.1% | 39.8% | 19.5% |
| Grounding DINO → existing SAM2 | 94.0% | 89.5% | 81.9% | 4.2% |
| Fixed color+DINO+texture grouping | 94.0% | 85.1% | 93.5% | 4.2% |

Relative to existing SAM2 proposals, grounded proposals improve foreground IoU
by 14.1 percentage points (paired within-cohort bootstrap interval +9.8 to +18.6),
patch recall by 17.4 points, and reduce leakage by 15.3 points. Geometric merge
falls from 47.1% to 30.8%, and split diagnostics from 78.3% to 39.1%. These are
mask-based diagnostics, not physical-identity accuracy. The fixed grouping rule
reduces split diagnostics further to 15.2%, but raises merge to 34.8% and lowers
patch recall. Without human physical IDs, this tradeoff is not a grouping win.

The six multi-surface holdout photos have 92.8% foreground IoU but only 68.1%
patch recall, versus 97.1% recall on 17 folded-textile photos. Whole-textile
coverage is substantially stronger than separating all visible surfaces.
There are no person-present or explicit-background-negative holdout examples;
person/background-specific rejection cannot be concluded from union leakage.

| Internal-region source | Region recall at IoU ≥ .5 | Positive-pixel recall | Proposals/image |
|---|---:|---:|---:|
| Current classical | 0.0% | 0.9% | 61.7 |
| Color/texture partitions | 30.4% | 96.6% | 4.3 |
| DINO patch partitions | 34.8% | 96.6% | 4.3 |
| SAM2 internal subregions | 21.7% | 55.0% | 2.0 |
| Hybrid | 39.1% | 96.7% | 9.7 |

Grounded parent masks contain 97.5% of annotated decoration pixels. Yet hybrid
proposals miss a region-level match in 14/23 images. High positive-pixel coverage
is not evidence of precise or useful decoration: partitions cover most of the
textile, and precision/noise/usefulness cannot be measured from partial positives.

Recorded full candidate component sum: mean 6.64 s, p50 6.05 s, p95 11.28 s,
including initialization and all rule experiments. Grounding-only warm inference:
p50 1.89 s, p95 2.98 s (22 images). Proposal wall time averages 4.16 s.
Historical baseline total averages 4.86 s; this is not a controlled speedup test.
No warm end-to-end or warm SAM timing is claimed.

**One architecture recommendation: B.** Retain Grounding DINO → existing SAM2
as the next benchmark proposal path; collect physical-surface group IDs using
the prepared 40-image development queue before selecting a grouping rule.
Do not promote to production. Decoration remains a separate unresolved problem.

Training decisions remain **MAYBE — more labels needed**, separately for surface
proposal (broader real-domain confirmation), grouping (explicit physical IDs),
decoration (exhaustive regions and usefulness), pattern (real-domain pattern
truth), and category (real-domain category truth). No subsystem was fine-tuned;
this run does not justify a global training decision.

The full report and all 23 holdout comparison cards are at
`benchmarks/results/v2-grounded-surfaces/report.html`; machine-readable evidence
is in the adjacent `summary.json` and `results.jsonl`.

Verification: 66 benchmark tests passed; source PDF SHA256 and historical v1
file hashes are unchanged. All 161 distinct report image assets exist. Browser
QA checked the final report at 1280 px and 390×844, all 23 cards, gallery-anchor
navigation, expandable details, and no warning/error console entries. Mobile
panels reflow into two columns without page-level horizontal overflow. The local
40-image review page loads and exposes the physical-group field without writing
new annotations during QA. Cross-browser testing and a new human grouping audit
remain outstanding.

## Cohort and protocol

`v2-grounded-surfaces` freezes the same 97 human-confirmed real photographs,
74 development and 23 holdout, including their original duplicate-group IDs.
Source annotations are coarse assistant drafts explicitly confirmed by the user,
not independently blind human delineation. All images come from one source PDF.
The harness hashes every file in the historical v1 run and verifies it is unchanged
when reporting. Baseline traces are copied, not rerun or secretly improved; their
metrics are revalidated exactly. Historical timing is clearly labeled as such.

Only image pixels and fixed developer prompts enter candidate inference. No OCR,
PDF text, source names, seller labels, category metadata, or human masks are
provided. Written pixels can still affect a visual backbone; this does not claim
perfect text immunity. Human text/uncertain polygons are excluded only in scoring.

Grounding DINO Tiny: `IDEA-Research/grounding-dino-tiny`, pinned revision
`a2bb814dd30d776dcf7e30523b00659f4f141c71`, local safetensors with SHA256 recorded.
Its official model card identifies Apache-2.0 licensing:
[model card](https://huggingface.co/IDEA-Research/grounding-dino-tiny).
No new public datasets are downloaded.

Seven development prompts are fixed: fabric; textile; garment; clothing;
fabric + textile; garment + textile; piece of fabric. Each is lowercase and
period-separated. Detector input uses shortest edge 640 / maximum edge 1024,
box/text thresholds .25, box NMS IoU .85, maximum 12 boxes. All valid retained
boxes—not just the best one—are passed to the existing `run_sam` implementation.
Mask duplicates use IoU .9; existing SAM area/validity safeguards are unchanged.
SAM masks provide geometry, not category, component, or craft evidence.

Selection requires all seven configurations to complete the identical development
cohort. Utility is fixed before results: `.5*foreground_IoU + .25*patch_recall +
.25*patch_precision - .1*geometric_merge_rate - .1*geometric_split_rate`.
Lexical prompt ID breaks ties. `selected-config.json` freezes the identity and
development-results hash before holdout. Only that prompt runs on holdout, once;
interrupted runs resume missing observations, not completed predictions.

The report's conservative usefulness gate compares against **existing SAM2
proposals**, not only the weaker grouped classical output: at least +3 percentage
points foreground IoU or +10 points patch recall, no more than +5 points leakage,
no more than -5 points recall, +10 points geometric merge/split, and recorded
candidate component compute no more than 3× historical baseline total. The latter
sums detector/SAM initialization+inference and full postprocessing, not cached wall
time; it is not a controlled same-session speedup comparison. This is a practical
screen, not statistical significance or a production-promotion authorization.

## Environment and commands

The local `.venv-benchmark-grounded` is separate. It reads the existing installed
vision packages through a `.pth` file using `site.addsitedir`; no installs or edits
were made inside `.venv-vision`. This is process isolation with a shared read-only
dependency installation, not a hermetic package copy. Do not install/upgrade
packages in the shared environment. A portable deployment should independently
provision the recorded versions and the same official SAM2 source/checkpoints.

Local versions: Python 3.13, torch 2.14.0, torchvision 0.29.0, transformers 4.57.6,
huggingface-hub 0.36.2. Model inference is offline and CPU-only in this run.
Grounding initialization happens once per process. The existing SAM2 function
reloads its predictor per call; SAM initialization and inference are separate,
and the harness does not claim a measured warm-model SAM latency.

Run from repository root:

```sh
export PYTHONPATH="$PWD/scripts"
export PYTHONDONTWRITEBYTECODE=1 HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1
export THREADFLO_VISION_DEVICE=cpu OMP_NUM_THREADS=4 LOKY_MAX_CPU_COUNT=4
.venv-benchmark-grounded/bin/python -m scripts.vision_benchmark.grounded_surfaces --phase prepare
.venv-benchmark-grounded/bin/python -m scripts.vision_benchmark.grounded_surfaces --phase development
.venv-benchmark-grounded/bin/python -m scripts.vision_benchmark.grounded_postprocess --phase development
.venv-benchmark-grounded/bin/python -m scripts.vision_benchmark.grounded_surfaces --phase holdout
.venv-benchmark-grounded/bin/python -m scripts.vision_benchmark.grounded_postprocess --phase holdout
.venv-benchmark-grounded/bin/python -m scripts.vision_benchmark.report --run-id v2-grounded-surfaces
.venv-benchmark-grounded/bin/python -m scripts.vision_benchmark.grouping_queue --serve --port 3042
```

Model provisioning is a separate authorized step, not an inference side effect.
The generic `Candidate` interface is exposed by
`candidates.grounding_dino_sam2.GroundingDinoSAM2Candidate`; use its
`experiment(prompts)` method with `base.run_candidate`. That experiment includes
the full detector/SAM/config identity in the shared cache key.
All generated images, masks, model files, caches, outputs, and reviews remain
gitignored. The script import path is needed by the existing vision worker's
standalone imports. Checkpoints are never fetched by production.

## Surface grouping

Six deterministic complete-link strategies: color only, DINO only, color+DINO,
color+DINO+texture, current Threadflo rule thresholds ported to candidate-mask
means, and a weighted rule. Pairwise features include LAB distance, DINO cosine,
texture histogram distance, centroid distance, relative area, adjacency, overlap,
and fixed prompt consistency. Unsupported boundary/motif similarity is null.
No category is required. Fixed thresholds live in `candidates/surface_rules.py`.

The unchanged production grouper's output remains a separate baseline. Its rule
port is not called identical production behavior: its input representation differs.
Color+DINO+texture is the predeclared display path, not a measured identity winner.
The 448×448 DINO input produces a 32×32 grid through the same pinned DINOv2 loader;
mask features pool only cells inside predicted masks. Coarse grid resolution and
global attention can limit thin-region representation.

No physical group IDs exist in the frozen truth. Therefore visible-patch matching
and geometric merge/split can be scored, but physical grouping precision/recall/F1
cannot. The evaluator supports explicit IDs and reports conditional pair metrics
on raw matched patches, always alongside proposal recall. It does not create
identity truth from color, page, DINO similarity, or category.

The 40-image development review snapshot is separate:
`v2-grounded-surfaces-grouping-review`. It prioritizes multiple annotated patches
then stable hash order, without inspecting candidate outcomes. Open the existing
review UI, choose **Approved unique photos**, select each textile polygon, and
assign equal group IDs only to patches of the same physical textile. Different
textiles receive different IDs; uncertainty stays blank. Saving never alters the
frozen evaluation snapshot. After review, run `python -m
scripts.vision_benchmark.grouping_queue --score` and regenerate the report. This
adds a separately hashed development-only human-grouping evaluation. It imports
only explicit IDs, not revised polygons, ignored areas or masks. If geometry was
edited, create a new mask-scoring snapshot instead. Original results stay intact.

## Decorative regions and background

Sources: unchanged classical, LAB/texture change partitions, DINO patch clusters,
existing SAM2 refinement of internal color/texture boxes, and a bounded hybrid.
New proposal sources operate inside automatically predicted grouped textile
surfaces, not human ground-truth surfaces. They generate neutral **unknown**
internal regions; they do not claim neckline/pallu/hem or infer ornament semantics.
Three deterministic clusters per surface, minimum 2.5% area, maximum 85%, bounded
proposal counts, deduplication, and parent-mask clipping replace tiny independent
motif fragments. Decoration proposals can never become root textile surfaces.

Positive-region recall, matched IoU, positive-pixel recall, proposal count, and
missed-positive rate are measured. Current labels are not exhaustive; precision,
noise, and useful-region rates remain null. The evaluator only enables precision
when a future annotation explicitly declares exhaustive decoration coverage.
Usefulness still requires separate human ratings. No improved usefulness is
claimed from positive overlap alone.

A fixed background-rejection ablation intersects grounded masks with current
baseline textile support. Border-touching masks are not removed wholesale.
Explicit background/person leakage is measured only where corresponding human
negative masks exist; non-textile union leakage has a different denominator.
No human-parsing model is installed. Existing human-confirmed image-form tags
support subgroup descriptions only when at least five holdout images are present.

## Artifacts, caching, and limitations

The run writes standard `results.jsonl`, `summary.json`, and `report.html`, plus
separate raw detections, SAM masks, pair features, grouped masks, decoration masks,
protocols and frozen choice. The full holdout gallery includes original, human
mask, baseline, detector boxes, refined masks, grouped masks, and decoration.
Failures remain explicit and do not stop baseline scoring or production queues.
Initial environment failures are retained under `development-attempts/`.

Detection cache keys include pixels/dimensions, official model/revision/checksum,
adapter and SAM source hashes, package versions, thresholds and prompt. SAM box
caches include pixels, coordinates and SAM identity. Group/decoration caches add
the rule code/config, mask bytes and baseline support. Dense features are cached.
Cache-hit wall times are not advertised as uncached model latency; shared SAM
batch timings must not be summed across prompt configurations.
An optional development-only cache warmer processes a disjoint tail of 20 images
concurrently with the scoring runner. Per-image file locks prevent duplicate
writers. Development timings therefore include shared CPU contention and are not
a controlled isolated-hardware speed comparison; the holdout runner is sequential.
Parent-mask coverage of decoration positives is also recorded, separating an
upstream missing-surface ceiling from internal-region proposal misses.

Tests:

```sh
.venv-benchmark-grounded/bin/python -m unittest scripts.vision_benchmark.tests \
  scripts.vision_benchmark.pdf_tests scripts.vision_benchmark.bakeoff_tests \
  scripts.vision_benchmark.grounded_tests
.venv-benchmark-grounded/bin/python -m scripts.vision_benchmark.check_sources --pdf-run-id v0-real-pdf
```

## Prepared later candidates — NOT EVALUATED

**DINOv3:** official `facebook/dinov3-vits16-pretrain-lvd1689m`, ViT-S/16,
384-dimensional embedding and dense patch tokens (four register tokens excluded).
Custom DINOv3 license, not assumed Apache/MIT. Transformers ≥4.56 supports it;
the official research stack uses Linux and torch ≥2.7.1. The prepared adapter uses
an explicitly provisioned local safetensors directory, CPU, and a supplied revision.
An accelerator is optional for this small inference adapter; actual memory/latency
remain unmeasured. Do not confuse published training H100 usage with a minimum
inference requirement. Sources: [official repo](https://github.com/facebookresearch/dinov3),
[model card](https://huggingface.co/facebook/dinov3-vits16-pretrain-lvd1689m).

**SAM3:** official [repository](https://github.com/facebookresearch/sam3),
`facebook/sam3` / `sam3.pt`, SAM License. Official prerequisites currently specify
Python ≥3.12, torch ≥2.7, CUDA ≥12.6; its install example uses torch 2.10/cu128.
Checkpoint access requires the user's authorized acceptance/access. No gated
checkpoint is downloaded and no agreement is accepted here. Mac stack unchanged.
The prepared Dockerfile uses Python 3.12, official cu128 PyTorch wheels and a
mandatory official commit.
It has **not been built or runtime-tested**; freeze image digest/dependency lock
and checkpoint checksum before the later measured run. VRAM minimum is not claimed.
Source: [official installation guide](https://github.com/facebookresearch/sam3#installation).

Example future commands (only after authorized local checkpoint provisioning):

```sh
python -m scripts.vision_benchmark.candidates.future --model dinov3 \
  --checkpoint /approved/local/dinov3 --revision OFFICIAL_COMMIT \
  --input benchmarks/cache/pipeline-inputs/IMAGE_SHA.png \
  --output benchmarks/results/FUTURE_RUN/dinov3.json
docker build -f scripts/vision_benchmark/candidates/SAM3.Dockerfile \
  --build-arg SAM3_COMMIT=OFFICIAL_COMMIT -t threadflo-sam3-benchmark .
docker run --rm --gpus all --network none \
  -v "$PWD:/workspace:ro" -v "$PWD/benchmarks:/workspace/benchmarks" \
  -v /approved/local/sam3:/checkpoints:ro threadflo-sam3-benchmark \
  --model sam3 --checkpoint /checkpoints/sam3.pt --revision OFFICIAL_COMMIT \
  --prompt textile --input benchmarks/cache/pipeline-inputs/IMAGE_SHA.png \
  --output benchmarks/results/FUTURE_RUN/sam3.json
```

Expected future output: explicit status, model/revision, pixel hash, device,
separate init/inference timing; SAM3 adds original-size row-run masks, boxes,
scores and fixed prompt; DINOv3 adds dimension, embedding and patch features.
Prepared adapters do not count as evaluated candidates or evidence for promotion.

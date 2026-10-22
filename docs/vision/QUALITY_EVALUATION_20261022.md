# Vision correctness and quality evaluation — 22 October 2026

Branch: `codex/vision-quality-evaluation-fixes`. Existing local vision work is
preserved in baseline commit `11bc1c8`; the following changes are separate from it.
Production model weights and model selection are unchanged.

## Correctness fixes

The garment worker now finalizes semantic stage status before interpretation
clones the decomposition. Successful and invalid subprocess responses are tested
through `analyseGarmentBytes`, including the final published preview.

Instance matching now maximizes the number of pairs meeting IoU >= 0.5, then
their valid-pair IoU sum. Sub-threshold edges cannot displace valid matches or
influence the IoU tie-break. The old failure has an explicit mask regression.

`v7-matching-rescore-20261022-r3` rescored 1,802 saved baseline, grounded,
grouping and decoration comparisons. Two development comparisons from one
photograph each recover one valid match (existing SAM proposals and DINO-only
grouping). Other development assignments can choose a higher valid-pair IoU.
Holdout match counts are unchanged. The frozen Grounding DINO/SAM2 prompt choice
and its 94.0% foreground IoU / 89.5% visible-patch recall remain unchanged.
These are evaluator corrections; no segmentation model was retrained.

## Motif gate

The new pixel-only gate requires at least 24 native pixels on the shorter side,
576 native pixels of area, two independent other repeat sightings, existing
parent/ignore/contrast/detail checks, and a conservative salient-border check.
The query itself and overlapping rotated sightings do not count as independent
repeats. Selection favors support and cleaner margins, then retained native
information, without bonuses for a refinement method or a smaller crop.

These thresholds are development heuristics. Complete semantic motif boundaries,
glare rejection, and mask correctness still require human evaluation.

Fresh SAM/DINO refinement ran on the same 16 source photographs / 32 reviewed
seeds in `v7-motif-quality-20261022-r2`. All 32 original crop files and the approved
review snapshot are byte-identical to v6. On those exact judged original crops:

| Approved review category | Count | Old gate passes | New gate passes |
|---|---:|---:|---:|
| provisional_keep | 4 | 3 | 3 |
| needs_better_crop | 18 | 17 | 1 |
| reject_as_motif | 7 | 5 | 0 |
| duplicate_proposal | 3 | 3 | 1 |

Across all crop variants, selected seeds fall from 28 to 6. After the existing
approved exclusions and geometric deduplication, unverified candidates fall
from 18 to 4. A new SAM variant from one rejected seed still passes the automatic
gate; it has no new human judgment and is removed by the existing approved
exclusion. Three provisional keeps remain available; the fourth still lacks
adequate repetition evidence.

The measured gain is more conservative filtering of already-reviewed original
crops. New-crop acceptance, whole-image discovery recall, exact motif identity,
and colorway retrieval remain unmeasured. No new human labels are asserted.

## Qwen evaluation

The evaluator now distinguishes JSON parse errors, truncated output, schema
errors, invalid vocabulary, valid UNKNOWN answers and inference failures. A
finite-token JSON decoder remains available with `--decoder constrained`.

The primary challenger uses one forward pass to score seven explicit option
letters (six task labels plus UNKNOWN), then constructs the bounded result in
code. This changes the task interface; it does not train or replace Qwen2-VL-2B.
Conditional option scores are uncalibrated and are never identity probabilities.

The comparison freezes all 86 pattern and 85 category images previously completed
by the legacy evaluator. Image bytes are verified; model inputs contain only
pixels and the fixed visual classification prompt. It compares saved legacy
predictions against fresh choice-scoring predictions. This is a public-data
interface experiment on previously inspected subsets, with no claim of an
independent full-holdout or retailer-photo result. Runtime is descriptive; no
controlled hardware speedup comparison is made.

The final run requested 171 images and completed 170 with valid outputs. One
category image (`7a73fb6cb72e9769f453ae48`) exceeded the 120-second request limit
on both its original attempt and one explicit retry. The 170 successful
observations were preserved exactly. `first-pass/` retains the complete first
pass, including its failed record and runtime; retry timing is a separate
invocation. Accuracy comparisons use exactly the same completed image IDs:

| Task | Matched images | Legacy Qwen macro-F1 | Choice Qwen macro-F1 | Frozen DINO logistic macro-F1 |
|---|---:|---:|---:|---:|
| Six-class pattern | 86 | 0.0928 | 0.7925 | 0.6878 |
| Six-class category | 84 | 0.4840 | 0.9111 | 0.9530 |

Pattern accuracy improves from 4/86 to 75/86. Category accuracy improves from
35/84 to 77/84. Valid structured outputs improve from 10/86 to 86/86 for pattern
and 61/84 to 84/84 for category; valid UNKNOWN answers are included in format
validity, while inference failures remain outside that denominator. The new
category path abstains once. Option scores remain uncalibrated.

Qwen now leads this matched pattern comparison, while DINO remains stronger on
category. This is evidence of better system behavior from the evaluation
interface, with frozen weights and unchanged taxonomy. Retailer-photo transfer,
full-holdout performance and optional production semantic interpretation require
their own evaluation. Local cold-start and inference spikes, including the
repeated timeout, prevent a latency reliability claim.

All files in the existing Qwen checkpoint manifest were checksum-verified against
revision `895c3a49bc3fa70a340399125c650a463535e71c`.

Aggregate evidence: `benchmarks/results/v7-vision-quality-final-20261022/summary.json`.
The adjacent `QUALITY_EVALUATION_20261022.json` is a compact, committed summary;
raw images, weights and generated galleries remain excluded from Git.

Verification passed: 138 deterministic Python tests, the successful/invalid
semantic-stage worker regression, the persistent-worker protocol regression,
TypeScript `--noEmit`, and whitespace validation. The original checkout's source
edits are preserved.

## Reproduction

Use the existing approved offline runtimes and model mounts. Each command
requires an unused output ID when code, cohort or configuration changes.

```sh
npm run test:vision-benchmark
npm run test:vision-worker-stage
npx tsc --noEmit --incremental false

PYTHONDONTWRITEBYTECODE=1 .venv-vision/bin/python -m scripts.vision_benchmark.rescore_matching --run-id NEW_MATCHING_RUN

PYTHONPATH=scripts PYTHONDONTWRITEBYTECODE=1 HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1 THREADFLO_VISION_DEVICE=cpu .venv-benchmark-grounded/bin/python -m scripts.vision_benchmark.motif_v6 --run-id NEW_MOTIF_RUN --archive benchmarks/reviews/v5-human-reviewed-motifs/b0a3c63e3a1e0a1da868c865f9ff99a9b90c8f196f9770fd5bc53c933ea2ad53/original-approved-package.zip

PYTHONDONTWRITEBYTECODE=1 HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1 THREADFLO_VISION_DEVICE=mps .venv-vision/bin/python -m scripts.vision_benchmark.qwen_evaluation --run-id NEW_QWEN_RUN

PYTHONDONTWRITEBYTECODE=1 .venv-vision/bin/python -m scripts.vision_benchmark.quality_comparison --run-id NEW_COMPARISON_RUN --motif-run NEW_MOTIF_RUN --qwen-run NEW_QWEN_RUN --matching-run NEW_MATCHING_RUN
```

The deterministic unit suite uses private temporary output, including when
runtime/data directories are symlinked into an isolated worktree. The Node
pipeline fixture retains its required `benchmarks/` output boundary. No test
requires model downloads or production access.

Failed setup attempts are preserved: the first motif run encountered a NumPy
integer serialization error; the first two matching attempts were superseded
while fixing result decoding/tie-break behavior. The original Qwen JSON-generation
attempt timed out on its first fresh request and was interrupted during restart.
Their output directories remain separate from the completed experiments.

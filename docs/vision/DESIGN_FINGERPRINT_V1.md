# Design fingerprint v1 — offline experimental memory

## Scope and audit

This implements stages 1–2 as an offline experimental MVP plus a human-review
and label-gated evaluation path for stage 3. It does **not** finish human
evaluation or stages 4–6. No foundation model was added/trained; no production
facts, queues, navigation, schemas, identities or database rows were changed.

Audited existing infrastructure:

- `scripts/vision_benchmark`: frozen v0–v4 findings, existing DINO loader/batches,
  dense patch cache, Grounding DINO/SAM masks, observed Lab palettes, review
  server, duplicate/split groups and local result storage.
- `workers/ai/README.md`: the existing Node garment worker consumes leased jobs
  and invokes separate model processes. A future fingerprint stage belongs in
  that durable workflow, not in an upload request or a competing queue.
- `lib/visual-decomposition`: versioned surface candidates, observations,
  spatial relationships, separate 64D explicit and 384D DINO embeddings.
  Production surface grouping is not the frozen grounded benchmark candidate.
- `lib/smart-capture/profile.ts`: model observations append as suggestions;
  manual/review events are separate and revision-guarded.
- `lib/passport/resolved.ts`, `media.ts`, `contract.ts`: reviewed facts win at
  their exact scope; image access uses product-authorized API paths. An image's
  similarity does not establish its product association.
- Migration 016 already defines `visual_pipeline_runs`, `visual_regions`,
  `visual_observations`, `visual_embeddings`, model artifacts, relationships and
  human corrections with tenant-scoped reads. Vectors have recorded dimensions;
  future indexed collections must also isolate encoder/preprocessing versions.
- Migration 030 defines private `capture_assets`, canonical `clothing_profiles`
  and `capture_runs`; service-role APIs must enforce authorization explicitly.
- Migration 038 binds profiles to existing products after operational identity
  checks. Similarity must never create these bindings.
- Migrations 040/041 support nonblocking product-photo finalization/readiness;
  052 records training permissions; 054 protects append-only visual evidence.

Benchmark constraints: v0 public category/pattern results do not validate real
motif identity. v0-real-pdf recovered the source pool; v1 supplied coarse masks;
v2 improved foreground proposals but physical grouping remains uncertain; v3
showed weak color semantics and incomplete region truth; v4 is ongoing human
annotation, not completed motif validation. v0–v3 inventories are verified
unchanged. v4 context is copied once; ongoing user annotations are not frozen
or overwritten by this task.

## Architecture

Each photo has a versioned **set**, not one opaque fingerprint vector:

1. Original whole-photo DINO signal with marked exclusions neutralized.
2. Candidate textile regions from frozen v2 prompt G (`piece of fabric`)→SAM2.
3. Per-region observed perceptual palette, quality, texture and region embedding.
4. Zero or more repeat prototypes, each with its observed crop, grayscale
   preview, original-coordinate box, descriptors and separate DINO encodings.
5. Explicit observed candidate occurrences and photographic local statistics.
6. Independent similarity signals with algorithm/feature versions and
   comparable/unknown states. No scores are identity probabilities.

Raw root masks are capped and IoU-deduplicated, not asserted to be physically
distinct textiles. Nested/partially overlapping roots may still double-represent
evidence. This remains a limitation for set weights and aggregate palettes.

## Algorithms and bounds

- Contrast residual connected components generate bounded localized proposals.
  No semantic category, filename, caption or PDF text enters inference.
- Existing DINO patch-token self-similarity provides independently stored
  repeat diagnostics. SIFT self-matches permit scale/moderate rotation; these
  are local correspondences, not verified motif instances or a fitted global
  geometric transformation.
- Masked autocorrelation identifies photographic periodicity peaks without
  inferring invisible repeat counts or intrinsic garment coordinates.
- Complete-link clustering requires agreement of contextual grayscale/edge
  descriptors and local DINO features. At least three observed components are
  required. A descriptor medoid, with contrast tie-breaking, selects an actual
  crop; largest-instance selection and generative completion are not used.
- At most 6 textile parents, 48 proposals/parent, 3 prototypes/parent and 40
  occurrences/prototype. Embeddings are batched through the existing pinned
  384D DINOv2 implementation, maximum 16 crops/batch.
- Original contextual crop and grayscale/autocontrast DINO embeddings remain
  separate. Edge orientation, aspect and reflection measurements are retained;
  contour/Hu moments are null because a valid isolated motif mask is absent.
- No reliable repeat → `NO_RELIABLE_MOTIF`. Textured parent crops may be stored
  separately as **region-level fallbacks**, never passed off as motifs.
- Original pixels and normalized source coordinates remain available. A motif
  crop may contain textile context; no transparent/cleanly isolated object is
  claimed. Tiny fragments are a known false-proposal mode requiring review.

Marked text/ignore polygons are neutralized before DINO and color measurements.
Any candidate crop box touching an excluded area is rejected. This does not
detect or guarantee exclusion of unmarked writing. No OCR or Qwen is used.

Color uses the existing Lab cluster distributions and ground/accent hypotheses,
plus an observed Lab medoid and quantiles of Delta-E distances. These describe
photographic variation, not calibrated true fabric color. Reviewed catalog color
is a separate nullable field and is never overwritten by measurements.

All intrinsic layouts are currently `NOT_COMPARABLE`: the cohort has no verified
flatness/perspective reconstruction. Observed candidate count, normalized local
spacing and bbox scale remain photographic diagnostics only. Decorative area
and intrinsic arrangement are null, not inferred from proposal count.

## Search and clusters

Exact local search uses Hungarian matching of small prototype sets, penalizing
unmatched prototypes. Appearance and grayscale structural scores are separate.
Palette similarity uses transport distance between observed Lab distributions.
Scores are bounded ranking signals, not calibrated probabilities.

- Same motif/different color: structural similarity × palette difference.
- Similar color/different motif: palette similarity × structural difference.
- Similar motif/different layout: unavailable without comparable layout.
- Similar overall design: available structure, palette and whole-photo signals;
  missing components are explicit. This is a partial evidence score.
- Color-independent design: grayscale structural score only; no silent
  color-aware whole-photo fallback. Actual invariance remains unvalidated.

Exact model/dimension/transform compatibility is required for vector comparison.
Complete-link provisional motif clusters are a separate versioned output,
reversible and unreviewed. They never create product/SKU/design-family links.
Future product aggregation should retain independently authorized source-photo
fingerprints and favor high-quality detail evidence, not average all instances.

Local scope filtering is tested, but is **not production authentication**.
The benchmark scope is a research collection, not a customer business ID.

## Commands and outputs

```sh
PYTHONPATH="$PWD/scripts" PYTHONDONTWRITEBYTECODE=1 OMP_NUM_THREADS=4 LOKY_MAX_CPU_COUNT=4 HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1 THREADFLO_VISION_DEVICE=cpu .venv-benchmark-grounded/bin/python -m scripts.vision_benchmark.fingerprint
PYTHONDONTWRITEBYTECODE=1 .venv-benchmark-grounded/bin/python -m scripts.vision_benchmark.fingerprint --phase report
PYTHONDONTWRITEBYTECODE=1 .venv-benchmark-grounded/bin/python -m scripts.vision_benchmark.review_real_assets --run-id v5-design-fingerprint --port 3045
LOKY_MAX_CPU_COUNT=4 npm run test:vision-benchmark
```

`benchmarks/results/v5-design-fingerprint/` contains fingerprints, bounded PNG
crops, overlays, original source-photo previews, versioned retrieval caches,
candidate clusters, results, summary, report and append-only review history.
All remain gitignored. Content keys include pixels, exclusions, frozen masks,
model identity and extraction code; unchanged assets reuse their fingerprint.
Changed versions produce a new content-addressed artifact, retaining old ones.
An initial input-adapter failure is retained in `attempts.jsonl`; fixed runs are
reported separately, not hidden as model quality failures.

`summary.json` reports extraction counts, timings, embedding count and actual
run-directory storage footprint. Timings exclude the historical segmentation
run. DINO batches report initialization and inference separately. Cached dense
feature runtime is original cache provenance, not current cache-read latency.

## Human review and metrics

The loopback gallery reuses the existing host/origin/token/size-limited review
server. It supports crop approve/reject/not-assessable, adjusted normalized
crop metadata, selected same-visual-occurrence indexes, localized motif-pair
labels, optional stress cases and possible-colorway candidate judgments.
Adjusted crops require a new derived/embedding version before evaluation;
they do not mutate original images or existing fingerprints.

Only explicit human confirmations are accepted as truth. Pair reviews may omit
motif IDs as whole-photo judgments; these do **not** count as localized motif
evaluation. With appropriate localized labels, the evaluator reports original
color DINO, grayscale DINO, edge/shape and combined-structure comparisons,
pair AUC when both classes exist, mean positive/negative scores, false-match
rate at a fixed exploratory threshold, real colorway recall and same-color
confusion where explicitly labeled. Development and holdout remain separate;
cross-partition pairs are excluded from those partition metrics.

R@1/R@5/mAP are explicitly limited to reviewed query pools containing positives
and negatives. They are not corpus recall. Candidate-selected, prediction-visible
review is biased and does not establish independent accuracy. No winner should
be selected from synthetic recoloring alone. Extraction recall/precision,
false-motif rate and full retrieval accuracy remain unmeasured without suitable
exhaustive truth. No real same-motif/different-color example is asserted yet.

## Later integration gates

No migration, Product Passport feature flag, shade-selection widget or Ask
Threadflo tool has been shipped in this stage. Those remain gated, not silently
enabled. The minimum future storage should reuse visual runs/regions/embeddings
and private object references, with an additive fingerprint manifest and
reviewable candidate links only where the existing schema lacks an equivalent.
Do not create eight new authoritative entities merely to mirror this document.

Every future API must derive business scope from authenticated membership,
authorize both product/asset endpoints, isolate feature versions, and avoid
cross-tenant vector leakage. The read-only Ask tool should return authorized
products and evidence, never raw vectors for an LLM to interpret as identities.
Sales joins require authoritative product bindings; count product sales once
per requested grouping, handle returns/availability, and never imply causality.

## Recommendation

### Measured first extraction run

97/97 photos completed with zero final inference failures. There are 206
candidate root regions, 32 repeat prototypes across 16 photos, 118 observed
candidate occurrences, 181 region-level fallbacks and 367 embeddings. None of
the prototypes or occurrences has been confirmed by a human in this phase.
Several crops have only 9–10 pixels on their short side: this is a concrete
resolution/fragmentation limitation, not proof of isolated-motif discovery.

Recorded extraction timings: mean 1.340 seconds, p50 1.172 seconds, p95 2.433
seconds per photo on this local CPU run; historical segmentation is excluded.
A repeat run hit all 97 caches and left every fingerprint artifact byte-for-byte
unchanged. The result directory is approximately 119 MB including previews,
mask overlays, retrieval exports and context snapshots, excluding shared model
weights and dense-feature caches. The internal HTML is approximately 1.73 MB.

120 automated tests passed at implementation verification. Browser QA checks
the live gallery separately. These tests do not establish real colorway
retrieval, rotation robustness, motif extraction accuracy or product identity.

Review motif crop validity and collect localized **real** same-motif/different-
color and same-color/different-motif pairs first. The present component detector
can preserve useful repeats but also small texture fragments; do not train or
promote a representation based on a visually pleasing nearest-neighbor gallery.

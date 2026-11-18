# Threadflo model improvement

The current production readiness audit and local specialist implementation are recorded in
[Vision Intelligence foundation](vision/VISION_INTELLIGENCE_FOUNDATION_20261106.md).

## Historical result (2026-10-05)

Production audit `threadflo-garment-2026-10-05-v1` found 18 canonical profiles,
zero review events, zero verified knowledge claims and zero verified images.
The consent table was absent: permission is withheld, never inferred from ownership.
Eligible images: **0**. Category labels: **0**. Neckline labels: **0**.
No public datasets are configured or imported; no license has been assumed.
Category and neckline experiments stopped at their minimum-data gates.
No model trained, no accuracy/coverage/abstention score measured, no LoRA run.
Audit wall time: 3.12 seconds on the local CPU. GPU training time: 0.
Cloud training spend: $0 (ordinary existing database service usage is not metered here).

The production baseline remains classical measurements + SAM 2.1 + DINOv2 +
Qwen2-VL-2B. This change does not restart the live worker or change its predictions.

## Boundaries

- `lib/intelligence/improvement/` is an **offline, internal experiment layer**.
  It does not overwrite product facts or run inside Purchase/Product Detail.
- Only explicit, image-linked human review is accepted. Category seeded by invoice
  text is not a label. Canonical category confirmation notes are supported.
- Legacy knowledge claims are counted but withheld until they have a canonical
  profile/image binding. Draft products, ambiguous multi-component images, inactive
  sources, material/fibre fields and unresolved conflicts are excluded.
- Explicit design references group pieces; otherwise product identity groups views.
  Duplicate image hashes connect groups as well. Splits are SHA256/seed versioned.
  Before reusing an old holdout for another experiment, preserve its group assignment;
  newly connected duplicate groups require a new quarantined evaluation dataset.
- Production audit never downloads photographs from non-consenting businesses.
  Frozen artifacts contain business identities and vectors: keep `.data/` private,
  out of Git, backups and logs that are accessible to other businesses.
- Re-audit consent/source access immediately before a run. Revocation requires
  retiring affected artifacts and rebuilding a new dataset. Immutable versions are
  not permission to continue using withdrawn data.

## Data and first experiment

```sh
node --import tsx scripts/model-improvement.ts UNIQUE_VERSION
```

Reads the private production worker settings, validates the project binding, checks
current source access and writes exclusive-create JSON under `.data/model-improvement`.
No production DB writes. Rerunning a version refuses to overwrite it.

The category gate requires 500 distinct products and whole-photo 384D DINO v1
embeddings. Neckline/collar/sleeve each require 300 distinct products and reviewed
crop features. Both paths require at least two useful classes and five design
groups per class in each split. Pattern family, motif family, motif arrangement
and work appearance are list-valued tasks. Their localized label sets use a
separate export and evaluator. Training awaits a dedicated protocol.

Once the gate passes, create a separate training environment using
`scripts/requirements-training.txt`. Do not change the running worker environment.

```sh
node --import tsx scripts/qwen-heldout-baseline.ts .data/model-improvement/datasets/VERSION.json
python scripts/train-dino-specialists.py .data/model-improvement/datasets/VERSION.json \
  --attribute category --baseline .data/model-improvement/baselines/VERSION.json \
  --output .data/model-improvement/experiments/UNIQUE_RUN
```

The baseline runs the existing local Qwen and canonical garment mapping on the exact
holdout images. It rechecks live consent and dataset identity first. Public datasets
must have an equivalent licensed local-image baseline adapter before training;
the customer baseline deliberately cannot access arbitrary public URLs.

Logistic regression and linear SVM use class weights. A 32-unit MLP uses balanced
training resampling. Score calibration and threshold selection use different
validation design groups. A threshold needs >=90% answer precision and 20 validation
answers; otherwise the candidate abstains on everything. The holdout never tunes a
threshold or chooses the classifier. Reports include per-class scores, precision
when answering, macro F1, coverage, abstention, inference failures, contradictions,
unsupported mappings, condition slices, runtime, artifact bytes and local compute.
An unclassified photo condition is not evidence of realistic shop performance.

## Public import

Supply a reviewed `Label[]` manifest to `scripts/import-training-dataset.ts` with
`VERSION production|research`. Each row needs a `public:` namespace, license,
image license, allowed use, attribution, source, original label, mapping decision,
curator, timestamp, source integrity and DINO vector. No scraping is implemented.
Research-only data is blocked from production; permission-pending data is always
excluded. `normalizePublicLabel` retains ambiguous and unsupported decisions.
Repeated motif is mapped to **motif.layout**, not silently to pattern.family;
mandarin collar maps to **collar.type**, not neckline.shape.

## Registry and combined policy

`scripts/specialist-registry.ts` supports register, approve, deploy and retire.
Artifacts are portable JSON (not executable pickle). Versions and approvals are
exclusive-create; checksums are verified before inference. `approvedInference`
requires an exact approved, active, non-retired ID/version. `chooseSuggestion`
preserves human values, abstains on strong disagreement and otherwise falls back
to canonical Qwen. All specialist provenance remains separate.

Promotion requires paired real holdout metrics, improvement in macro F1, >=90%
answer precision, coverage within 10 percentage points of baseline, no increase
in contradictions/unsupported claims, zero inference failures, >=20 shop examples
with no shop F1 regression and <=100ms classifier inference. Approvals record actor
and reason. No model is promoted automatically. Deploying a previously approved
version with the current version as PREVIOUS is an explicit rollback; historical
facts and photos are never reprocessed. An explicitly configured and approved category head can be run in shadow by the
existing worker. Its results are stored alongside the existing baseline and
remain subject to employee review.

## Reliability UI and database deployment

Migration **052** defines append-only business-scoped experiment summaries and a
consent table without opting anyone in. The November read-only audit confirmed
the consent table is reachable and has zero business-improvement opt-ins. The
audit did not verify the complete experiment-summary migration. The Measure reliability screen displays baseline/candidate/
combined metrics only from internal published reports; no report means Not measured.
Existing experimental-reliability feature gating still applies.

Use `scripts/publish-model-experiment.ts REPORT DATASET BUSINESS ACTOR` to publish
only aggregate `results` from a paired, checksum-verified experiment. It requires
an owner/admin actor and a business-scoped dataset. To produce a scoped audit,
pass the business UUID after VERSION to `scripts/model-improvement.ts`.
Do not publish image IDs, vectors or other businesses' row-level data.

## Qwen LoRA preparation

```sh
node --import tsx scripts/prepare-qwen-lora.ts .data/model-improvement/datasets/VERSION.json
```

Exports split-separated structured conversations referencing private assets, null
unknowns and material=null, plus a conservative LoRA recipe. It **does not train**.
Regional observations are withheld until an explicit crop/region materialization
step exists; they are never silently collapsed into whole-photo labels.
The initial data gate is 2,000 reviewed products, 100 unknown labels, 200 shop labels
and 100 examples in each split. Even passing that gate is not training approval:
licensed image materialization, specialist comparison, evaluation and an explicitly
approved training job are still required. No automatic QLoRA/cloud launch exists.

## Verification and next move

TypeScript, export/registry/policy tests, knowledge tests, intelligence unit/workspace
tests, capture-v2 contract tests, model capability tests and production build pass.
Connected garment/intelligence tests need their original isolated PostgreSQL fixtures;
they are not run against production. Classifier training cannot be numerically
validated on real data until the gate passes; infrastructure tests are not accuracy.

**Next: collect reviewed image-linked category/neckline labels, explicit business
consent and photo-condition tags. Do not fine-tune Qwen yet.**

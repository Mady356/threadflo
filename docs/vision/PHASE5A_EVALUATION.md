# Phase 5A: evaluation and model governance

Branch `codex/vision-phase5-evaluation-learning` starts at Phase 3B `5efab032a9a657e8ac74a59d0c654b099a9b5a74`. It does not read or write Phase 4's migration `109`. Migration `110` is unapplied. `THREADFLO_VISION_EVALUATION` defaults off. Migrations `105`–`108` stay unapplied.

Real-saree accuracy is `NOT_EVALUATED — insufficient independently reviewed real-garment evidence`. A research approval does not change that sentence, a product attribute, or a live model.

## What is already true in Phase 3B

The baseline pin is `threadflo.dinov2-vits14-384@1.0.0`, preprocessing `imagenet-resize-224-bicubic@1.0.0`, recipe `bbox-crop-v1`, checkpoint `b938bf1bc15cd2ec0feacfe3a1bb553fe8ea9ca46a7e1d8d00217f29aef60cd9`. A gallery snapshot checksum covers eligible reference id, revision, vector hash, and crop provenance hash. Group labels are live review events. Revocation hides a reference at read time and leaves the snapshot row in place. Draft queries stay with the capturing employee. `keyless-fixture` evidence is not a business gallery.

## Dataset

`datasetManifest` builds `threadflo.eval-dataset.v1`. An item needs an authorized, human-reviewed source. Keyless items are excluded from splits. Mixing keyless and authorized items is refused. The same design family stays in one split. The same source photograph stays in one split even when two family ids share it. The assignment is a SHA-256 bucket of the cluster, so adding a new family does not move an old one. The manifest checksum is the SHA-256 of the pin, the gallery snapshot, the threshold, and every item's id, family, source, split, expected id, and novel flag.

## Retrieval report

`evaluateRetrieval` scores the holdout. Development and validation are returned as diagnostics. The report has Recall@1, Recall@5, top-1 false matches, novel-motif abstention, coverage, per-condition robustness, and p50/p95 latency from timings the caller supplies. This phase does not run a model to collect those timings.

Keyless example, not a saree result:

```json
{"sareeAccuracy":"NOT_EVALUATED — insufficient independently reviewed real-garment evidence","engineeringOnly":true,"holdout":{"hit":1,"total":1},"falseMatches":{"count":1,"total":3},"novelAbstention":{"abstained":1,"total":1},"latencyMs":{"p50":18,"p95":40}}
```

## Registry and promotion

A model card records the checkpoint, whether it was verified, preprocessing, recipe, dimension, dataset checksum, gallery snapshot id and checksum, and threshold. Comparison requires the same dataset, snapshot, preprocessing, recipe, and dimension. The candidate checkpoint must have been verified. The threshold is recorded and is not an identity probability.

`record_promotion` decides. The caller cannot submit the decision. A keyless manifest is refused. An authorized manifest needs 30 answered holdout items and 5 holdout families, a named approver, compatible cards, and a rollback card. Those floors open a research review only. The stored row is `research_only`, does not activate production, and keeps `attributes_accepted` and `motif_identity_accepted` false. Manifests, cards, and promotion events are insert-only.

## Phase 4 interface

`labelsFromAssociations` accepts confirmed association rows the caller already loaded. Only an uncontested `accepted` row with a confirmer sets `expectedId` to the identity id. Proposed, uncertain, rejected, and removed rows do nothing. This module does not query `vision_motif_identities` or `vision_motif_identity_associations`.

## Tests

`npm run test:vision-phase5` runs the keyless mechanics and migration `110` on PGlite. The contract fixture that reaches `research_approved` still stores the `NOT_EVALUATED` saree sentence.

## Still required before an empirical claim

- Authorized photographs of real garments, reviewed by people who are not the model under test.
- Development families kept apart from the holdout, which this splitter enforces once those rows exist.
- Confirmed motif identities from Phase 4, mapped through `labelsFromAssociations`.
- A latency measurement taken inside the existing worker, not a number supplied by a fixture.
- No fine-tune until that labeled set exists. No automatic promotion.

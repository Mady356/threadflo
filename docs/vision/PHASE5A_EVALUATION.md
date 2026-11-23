# Phase 5A: evaluation and model governance

Branch `codex/vision-phase5-evaluation-learning` starts at Phase 3B `5efab032a9a657e8ac74a59d0c654b099a9b5a74`. It does not read or write Phase 4's migration `109`. Migration `110` is unapplied. `THREADFLO_VISION_EVALUATION` defaults off. Migrations `105`–`108` stay unapplied.

Real-saree accuracy is `NOT_EVALUATED — insufficient independently reviewed real-garment evidence`. A research approval does not change that sentence, a product attribute, or a live model.

## What is already true in Phase 3B

The baseline pin is `threadflo.dinov2-vits14-384@1.0.0`, preprocessing `imagenet-resize-224-bicubic@1.0.0`, recipe `bbox-crop-v1`, checkpoint `b938bf1bc15cd2ec0feacfe3a1bb553fe8ea9ca46a7e1d8d00217f29aef60cd9`. A gallery snapshot checksum covers eligible reference id, revision, vector hash, and crop provenance hash. Group labels are live review events. Revocation hides a reference at read time and leaves the snapshot row in place. Draft queries stay with the capturing employee. `keyless-fixture` evidence is not a business gallery.

## Dataset

`datasetManifest` builds `threadflo.eval-dataset.v1`. A caller flag such as `authorized` is not trusted. Keyless rows and rows without an observation, reference, revision, and vector hash are `fixture`. Rows that carry those fields are `declared`. This migration cannot write a verified class. Mixing keyless and declared rows is refused.

The first split hashes the smallest family id in a connected group, not the list of crop ids. Adding a crop does not move the family. The result is a version-1 registry. A later manifest passes that registry: a published family keeps its split, and a family that later shares a photograph is excluded instead of entering the published holdout. Two published groups that become connected keep a holdout family where it is and exclude the other side.

The checksum covers provenance, authorization provenance, source asset, observation, reference id and revision, vector hash, label source and revision, design family, source group, split, condition, cannot-assess, expected id, novel flag, model pin, gallery snapshot, and threshold. The same checksum may occur in two businesses. The manifest id includes the business id, so the second insert does not collide. A changed label revision changes the checksum.

## Retrieval report

`rankedIds` are gallery reference ids from Phase 3B. `expectedId` may be a Phase 4 motif identity only after `labelsFromAssociations` has mapped it. A query whose two id spaces differ is `unmapped` and is not a recall hit or a false match. The report separates assessable coverage, model answer coverage, abstention, accuracy on answered queries, Recall@1, Recall@5, and false matches, including a novel motif that received a ranking. Worker timings and fixture timings are separate. Fixture latency is not a worker measurement.

Keyless example, not a saree result:

```json
{"sareeAccuracy":"NOT_EVALUATED — insufficient independently reviewed real-garment evidence","engineeringOnly":true,"recallAt1":{"hit":1,"total":1},"falseMatches":{"count":1,"total":3},"unmapped":1,"latencyMs":{"workerP95":18,"fixtureP95":40}}
```

## Registry and promotion

`register_model_card` stores `checkpoint_verified` false. A client value of true is not an attestation. Comparison accepts a checkpoint only when `checkpointAttestation` is `worker-execution`, which this phase does not issue.

`record_promotion` always stores `refused` with `verification_unavailable`. A declared manifest still records `insufficient_evidence` when fewer than 30 assessable holdout items, or fewer than 5 assessable holdout families, are stored. `cannotAssess` rows are left out of both counts. An approver must be the calling owner, admin, or manager, and must not be the person who registered the candidate. A rollback card must exist in the same business and match the candidate's dataset, snapshot, preprocessing, recipe, and dimension. A missing or foreign rollback id is `rollback_incompatible`. The stored row does not activate production and does not accept attributes. Manifests, cards, and promotion events are insert-only.

## Phase 4 interface

`adaptPhase4Association` returns a row only when the identity status is `confirmed`, the association is `accepted`, it is not superseded, the evidence is eligible, and the revision and vector hash are present. `labelsFromAssociations` clears `expectedId` and `labelSource` unless that row is uncontested and the item's reference revision and vector hash are both present and equal the association. `confirmedBy` alone does not label a crop. This module does not query migration `109`.

## Tests

`npm run test:vision-phase5` runs the mechanics and migration `110` on PGlite. No fixture reaches `research_approved`. Saree accuracy stays `NOT_EVALUATED`.

## Still required before an empirical claim

- Authorized photographs of real garments, reviewed by people who are not the model under test.
- Development families kept apart from the holdout, which this splitter enforces once those rows exist.
- Confirmed motif identities from Phase 4, mapped through `labelsFromAssociations`.
- A latency measurement taken inside the existing worker, not a number supplied by a fixture.
- No fine-tune until that labeled set exists. No automatic promotion.

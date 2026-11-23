# Phase 5B: verified motif evaluation

## Ancestry

Integration branch `codex/vision-phase5b-verified-evaluation`.

The branch starts at Phase 4 HEAD `64fbc0be7f08351125c04e1e5f89410ce2ffda1c` (`codex/vision-phase4-motif-identities`, PR #26). Phase 4 and Phase 5A are both children of Phase 3B `5efab032a9a657e8ac74a59d0c654b099a9b5a74`. The Phase 5A commits were cherry-picked, in order, onto Phase 4:

| Reviewed Phase 5A commit | Commit on this branch | Why the SHA differs |
|---|---|---|
| `419f502aad13524037062c5e7aa3b5df12569c6a` | `4643011` | `package.json` kept the Phase 4 test scripts and the Phase 5A script |
| `f008b0ea39c793b596ee5f9d2a076081c309c921` | `a012f1d` | Replay of the reviewed commit |
| `ced894bf87bf7f77bed72d56099b0d944beea823` | `ac5b390` | Replay of the reviewed commit |

Those three commits are the previously reviewed Phase 5A work. They are not new Phase 5B behavior. PR #26 and PR #27 were not merged, and their branches were not changed.

The pull request targets Phase 4. That is the parent that contains migration `109`. Targeting Phase 5A would omit the identity catalogue. Phase 6 HEAD is `ec5970e30b3f544725b8a758b5abe157b47804d2` and owns migration `111`. This branch does not contain it.

## What this phase adds

`lib/vision/verified-evaluation.ts` is the research pipeline. `lib/server/verified-evaluation.ts` is the only server entry. Both flags, `THREADFLO_VISION_EVALUATION` and `THREADFLO_MOTIF_IDENTITIES`, must be on or the server returns 404. A caller-supplied split registry is refused before any database call.

Migration `112_vision_verified_evaluation.sql` adds `publish_verified_manifest`, `load_verified_registry`, and append-only `vision_eval_reports`. It does not alter migrations `105`–`111`.

## Evidence contract

`verifyStoredLabel` reads stored rows and calls `adaptPhase4Association` and `labelsFromAssociations`. A label is kept only when the business and branch match, the photograph, session, link, and region are current, the reference is not removed, exactly one current accepted association exists, that association's revision and vector hash match the reference and the dataset item, and the canonical identity is confirmed.

A merged identity resolves through `canonicalId`. The crop is labeled with the survivor once. A superseded association, including one left by a reversed split, is not a label. Two current accepted identities for one reference are `contradictory_label` and clear the label.

`labelIndependence: "independent"` with `acceptedSuggestion: false` is the only stored mark of a ground-truth review. A model-influenced acceptance can remain an engineering label and is `empiricalEligible: false`. Phase 4 does not write this mark today. Until it does, no sample qualifies for an independent empirical claim.

## Split registry

The first publication is computed with `assignSplits` and stored on the manifest as `threadflo.eval-registry.v1`, with a checksum. A later publication must load that manifest. The server function has no parameter that accepts a replacement registry. SQL refuses a missing checksum, a checksum that does not match the families, a prior from another business, and a republish that moves or drops a holdout family. A published non-holdout family may leave the registry only by becoming excluded, which is how a newly shared photograph is kept out of the holdout. Omitting the prior once a gallery manifest exists raises `registry_required`. The old manifest row is not updated.

## Reference to identity

Phase 3B candidates stay gallery reference ids. `mapRankedReferences` resolves each one through an eligible association in the same business and branch to one canonical identity. A second reference for the same identity is collapsed and is not a second hit. A reference with no eligible association, a revoked reference, or another business's reference is `unmapped_candidates`. That is not an abstention. An empty candidate list is an abstention. The similarity value is kept as ranking context and is not an identity probability. Development, validation, and holdout use the same mapping.

## Worker provenance

`save_motif_reference` already copies `checkpointVerified` and the checkpoint digest from the feature job after checking the pinned SHA-256. `attestWorkerExecution` reports that record only when the job status is `extracted`, the source is `dinov2-worker`, and both the job and the reference carry the pinned digest. A caller flag is ignored. The feature job does not record a model-only latency, and queue timestamps are not used as one. Worker latency stays `unavailable` (`worker_latency_not_recorded`). This does not update a model card and does not change `record_promotion`.

## Report

`threadflo.eval-report.v1` carries the manifest id and checksum, the registry and its checksum, the gallery snapshot, the model pin, exclusions and reasons, Recall@1, Recall@5, false matches, novel abstention, coverage, accuracy on answered queries, condition robustness, and separate fixture and worker latency. `record_eval_report` rejects any document whose decision is not `refused` or whose saree sentence is not the gap sentence.

Engineering fixture from the test, not a saree result:

```json
{"sareeAccuracy":"NOT_EVALUATED — insufficient independently reviewed real-garment evidence","empiricalTesting":"NOT_RUN","researchApproval":"refused","recallAt1":{"hit":1,"total":1},"falseMatches":{"count":1,"total":3},"exclusions":["unmapped_candidates","cannot_assess"],"workerLatency":"unavailable"}
```

Real-saree accuracy stays `NOT_EVALUATED — insufficient independently reviewed real-garment evidence`. Empirical testing is `NOT_RUN`.

## Still required

- Phase 4 acceptance events that record `labelIndependence: "independent"` for reviews made without accepting a model suggestion.
- An independently reviewed real-saree holdout of at least 30 assessable items across 5 families, with the published registry reloaded for every later run.
- A worker measurement of model latency. Checkpoint attestation can already be read from the feature job, and it still does not open research approval.
- A separate review before the gap sentence changes or `record_promotion` can return anything other than `refused`.

## Unchanged

No model was trained. No flag was enabled. No hosted migration was applied. Purchases, sales, inventory, accounting, and product attributes were not modified. Phase 6 was not modified.

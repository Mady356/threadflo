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

## Trusted pathway

`evaluateVerifiedManifest` in `lib/server/verified-evaluation.ts` is the run path. It checks both flags, checks branch access, and then reads only through SQL:

1. `load_verified_registry` accepts a manifest only when `vision_eval_publications` has a row written by `publish_verified_manifest`. A direct `save_eval_manifest` row, even with a matching registry checksum, is refused.
2. The gallery snapshot row must exist for that business, with the same checksum and branch.
3. `load_verified_evaluation` reads each manifest item's reference, session, photograph, region, and feature job. Eligibility booleans come from those rows and `motif_identity_evidence_eligible`. It calls `retrieve_motif_snapshot` and keeps that function's `status`, `reason`, and `candidates`. It has no argument for rankings, labels, or metrics.
4. `assembleVerifiedEvaluation` derives labels with `verifyStoredLabel`, `adaptPhase4Association`, and `labelsFromAssociations`, then `runVerifiedEvaluation` scores the manifest roster. A Phase 3B `not_run` result is an exclusion. `no_reliable_match` is an abstention. A completed ranking that resolves to no identity stays in the denominators.
5. `record_eval_report` stores the report the server just calculated. It checks the manifest, registry, gallery, schema, evidence digest, and `refused` decision, then appends the row with its run id. Service role cannot insert a report row. A later change to a source row does not rewrite that run. A new run gets a new id. The evidence digest is `threadflo.eval-evidence.v1`. It covers the manifest and gallery pins, each reference's revision, vector, removal, session, link, photograph and region eligibility, association decisions, recorded review independence, worker lineage and checkpoint attestation, and each query's retrieval status, reason, and candidate order. It does not copy photographs.

If a required read fails, the server returns the refusal and does not fill in a fixture.

## What this phase adds

`lib/vision/verified-evaluation.ts` is the research pipeline. `lib/server/verified-evaluation.ts` is the only server entry. Both flags, `THREADFLO_VISION_EVALUATION` and `THREADFLO_MOTIF_IDENTITIES`, must be on or the server returns 404. A caller-supplied split registry is refused before any database call.

Migration `112_vision_verified_evaluation.sql` adds the first publication and report functions. Migration `114_vision_verified_evaluation_trust.sql` replaces those functions and adds `vision_eval_publications`. Migration `113` is Phase 6B's `113_vision_attribute_promotions.sql` and is not in this branch. A manifest is trusted only when the publication table has the row. Before that row is written, the stored manifest must match the validated document apart from the checksum, evidence class, and gap sentence that `save_eval_manifest` adds. Migration `110` is not modified.

## Evidence contract

`verifyStoredLabel` reads stored rows and calls `adaptPhase4Association` and `labelsFromAssociations`. A label is kept only when the business and branch match, the photograph, session, link, and region are current, the reference is not removed, exactly one current accepted association exists, that association's revision and vector hash match the reference and the dataset item, and the canonical identity is confirmed.

A merged identity resolves through `canonicalId`. The crop is labeled with the survivor once. A superseded association, including one left by a reversed split, is not a label. Two current accepted identities for one reference are `contradictory_label` and clear the label.

`labelIndependence: "independent"` with `acceptedSuggestion: false` is the only stored mark of a ground-truth review. A model-influenced acceptance can remain an engineering label and is `empiricalEligible: false`. Phase 4 does not write this mark today. Until it does, no sample qualifies for an independent empirical claim.

## Split registry

The first publication is computed with `assignSplits` and stored on the manifest as `threadflo.eval-registry.v1`, with a checksum. A later publication must load that manifest. The server function has no parameter that accepts a replacement registry. SQL refuses a missing checksum, a checksum that does not match the families, a prior from another business, and a republish that moves or drops a holdout family. A published non-holdout family may leave the registry only by becoming excluded, which is how a newly shared photograph is kept out of the holdout. Omitting the prior once a gallery manifest exists raises `registry_required`. The old manifest row is not updated.

## Reference to identity

The query roster is the manifest item list. `runVerifiedEvaluation` recomputes the manifest checksum and refuses the run if a split, family, label, or item id was changed. An extra or duplicate retrieval id is refused. A missing retrieval, a Phase 3B `not_run` result, or a label that no longer matches the stored expected identity is an exclusion with a reason, and the item stays in that list. An unavailable novel motif is an exclusion, so it does not increase novel abstention.

Phase 3B candidates stay gallery reference ids. `mapRankedReferences` resolves each one through an eligible association in the same business and branch to one canonical identity. A second reference for the same identity is collapsed and is not a second hit. A novel manifest item has `expectedId: null`. A completed `no_reliable_match` is novel-motif abstention. A completed ranking that resolves to an identity is a false match. A completed nonempty ranking that resolves to no identity stays in the recall and false-match denominators and is listed under `unresolved`. It is not an abstention and it is not dropped. The same rules apply to development, validation, and holdout. The similarity value stays a ranking score.

## Worker provenance

`load_reference_evidence` loads the feature job by the reference's own observation id and revision. `attestWorkerExecution` then requires that job's observation, revision, photograph hash, and vector hash to match that reference. A pinned job for another photograph returns `checkpointAttestation: "unavailable"` with `lineage_unavailable`. A caller flag is ignored. The job does not record a model-only latency. A `latencyMs` field and queue timestamps are ignored. Worker latency stays `unavailable`. This does not update a model card and does not change `record_promotion`.

## Report

The stored run carries the manifest id and checksum, the registry checksum, the gallery snapshot, the evidence digest, worker provenance, scored, excluded and unresolved counts, the metrics and their denominators, `threadflo.eval-report.v1`, the run id and timestamp, `engineeringOnly`, `empiricalTesting: NOT_RUN`, `researchApproval: refused`, and the gap sentence. The server calculates that document. The database refuses a report whose decision is not `refused`, whose manifest does not match the published row, or whose metrics are missing. These numbers are an engineering record. They are not real-saree accuracy.

`record_eval_report` does not recompute the scores. A service-role caller is trusted to pass the report the server calculated, after the closed fields are checked. That is an internal engineering assumption. A service-role-submitted report is not an independent database attestation of the metrics. Direct insert by any role is still denied, and anon and authenticated cannot execute the function.

Engineering fixture from the test, not a saree result:

```json
{"sareeAccuracy":"NOT_EVALUATED — insufficient independently reviewed real-garment evidence","empiricalTesting":"NOT_RUN","researchApproval":"refused","recallAt1":{"hit":1,"total":2},"falseMatches":{"count":2,"total":4},"novelAbstention":{"abstained":1,"total":2},"exclusions":["cannot_assess","retrieval_missing"],"unresolved":1,"workerLatency":"unavailable"}
```

Real-saree accuracy stays `NOT_EVALUATED — insufficient independently reviewed real-garment evidence`. Empirical testing is `NOT_RUN`.

## Still required

- Phase 4 acceptance events that record `labelIndependence: "independent"` for reviews made without accepting a model suggestion.
- An independently reviewed real-saree holdout of at least 30 assessable items across 5 families, with the published registry reloaded for every later run.
- A worker measurement of model latency. Checkpoint attestation can already be read from the feature job, and it still does not open research approval.
- A separate review before the gap sentence changes or `record_promotion` can return anything other than `refused`.

## Unchanged

No model was trained. No flag was enabled. No hosted migration was applied. Purchases, sales, inventory, accounting, and product attributes were not modified. Phase 6 was not modified.

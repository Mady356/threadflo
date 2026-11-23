# Phase 5B handoff

Phase 5A is the evaluation and governance contract. Phase 4 owns motif identities in migration `109`. Phase 5B does not require those pull requests to be merged first. Once the Phase 4 and Phase 5 interfaces are stable, continue on an isolated integration branch. Hosted migrations `105`–`110` stay unapplied, and no deployment flag is turned on, until a separate review says so.

## What to connect

Load the current association from Phase 4 and pass the stored row through `adaptPhase4Association` in `lib/vision/evaluation.ts`. It returns null unless the identity status is `confirmed`, the association state is `accepted`, `supersededAt` is null, the crop is still eligible evidence, and the reference revision and vector hash are present. Then pass the result to `labelsFromAssociations`. That function keeps the identity only when the item itself has both `referenceRevision` and `vectorSha256`, and both equal the association. A missing pin, a different pin, a superseded row, or an unconfirmed identity clears `expectedId` and `labelSource`. A second accepted identity for the same reference clears the label. Do not copy a caller-supplied `expectedId`.

The verification contract is `threadflo.evidence-verification.v1`. Phase 5B may satisfy it only from those stored rows plus a worker execution record whose checkpoint hash matches the model card. Until both exist, `record_promotion` keeps returning `verification_unavailable`. Do not add a client boolean that sets `checkpoint_verified` or `research_approved`.

Use the association's evidence pin, not a fresh embedding. Do not import Phase 4 tables into this module. The caller loads the rows.

Build the dataset with `datasetManifest`. When the dataset was already published, load that split registry from trusted persisted state and pass it in. An omitted registry assigns families again from the family anchor and can move a published holdout. Items that carry an observation, reference, revision, and vector hash are `declared`. They are not verified by that fact alone. Score retrieval only after the expected id and `rankedIds` use the same id space. Phase 3B rankings are gallery reference ids. Map them through the confirmed association before comparing them with a motif identity. Keep development numbers as diagnostics.

## What not to change

- Do not treat `research_approved` as permission to deploy a model or edit a product attribute.
- Do not replace `sareeAccuracy` until the holdout is independent real-garment evidence. Until then it stays `NOT_EVALUATED — insufficient independently reviewed real-garment evidence`.
- Do not lower the research floor of 30 answered holdout items and 5 families in order to open the gate on a fixture.
- Do not mix `keyless` items into an authorized manifest.
- Do not rewrite a stored manifest, model card, or promotion event. Register a new card and point its rollback at the previous one.
- The gallery snapshot id on the model card must be a stored Phase 3B snapshot. Do not recompute a live gallery and call it that snapshot.

## Promotion

`record_promotion` still always stores `refused` and `verification_unavailable`. It also records `insufficient_evidence` when the stored holdout has fewer than 30 assessable items or fewer than 5 assessable families. `cannotAssess` rows are excluded from both counts. Meeting the floor does not open approval.

A later change may allow `research_approved` only after the verification contract is true, the approver is an owner, admin, or manager other than the card's author, and the rollback card is a baseline in the same business with the same dataset, snapshot, preprocessing, recipe, and dimension. This branch does not open that path. `THREADFLO_VISION_EVALUATION` stays off.

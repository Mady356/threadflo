# Phase 5B handoff

Phase 5A is the evaluation and governance contract. Phase 4 owns motif identities in migration `109`. Do not start 5B until both are merged and migrations `105`–`110` are still reviewed before anyone applies them.

## What to connect

Load current accepted associations from Phase 4. Pass them to `labelsFromAssociations` in `lib/vision/evaluation.ts`. A row counts only when `state` is `accepted`, `confirmedBy` is set, and no second accepted identity claims the same reference. Map it as:

```ts
{ identityId, referenceId, referenceRevision, vectorSha256, state: "accepted", confirmedBy }
```

Use the association's evidence pin, not a fresh embedding. Do not import Phase 4 tables into this module. The caller loads the rows.

Then build a dataset with `datasetManifest`. Items must be authorized, human-reviewed, and `evidenceClass: "authorized"`. The splitter keeps a design family and a source photograph in one of development, validation, or holdout. Score retrieval with `evaluateRetrieval` on the holdout only. Keep the development numbers as diagnostics.

## What not to change

- Do not treat `research_approved` as permission to deploy a model or edit a product attribute.
- Do not replace `sareeAccuracy` until the holdout is independent real-garment evidence. Until then it stays `NOT_EVALUATED — insufficient independently reviewed real-garment evidence`.
- Do not lower the research floor of 30 answered holdout items and 5 families in order to open the gate on a fixture.
- Do not mix `keyless` items into an authorized manifest.
- Do not rewrite a stored manifest, model card, or promotion event. Register a new card and point its rollback at the previous one.
- The gallery snapshot id on the model card must be a stored Phase 3B snapshot. Do not recompute a live gallery and call it that snapshot.

## Promotion

Call `record_promotion` only after a person approves. The function recounts the stored holdout and compares the two model cards. A client-supplied decision is not an argument. `THREADFLO_VISION_EVALUATION` stays off until that call is deliberately enabled for a research run.

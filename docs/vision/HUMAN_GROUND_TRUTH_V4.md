# Human ground truth v4 — annotation phase

This phase is **prepared, not completed or scored**. It cannot be completed by
an assistant: every new label requires a human's explicit confirmation. The
earlier approval of coarse surface polygons does not authorize marking new
motif, grouping, color, region or pair labels as human truth.

## Existing state and new queue

At preparation, v3 had 97 evaluated images, 50 image-review records, zero
physical group assignments, zero confirmed new design labels and 120 unlabeled
motif pairs. The existing 40-image grouping queue also had zero group IDs.
Source provenance remains the extracted photograph from `CS 21-4-26.pdf`;
surrounding PDF text is not a model input.

The isolated `v4-design-ground-truth` phase preserves all v0–v3 files, checked
against a SHA256 inventory. It contains:

- The existing 40-image development grouping queue, unchanged in membership.
- Exactly 50 individual surfaces: one surface per duplicate cluster, using
  existing photo-form diversity and stable hashes, never prediction correctness.
  Motif diversity cannot be asserted until a human labels it.
- 25 images for exhaustive region annotation; every parent textile in an image
  must be individually confirmed exhaustive before that image counts complete.
- The original 120 pairs, with original patch IDs and image references.
- All 97 source photos available to preserve pair partner access and provenance.

Splits are inherited, not regenerated. Duplicate groups stay together. Same
product/design identity is not known and is not inferred from filenames or color.
Rights remain unknown; production training is forbidden. No inference, model
downloads, fine-tuning, production writes or source-image edits occur here.

## Commands

```sh
PYTHONDONTWRITEBYTECODE=1 .venv-benchmark-grounded/bin/python -m scripts.vision_benchmark.ground_truth --phase prepare
PYTHONDONTWRITEBYTECODE=1 .venv-benchmark-grounded/bin/python -m scripts.vision_benchmark.ground_truth --phase serve --port 3044
PYTHONDONTWRITEBYTECODE=1 .venv-benchmark-grounded/bin/python -m scripts.vision_benchmark.ground_truth --phase report
npm run test:vision-benchmark
```

Open `http://127.0.0.1:3044/`. Use your name and human reviewer provenance.
Choose a mode, select a polygon, enter a value and explicitly confirm it, then
**Save review locally**. Next does not auto-save; it warns about unsaved edits.
Saved work can be resumed later. Do not copy candidate predictions into labels.

Modes separate grouping, design/color, internal regions, candidate usefulness
and motif pairs. Group IDs A/B/C are local to each image. Leave uncertain IDs
blank. Unknown and not-assessable remain distinct for design labels. Quick
unknown/not-assessable buttons create drafts, not confirmations.

Textile and ignore polygons are frozen. Internal-region polygons may be drawn,
refined or removed without altering source photographs. Existing partial region
polygons need neutral types, parent IDs and confirmation. Exhaustive coverage
requires all regions under that parent to be confirmed. Region edits invalidate
exhaustive status unless reconfirmed; partial truth must never yield precision,
false-positive or noise rates. Usefulness is separately rated, never inferred
from overlap.

## Provenance and storage

`asset-reviews.jsonl` stores current drafts and server-generated `label_events`.
`asset-review-history.jsonl` retains full prior revisions. Events record the
reviewer, server timestamp, run/image/entity IDs, applicable surface/region IDs,
field, version, previous value, value, review source and human confirmation.
Client-supplied event history is ignored. Changed drafts revoke older
confirmations, including when a draft later returns to the old value. Optimistic
version checks reject stale-tab saves.

Only matching explicit v4 confirmation events count as new truth. Inherited
`human_verified` flags and assistant labels do not count. A local confirmation
records reviewer attestation, not independent authentication of their identity.
All generated data remains in the gitignored benchmark results hierarchy.

## Evaluation gate and unfinished work

The report currently reports **label coverage only**, not new accuracy or
training outcomes. It links the unchanged v3 evidence and shows existing surface
and region overlays. It does not implement or claim the completed requested
post-annotation experiment suite. Once human labels exist, freeze a review
snapshot and implement/run the requested grouping, four color-method comparison,
real motif transfer, geometry/head comparisons, exhaustive region evaluation and
pair metrics against that snapshot. The old v3 evaluator must not be used on raw
v4 reviews because it trusts broader per-surface flags rather than per-label
confirmation events.

The v3 color holdout was already inspected. Reusing it after adapting color rules
does not create an independent confirmatory test; report such results as
exploratory and reserve a fresh group-disjoint confirmatory cohort. Never silently
reshuffle already observed examples into a purported fresh holdout.

No authorized local DINOv3 checkpoint was previously available, and none is
added here. There is no new DINOv3 result. Texture remains measurement-only by
scope, not a newly proven semantic task.

## Current answers to the 13 decision questions

1. Grounding DINO + SAM2 is the strongest **historically measured proposal** path;
   sufficiency depends on application tolerances, not a new v4 score.
2. Grouping sufficiency: unknown, explicit human IDs needed.
3. Learned grouping required: not justified yet.
4. Color can be measurement-driven in design, but current adequacy is unproven.
5. Public-to-real motif transfer: unmeasured.
6. A real-specific tiny motif head: not justified until transfer is measured.
7. Arrangement by geometry: unmeasured.
8. Density by geometry: unmeasured.
9. Scale by geometry: unmeasured.
10. Best internal-region approach: unknown without exhaustive/usefulness truth.
11. Custom internal-region training: not justified yet.
12. DINOv3 improvement: not evaluated.
13. Foundation-model fine-tuning: not justified.

Principal next action: **human physical-group assignments**, followed by the
new design and exhaustive-region review modes. No assistant-filled values are
being promoted to human truth.

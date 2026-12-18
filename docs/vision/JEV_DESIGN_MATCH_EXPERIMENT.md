# Jev visual design matching — offline experiment

Branch: `experiment/jev-design-match`. This does not change Item Master, inventory, purchases, production, sales, invoices, worker queues, or deployed models. `operationalEffect` is `none`.

## Audit and what is reused

Existing vision work stays where it is:

- DINOv2, SAM2, visual decomposition, and the garment worker (`workers/ai/README.md`, `lib/server/garment-worker.ts`, `lib/visual-decomposition/`) are untouched. No second worker or queue was added.
- Design fingerprint v1 (`docs/vision/DESIGN_FINGERPRINT_V1.md`, `scripts/vision_benchmark/fingerprint_search.py`) remains the retrieval contract. The experiment reads its comparable scores (`whole`, `structure`, `palette`). It does not write product, SKU, or design-family links.
- Grounded surfaces v2 and the 22 October quality evaluation are mask and motif diagnostics. They are not same-design pair labels.
- The frozen 97-photo fingerprint cohort is not verified same-design ground truth. It is excluded from this dataset.
- Human review stays separate from model output. Reviewers can mark a pair unassessable.

Jev 1.14 is pinned as `jev-1.14.0`. Images require `TypeSafe-Danger-Zone-Images: true`. The published price is $0.042 per million input tokens. Box answers are ignored unless a separate presence question is at least 0.5. That threshold is uncalibrated. Jev is not fine-tuned per customer.

## What a match means

The labels are `exact_visual_design`, `same_design_different_colourway`, `bespoke_derivative`, `different_design`, and `insufficient_evidence`.

A visual label does not assign a supplier article, a sellable variant, or a physical item. For bespoke work the operational chain stays reference design, requested change, sales order, sourced article, received item, invoice. This experiment only compares photographs.

## Methods

- **Baseline.** Fingerprint scores mapped by a rule chosen on the development split, then frozen. Missing or incomparable scores become `insufficient_evidence`. The baseline cannot see a requested modification, so bespoke pairs stay uncertain unless the scores are already decisive.
- **Jev.** Two prepared images and versioned questions (`jev-design-match-prompts-v2`): category, motifs, embroidery placement, neckline, sleeves, colour difference, requested modification, enough evidence, then one relationship choice. Feature answers stay separate. They are not combined into a score.
- **Hybrid.** Fingerprint retrieval returns at most five candidates. Jev must verify one. If every candidate is different or insufficient, the result is no reliable match, even when a candidate ranks first.

Calls leave the machine only when `THREADFLO_JEV_EXPERIMENT=1`, `TYPESAFE_API_KEY` is set, and the photograph is marked authorized for external processing. Tests use a mock. No merchant image is sent.

## Dataset

`jev-fixture-v1` is a synthetic fixture in `lib/vision/jev-experiment/fixture.ts`: 10 photographs, 3 development pairs, 2 holdout pairs, and 1 unassessable pair that is excluded from scores. Families do not cross the split. There are not 100–200 independently reviewed garment pairs available to this experiment.

Image preparation rotates EXIF into pixels and fits the published 280–1568 limits. Still PNG and JPEG only.

The private review page (`benchmarks/jev-design-match/review.html`) shows two photographs, a zoom control, a relationship choice that includes **Cannot assess**, and a bespoke feature table only when a requested change was recorded. It contains no fingerprint score and no Jev answer. `reveal` stays closed until one reviewer has labeled the pair, and stays closed while two reviewers disagree.

Real photographs are accepted only through `acceptPhoto`, which requires a hash, source, owner, and a known permission. `REAL_PHOTOS` is empty. Eligibility on 7 Nov 2026: 0 photographs, 0 design families, 0 reviewed pairs, 0 authorized for external processing. The 30–50 photograph and 10–20 family targets are unmet. No merchant image was copied in.

## Metric correction

The first synthetic report is preserved in `docs/vision/jev-design-match-report-v1.json`. It reported scripted Jev different-design recognition of 1/1 while also reporting one abstention. That 1 counted `insufficient_evidence` as a successful rejection.

The corrected evaluator in `lib/vision/jev-experiment/metrics.ts` keeps a numerator and a denominator on every rate. An abstention is excluded from answered accuracy and is a miss in overall accuracy. Different-design rejection counts only an explicit `different_design` answer. Retrieval recall uses queries that have a relevant candidate in the pool. Reranking accuracy uses only the queries where that candidate was retrieved. End-to-end success means the verified candidate is the relevant one, or every candidate was explicitly rejected when the pool has no relevant design.

## Corrected synthetic holdout

Regenerated into `docs/vision/jev-design-match-report-v2.json`. Same fixture, same scripted judgments, corrected denominators. These are not garment accuracy and not TypeSafe cost. Provider evaluation remains blocked.

| Holdout method | Overall pair accuracy | Answered accuracy | Exact recall | Different-design rejection | Abstentions | Coverage |
|---|---:|---:|---:|---:|---:|---:|
| Fingerprint baseline | 2/2 | 2/2 | 1/1 | 1/1 | 0/2 | 2/2 |
| Scripted Jev | 1/2 | 1/1 | 1/1 | 0/1 | 1/2 | 1/2 |
| Hybrid | 1/2 | 1/1 | 1/1 | 0/1 | 1/2 | 1/2 |

Hybrid retrieval on the one query that has a relevant candidate: top-1 0/1, top-5 1/1, rerank given retrieval 1/1. End-to-end is 1/2. The exact pair verifies the lower-ranked photograph after the lookalike is rejected. The different-design pair is an abstention, because the only scripted Jev answer is insufficient evidence. A fingerprint fallback is not allowed to turn that refusal into a rejection. Colourway, bespoke, and feature agreement are 0/0. Latency is null. Cost is $0.

`npm run test:jev-design-match` passed 6 checks, including an incorrect retrieved candidate, a Jev refusal, rejection of every candidate, review disagreement, and an empty real dataset.

## Recommendation

Collect authorized photographs and independent labels before any further model work. Do not call TypeSafe, fine-tune a matcher, or pilot Jev on this evidence. The current labels cannot show whether feature comparisons reject near-matches, and they cannot show whether Jev reduces false design matches.

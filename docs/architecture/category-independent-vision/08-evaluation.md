# 08 — Evaluation plan and results

Module: `lib/vision/category/evaluation.ts`. Manifest schema: `threadflo.category-eval-manifest.v1`. No model was trained, fine-tuned or run.

> **Real-world accuracy: NOT EVALUATED.** Every number below comes from ten fictional scenarios and a scripted "model". They test the framework and the guard. They say nothing about how well SAM, DINOv2 or a VLM will do on caps. The earlier real-garment saree evaluation has not demonstrated commercial acceptance either (Phase 7 NO-GO); its synthetic results must not be read as validated accuracy.

## What `evaluateCategory` measures

| Metric | How |
|---|---|
| Image coverage | Share of products with a usable photograph of each view; share missing a required view |
| Segmentation quality | Box IoU of predicted vs labelled regions; share ≥ 0.5; missing predictions |
| Retrieval quality | Recall@1 and @5 against a person's judged closest product; novel queries counted separately |
| Attribute accuracy | Correct / answered, per attribute, after the guard |
| Abstention | Abstained / (answered + abstained), per attribute |
| False positives | `rawUnsupportedAnswers` (model values for attributes the photographs cannot show), `guardedUnsupportedAnswers` (must be 0), `wrongProposals` |
| Missing evidence | Share of products where an attribute is `insufficient_image_evidence` |
| Inference latency | p95 from worker measurements; `null` when only fixtures exist |
| Computational cost | Worker CPU seconds; `null` when unmeasured. No GPU, no paid inference |
| Human review burden | Proposals needing review, total and per product |

Every rate is reported with its count, denominator and a descriptive 95% Wilson interval (`binomialUncertainty`). The report records the manifest's sha256 and the exact `protocolId@version`; a manifest for another version is refused.

## Synthetic results (`cap-v0-synthetic-scenarios-001`)

Full output: [evidence/synthetic-results.json](evidence/synthetic-results.json).

Scenarios: front-only listing; front + side; full five-view set; rear only (required front missing); blurred front with usable side; trucker with a classifier-labelled front; front only with supplier/merchant metadata; colourway variant; bucket hat; three photographs with no view labels.

The scripted model states the true value of **every** labelled attribute, visible or not, and gets one silhouette wrong.

| Check | Result |
|---|---|
| Model answers for attributes the photographs could not show | 5 |
| …that survived the guard | **0** |
| Wrong proposals reaching review | 1 (the planted silhouette error) |
| Products missing the required `front` view | 3 / 10 (rear-only, blurred front, unlabelled) |
| View coverage | front 7, side 5, rear 3, top 1, detail 1, interior 0 (of 10) |
| Closure: proposed / abstained / insufficient evidence / metadata | 3 / 2 / 6 / 1 |
| Material: requires metadata / metadata provided | 9 / 1 |
| Retrieval Recall@1 on the colourway pair | 2 / 2 (synthetic vectors; interval 0.34–1.00) |
| Segmentation mean IoU (fixture boxes) | 0.70; 3 / 5 ≥ 0.5; 1 missing |
| Review burden | 33 proposals, 3.3 per product |
| Latency, compute | not measured (null) |

What this shows: the guard works on the cases constructed for it; the coverage report finds the products that need more photographs; the metrics and refusals are wired. What it does not show: any model's accuracy on caps.

## Required before a real-world claim (`realWorldReadiness`)

Current gaps (all 16 reported by the function): synthetic evidence class; < 100 products; < 300 images; images without Connect consent ids; views without a person's verification; single labeller; < 30 labelled examples for every value of every image-observable categorical attribute; < 200 similarity pairs; single judge per pair.

The floors (`REAL_WORLD_FLOOR`) are planning minimums, not validated sample sizes. Meeting them makes an evaluation possible and approves nothing.

## Exactly what real-world evaluation needs

1. **Authorization.** A Connect connection to the pilot merchant's Shopify with consent purpose `catalogue_image_intelligence`, no training, no cross-tenant use, defined retention (D-08), and `fetchDocument` for `MediaImage` (Agent 1).
2. **Photographs.** ≥ 300 original images across ≥ 100 cap products, as already published — no new photo shoot. Record which products have side, rear, top and detail views.
3. **View labels.** A person labels each image's view (the classifier may pre-fill).
4. **Attribute labels.** Two independent labellers per image-observable attribute, blind to model output, with "cannot tell from these photos" as an allowed answer. Adjudication recorded. Supplier/merchant metadata collected separately for material, size, fit, closure and panel count.
5. **Similarity judgements.** ≥ 200 product pairs, two judges, three classes (same product / similar / different), sampled to include colourways, reused photographs and hard negatives.
6. **Segmentation labels.** Region boxes or polygons for `whole`, `visor`, `decoration` on a subset (≥ 50 images).
7. **Worker run.** SAM, DINOv2 and the VLM on local CPU/MPS through the existing worker, with heartbeat timing and CPU seconds recorded. The known Qwen 180 s timeout must be resolved or the VLM call moved to an approved API (D-09).
8. **Split.** Product-grouped development / holdout split frozen before any threshold is chosen, as the saree evaluation does.
9. **Acceptance thresholds** for per-attribute precision, abstention and Recall@5, agreed with the founder before the run.

# 02 — Existing infrastructure reused

Nothing listed here was replaced or modified. The new modules import it.

| Capability | Existing implementation | How this branch uses it |
|---|---|---|
| SAM-based segmentation | SAM 2.1 Tiny in `workers/ai`, `lib/visual-decomposition/engine.ts` | Declared as the `whole` region specialist in `cap-v0`. Segmentation quality is measured by `evaluateCategory` (IoU). No model change |
| DINOv2 embeddings | `lib/visual-decomposition/pretrained.ts` (`DINO_MODEL`, `DINO_VERSION`, `DINO_PREPROCESS`), `visual_embeddings` | Both protocols pin the same model, version, preprocessing and dimension (384). Spaces are additionally keyed by category and protocol |
| Vector validation, cosine | `usableVector` in `visual-decomposition/similarity.ts`, `cosineSimilarity` in `engine.ts` | `compareProducts` calls both |
| Visual-language model | Qwen2-VL-2B semantic stage, `lib/server/vision-provider.ts` | Unchanged. Its outputs become `ModelAttributeOutput` and pass through `guardModelOutput`. Prompt changes for caps are not made here (see 11) |
| Image quality | `prepareInvoiceImage` in `lib/intelligence/image-quality.ts` (Laplacian blur variance) | Called by `admitProductImage`; adds a `low_resolution` issue below 600 px on the short side |
| Capture sessions, guided capture | `lib/vision/capture-session.ts`, `guided-capture.ts`, `guided-flow.ts`, migration 105 | `saree-v1` is read from `CAPTURE_PROTOCOLS` and `TASK_EVIDENCE`. Generic `missingRequiredViews` is checked against the saree function. Screens untouched |
| Region specialists | `lib/vision/region-specialists.ts`, migrations 106–107 | Specialist names recorded per region. Region vocabulary from `REGION_KINDS` |
| Similarity search, motif gallery | `motif-gallery.ts`, `motif-identities.ts`, 108–111 | The motif gallery mechanism is the template for `decoration_similarity` in caps. Not wired yet |
| Human verification | Coverage review RPC (105), motif review, independent review | Every guarded proposal has `requiresHumanReview: true`; view labels distinguish classifier from person |
| Attribute promotion | `motif-promotion.ts` (`PROMOTABLE`, `promotableValues`), 113 | `saree-v1.attributes` is exactly `PROMOTABLE` with the same vocabulary |
| Model and protocol versioning | `BASELINE_PIN`, model cards, `vision_eval_manifests` | Protocols are semver-versioned; manifests pin `protocolId@version` and are checksummed |
| Evaluation manifests and statistics | `lib/vision/evaluation.ts` (`binomialUncertainty`, Wilson intervals), `verified-evaluation.ts` | All rates in `evaluateCategory` use `binomialUncertainty` |
| Canonical identity and links | `lib/canonical/links.ts` (`proposeLink`, `identitiesEqual`) | `identical_product` requires `identitiesEqual`; tests show a probabilistic verified `same_as` is refused |
| Upload limits | `MAX_FILE_BYTES` in `lib/vision/contracts.ts` | Admission size limit |
| Observability | Worker heartbeats, execution evidence, `visual_pipeline_runs` | Unchanged. Latency and compute fields in the evaluation report expect worker measurements |

## What was not reused, and why

- `evaluateRetrieval` in `lib/vision/evaluation.ts` is shaped around saree motif families, design-family splits and gallery reference ids. Category retrieval in `evaluateCategory` computes Recall@1/@5 directly with the same Wilson intervals instead of bending that type.
- The saree `coverageApplicable` / `decideSubmission` logic stays the saree authority. Its whole-layout rule (body, border, pallu visible plus spatial relationships) is saree-specific and is not generalized speculatively.

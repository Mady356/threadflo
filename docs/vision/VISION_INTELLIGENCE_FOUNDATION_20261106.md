# Vision Intelligence foundation

## Audit and implementation plan

Base `435ead7` on `codex/vision-intelligence-foundation`. The Threadflo Brain documents 00–09 govern this work. DEC-003 and 02 F01 retain rich reviewed attributes, source evidence and stable Item Master identity. 03 and 04 separate photography from receipt, sale and custody. INT-W01 records a working roadmap. The planning branch is three commits ahead of the base and contains a static readiness contract, tests and a two-track architecture note. Its useful boundaries are carried into this implementation. The live Brain 08 retrieved for this audit records INT-W01 and DEC-001–018. The branch's reference to DEC-019 does not establish an accepted decision.

- Keep the existing leased `visual_pipeline_runs` consumer, original capture assets, capture proposal mapping and revision-fenced review. Extend the existing per-image result rather than adding a worker or queue.
- Reuse surface preprocessing, CIELAB measurements, region geometry, SAM 2.1 Tiny masks, and frozen DINOv2 crop/whole-photo vectors. Bind retry reuse to source and processing version and preserve completed stages when another stage fails.
- Introduce specialist results as evidence-linked proposals. Feed photographic colour through existing Smart Capture mapping, and expose independent observations and combined results in the existing authorized breakdown. Keep human review as the only path to accepted attributes.
- Reuse the dataset collector, split and approval registry for single-label candidates. Gate region and multi-label work on actual evidence. Keep optional paid inference dormant and exercise it only with fakes in tests.
- Verify with local tests, a timed fixture and read-only production metadata. Record unknown deployment and model-quality evidence explicitly.

[Threadflo Brain](https://drive.google.com/drive/folders/1NqpIEpXmxCy8uOgOKPeg2iU_Ayv3xMIr) · [Planning branch](https://github.com/Mady356/threadflo/tree/design/intelligence-vision-specialists-foundation-20261106)

## Pipeline audit

| Capability | Repository evidence | Delivery evidence |
|---|---|---|
| Capture and provenance | Private original and derivative storage in `lib/server/smart-capture.ts`. Stable asset/version records, active-view selection, profile bindings and pixel geometry. | Production schema probe returned true for claim, publish, bindings, receipts, profile CAS and finalization. New preprocessing verified locally. |
| Classical and surface decomposition | `engine.ts` and `surface-engine.ts` calculate image quality, masks, CIELAB distributions, repeat measurements, neutral regions and explicit descriptors. | Current repository implementation, local fixtures and historical evaluation. Surface masks remain provisional. |
| SAM and DINO | Existing Python process and optional persistent process reuse. Pinned SAM 2.1 Tiny, DINOv2 ViT-S/14 and 384D image/surface/detail descriptors. | Both completed on CPU and Apple MPS for the offline fixture. No current hosted hardware run was verified. |
| Qwen | Existing Qwen2-VL-2B visual-only request, validated vocabulary and bounded image/region references. Smart Capture maps a subset of visual hypotheses to the reviewed vocabulary. | Existing local and historical public-data evidence. The current fixture completed with category and motif abstentions on both devices. |
| Worker and retry | One lease-fenced queue, heartbeat, bounded subprocesses, partial publication, retry, source retake checks and revision CAS. | Production read showed seven queued leased-protocol jobs and last heartbeat 5 October 2026 at 12:08 UTC. Historical worker version `product-photo-integration-v1`. Current serving build, worker activity and connected inference remain unverified. |
| Human review | Proposal records, acceptance/rejection/clear history, verified visual-region reviews and scoped Item Master resolution. | Local contract, migration and review tests. Current analysis trace exposes independent and combined candidates. |
| Improvement and registry | Private dataset collector, explicit training rights, frozen splits, lightweight single-label trainer, held-out baseline, approval and rollback registry. | Production consent table is available. No business opted in. No current production candidate qualifies for training. |
| Evaluation and usage | Existing vision benchmark suite and the internal reliability reports. This branch records per-image attempt usage in the existing run output. | Historical public and annotated benchmarks inform test design. Their results do not measure this branch on retailer holdout images. |

[Prior matched vision evaluation](QUALITY_EVALUATION_20261022.md) · [Worker and hosting notes](../../workers/ai/README.md) · [Model improvement workflow](../model-improvement.md)

## Architecture

```mermaid
flowchart TD
  A["Private original asset and SHA-256"] --> B["Upright sRGB analysis image and quality"]
  B --> C["Existing leased worker and versioned per-image run"]
  C --> D["Classical surface regions and CIELAB"]
  C --> E["SAM mask proposals and DINO image / crop features"]
  D --> F["Photographic colour and repeat measurements"]
  E --> G["Approved category head in shadow"]
  D --> H["Existing visual-only Qwen baseline"]
  F --> I["Evidence-linked suggestions and disagreement"]
  G --> I
  H --> I
  I --> J["Employee review in Smart Capture and Product Passport"]
  J --> K["Reviewed attributes linked to Item Master"]
  K --> L["Authoritative records for Business Intelligence"]
  E --> M["Read-only similarity experiment"]
  J --> N["Consented, reviewed, design-disjoint evaluation"]
  N --> O["Existing approval and rollback registry"]
  O --> G
```

Original and processed hashes, source asset, run, recipe and pipeline version bind reuse to one business and one run. Successful SAM or DINO output survives failure of its sibling stage, including process-level failures. A retake, changed bytes or recipe, different asset, or different scope invalidates reuse. Capture preserves originals. For analysis, transparent pixels are composited on white and explicitly flagged.

The specialist contract carries status, score kind, model and feature versions, original and processed source identity, and pixel-region or observation references. Neutral masks carry no garment-part identity. The Smart Capture adapter reuses the Colour specialist’s surface measurements and only maps attributes to an unambiguous component. Existing canonical review still controls acceptance. Product Passport shows competing candidates without selecting one, and a reviewed value stays authoritative at its exact scope. The admin trace keeps the candidates and their provenance available for inspection.

## Specialists

| Capability | Method and maturity | Data or approval required | Inference cost |
|---|---|---|---|
| Colour | Implemented. CIELAB ground distribution, dominant photographic family, accent range and coverage per visible surface. | Reviewed examples spanning illumination, shadows, sheen, transparency and background contamination to quantify reliability. | Reuses the classical stage. Whole specialist pass measured below. |
| Category | Existing visual-only Qwen plus an optional registry-approved DINO head in shadow. Unknown remains a valid result. | 500 eligible products, at least two supported classes and at least five groups per class per split, plus existing calibration, comparison and promotion gates. | Shared DINO cost and head runtime when enabled. Qwen baseline measured below. No approved category head was timed. |
| Pattern and motif | Classical repeat/contrast statistics and localized Qwen motif-family/arrangement hypotheses. Multi-label export and paired evaluation implemented. | Exhaustively reviewed positive and negative label sets, crop validity, condition coverage and a dedicated training protocol. | Shared classical and Qwen costs. Learned heads unmeasured. |
| Structure | Explicit unsupported status for neckline, collar and sleeve in the new contract. Existing single-label training gates retained. | 300 eligible products per attribute and correctly localized, reviewed crops with matching DINO vectors. | Unmeasured. |
| Work and embellishment | Explicit unsupported status in the new contract. Existing hypotheses remain provisional visual evidence. | Reviewed regions and multi-label appearance sets that distinguish decoration from physical material or verified manufacturing technique. | Unmeasured. |
| Similarity | Read-only cosine ranking of the two public fixtures, restricted to a compatible descriptor version, dimension and level. | Scoped, authorized corpus and verified retrieval benchmarks before catalogue rollout. | Reuses stored vectors. No model call for a query. |
| Commercial fallback | Provider-neutral adapter with budget reservation, source binding, region validation and usage fields. Dormant. | Approved provider, tenant allowance policy and privacy/quality validation. | No commercial calls or billed usage during this work. |

For a future category shadow run, configure `THREADFLO_VISION_SHADOW_CATEGORY_PIN=ID@VERSION` on the worker only after existing registry approval and activation. The worker verifies the exact model and artifact, uses an existing whole-photo feature for one linked garment, and records the result alongside Qwen in the admin trace. Approval of a head does not give it write authority. Pattern family is an `enum_list` in the current vocabulary and is blocked from the single-label trainer even when a row has one visible label.

## Current dataset readiness

Read-only audit `vision-foundation-20261106-review` completed against the bound production project on 6 November 2026 in 2.33 seconds. It found **31 canonical profiles, one reviewed value, zero verified images, zero verified legacy claims and zero explicit training opt-ins**. The consent table was available. No licensed public corpus is configured in this audit. The collector skipped access to source photos for businesses without consent.

| Attribute | Eligible products / images / design groups | Verified labels / region bindings / DINO feature rows | Train / validation / holdout | Remaining data requirement |
|---|---:|---:|---:|---|
| Primary / secondary colour | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | Reviewed photographic colour and condition slices. |
| Category | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | Explicit category confirmation, visual evidence, consent and single-garment whole-photo feature. |
| Pattern family | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | Exhaustively reviewed multi-label surface crops. |
| Motif family / arrangement | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | Exhaustively reviewed multi-label regions with separate family and arrangement labels. |
| Repeat measurements | — | — | — | The catalogue has no reviewed numerical repeat-measurement target in this audit. |
| Neckline / collar / sleeve length / sleeve style | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | Validated crop-to-attribute association and consented labels for each field. |
| Work appearance | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | Reviewed appearance sets localized to the visible decoration. |

All eligible class distributions, condition slices and rights counts are empty. The local audit emits per-attribute group/split counts, region bindings, features and rights without exporting photos. Region-label evaluation compares baseline, candidate and combined outputs on the same frozen exhaustive holdout. It reports per-class precision, recall, F1 and accuracy, coverage, abstention, failures, Brier score, localization IoU, condition slices, latency, peak memory, measured cost and correction rate where populated. This was exercised with synthetic predictions. Real paired results, calibration, near-duplicate leakage checks beyond exact image hashes and human correction frequency remain unmeasured.

## Timings and cost

One checked-in kurta fixture, cold per-job subprocesses, offline pinned weights. The same input completed on CPU and Apple MPS. Each run produced 17 DINO vectors, four photo-colour candidates and one repeat-measurement candidate. The combined output abstained on category, motif family and motif layout. This is a runtime and abstention check.

| Stage | CPU | Apple MPS | Process RSS at measurement, CPU / MPS |
|---|---:|---:|---:|
| Capture normalization | 7.8 ms wall | 10.3 ms wall | — |
| Classical decomposition | 758 ms wall | 1,047 ms wall | — |
| SAM init + inference | 845 + 607 ms | 1,198 + 1,146 ms | 1.32 / 0.64 GiB |
| DINO init + inference | 248 + 215 ms | 346 + 102 ms | 1.32 / 0.67 GiB |
| Qwen init + inference | 13,446 + 30,332 ms | 10,235 + 2,914 ms | 6.53 / 3.30 GiB |
| Qwen subprocess including overhead | 46.28 s wall | 14.16 s wall | Same process as preceding row |
| Specialist contract projection | 1.80 ms wall | 0.51 ms wall | — |
| End-to-end image analysis | **49.64 s** | **19.45 s** | — |
| Same-run retry, completed stages reused | **27.30 ms** | **16.71 ms** | — |

The worker also captures available process CPU time and attempt/cache status. The MPS run recorded 1.40 s SAM, 0.34 s DINO and 6.52 s Qwen process CPU time. RSS is host-process peak memory, with cumulative high-water marks in a shared process. GPU active time, energy, queue wait, hosted compute and billed per-image cost were not measured. No paid inference or infrastructure was provisioned. For illustration, a host charged at USD 1/hour and allocated solely for each measured image-analysis interval would cost about USD 0.0138 per CPU run or USD 0.0054 per MPS run. This estimate excludes idle time, storage, networking and throughput effects.

Run the benchmark with installed weights in `models/` and the existing vision Python environment.

```sh
PYTHONDONTWRITEBYTECODE=1 HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1 THREADFLO_VISION_DEVICE=cpu \
  node --import tsx scripts/vision-foundation-benchmark.ts
```

Set `THREADFLO_VISION_DEVICE=mps` on an Apple host with Metal access. The sandboxed MPS attempt rejected device access and retained the classical results. The subsequent local Metal run completed all stages.

## Local verification

- `node --import tsx scripts/vision-foundation-tests.ts` covers original and recipe binding, transparency, Colour and Qwen evidence, abstention and disagreements, employee precedence, fallback authorization, compatible similarity and multi-label evaluation.
- The surface, Smart Capture, Capture v2, worker stage, model process, model improvement, product analysis trace and visual decomposition suites passed. The offline vision benchmark suite passed 138 tests. TypeScript and the production Next.js build passed with lint and dependency warnings.
- A fresh loopback-only PostgreSQL fixture passed independent lease claims and recovery, persistence, and an actual worker process run. The persisted output held the source hash, unreviewed Colour candidates and per-stage usage. Two existing test fixtures were brought in line with the visual-evidence gate and active surface version.
- The frozen production audit stopped category training at the data gate. The single-label trainer rejected the multi-label Pattern task. No candidate was trained.

## Review and next steps

- Use `git diff 435ead7..HEAD --stat` for the changed-file inventory. Key files are `lib/server/garment-worker.ts`, `lib/visual-decomposition/specialists.ts`, `lib/passport/vision-review.ts`, `lib/intelligence/improvement/collect.ts` and the two `scripts/vision-foundation-*.ts` entry points.
- For the next quality pass, obtain explicit training rights and collect reviewed images under representative shop conditions. Measure Colour on that set, validate the region-to-attribute mapping, and calibrate abstention on held-out design groups before considering classifier activation.
- Verify a current worker in an approved environment before evaluating hosted capture or processing the production backlog. Keep existing approval, rollback and review boundaries for any future release.

# Threadflo Intelligence: two tracks, one trustworthy data foundation

**Architecture direction accepted for planning: 6 November 2026.** Product implementation and model-quality approvals are separate. Canonical product/approval status is in the Google Drive **Threadflo Brain** (00–09), particularly 01, 02, 05, 06, 07, 08 DEC-019 and 09. This file is a repository handoff, not a competing business specification.

## 1. Two systems, different kinds of truth

### Vision Intelligence — what can be observed in a photo
- Existing baseline: classical/surface measurements, SAM 2.1 regions, 384D DINOv2 representations, Qwen2-VL-2B unreviewed semantic suggestions.
- Build **specialists per attribute**, not one new model asked to know everything. Reuse the *same* image preprocessing, region geometry, frozen image features, provenance and review workflow. Do **not** train a separate backbone for each attribute initially.
- Colour: start with measured **photo colour**, not claimed physical colour; evaluate lighting, white balance, fabric sheen, multi-component scenes and calibration using a labelled test set. Avoid a newly trained colour classifier unless it outperforms the measured baseline.
- Motif family, motif layout and work/embellishment: different labels, often multi-label and local to a visible region. These need a region-level reviewed label/embedding contract before learning. The current single-label linear-head trainer is **not** a valid substitute for a multi-label target.
- Category/pattern: existing small frozen-embedding classifiers become offline candidates only after the canonical `trainingGate` is satisfied.
- Localized garment structures (necklines/collars): use evidence-linked region embeddings, never substitute a whole-garment DINO vector for a missing crop.
- Every output is a **suggestion**, with image asset/region, model and feature versions, calibration, uncertainty, and explicit employee review. Reuse `chooseSuggestion`: approved human values win; confident specialist/Qwen disagreement abstains rather than silently overwrite.
- Avoid attributing fibre composition, source/origin, true physical dye shade or precise technique from appearance alone.
- Existing `lib/intelligence/improvement/` supplies `buildDataset`, audited rights filtering, design/hash-disjoint splits, `trainingGate`, classifiers, registry, approved inference and promotion/retirement. **Do not duplicate these**.

New read-only planning contract: `lib/intelligence/improvement/specialist-plan.ts`. Its `productionEnabled: false` is intentionally fixed. It does not initiate training or alter live worker routing. `scripts/vision-specialist-plan-tests.ts` covers the no-activation and blockers. Run with `node --import tsx scripts/vision-specialist-plan-tests.ts` after installing existing project dependencies. No model performance or runtime test is implied by this document.

**Latest documented dataset baseline (5 October 2026)**: 18 canonical profiles, no eligible reviewed/consented images or verified category/neckline labels; training was correctly stopped. This is historical audit evidence and must be remeasured in the current store before making any new readiness assertion. Existing train gates include 500 distinct products for category/pattern/work and 300 for specified neckline/collar/sleeve attributes, plus multi-class and grouped split minima. Do not reduce them merely because the business wants early models. The separate multi-label motif gate is NOT yet defined; no model training is authorized by this document.

### Business Intelligence — what can be established from records
- Deterministic queries/report calculators read scoped, authoritative Purchase, stock, Production, Sales, Masters and verified accounting statuses; never rely on unreviewed visual guesses as financial or inventory truth.
- Ask Threadflo routes bounded user intents to allowlisted capabilities; the language model never generates executable SQL or receives a generic inventory/accounting mutation tool.
- Needs Attention is an event-/rule-derived notification **delivery surface**, not another mandatory dashboard. Evaluate only verified record states; per-record source, time, authorization, deduplication, resolution and delivery uncertainty must be retained.
- Model execution is optional for straightforward answers, summaries, calculations and alerts.
- Existing `lib/intelligence/capabilities.ts`, `lib/server/intelligence-reports.ts`, `lib/intelligence/insights.ts` and Intelligence v4 local tests are an implementation foundation, **not** proof of current hosted readiness.

## 2. First ten questions to validate

| Q | Ask | Required sources | Release posture |
|---|---|---|---|
| Q01 | Available variant stock and location | Verified inventory movements/current stock | Existing reporting foundation; hosted verification |
| Q02 | Outstanding work by karigar | Confirmed JI/JR, per-unit custody | Existing reporting foundation |
| Q03 | Overdue work | Sent jobs + recorded due dates + still-outstanding lines | Existing deterministic rule |
| Q04 | This month's confirmed sales | Issued SI snapshots, defined gross/net measure | Existing report; label gross versus receipts |
| Q05 | Recorded purchase value by supplier | Confirmed purchases and supplier identity | Existing report |
| Q06 | Unsold stock for 60 days | Receipt/availability dates + recorded sales | Existing report, coverage warnings |
| Q07 | Slow-moving items | Consistent stock unit, continuous availability and sales window | Existing report |
| Q08 | Customer outstanding amounts | Invoices, returns, payments and allocations | Conditional; not all live ledger semantics verified |
| Q09 | Why an extracted invoice differs from confirmed purchase | Private source files, extraction and confirmed record | Conditional; live OCR/hosted media verification |
| Q10 | What is blocking an SO's completion | SO line → PRD(s) → JI/JR and actual SI | Build/test end-to-end on latest rules |

Answer with exact scope, record references, timestamp, measure/unit and limitations; refuse or clarify missing evidence.

## 3. Five notification candidates (not approved trigger thresholds)

1. Overdue confirmed Production work with actual outstanding quantities.
2. Draft Job Receive blocked by material reconciliation — primary validation stays inline.
3. Verified Tally identity/mapping/reconciliation error — mere offline queue is not a critical alert.
4. Approaching promised customer order date with incomplete recorded work.
5. Slow movers / aged stock as a periodic digest, not urgent push.

Decide recipient roles, thresholds, frequency/quiet hours, permissions, retries, notification lifecycle and mobile/web delivery via pilot evidence. No automatic customer messaging. Preserve the distinction between `Needs Attention` insights and the independent Tally durable accounting outbox.

## 4. Model routing and cost policy

- **Rule engine first:** deterministic calculations, business validations, insights and status notifications do not require a paid LLM call.
- **Vision baseline:** cache per-source, versioned classical measurements/DINO features; run expensive Qwen analysis or an approved specialist only where useful; monitor latency and fallbacks. Do not invent a zero inference cost for self-hosted weights.
- **Text model:** bounded intent parsing with the cheapest measured provider meeting correctness thresholds; optional stronger paid model for complex interpretation, not for authoritative business arithmetic.
- **Documents:** select OCR/vision provider through measured field-level accuracy, latency and cost for Indian supplier invoices; manual fallback remains available.
- **Ledger:** per-business, per-capability counters for attempted/completed work, model/weights/provider version, input/output tokens, image/pages, GPU/CPU active seconds, retries, cache hits, estimated cost in currency and failures. Log only necessary metadata, not raw private customer prompts/photos in cost telemetry.
- **Subscription hypothesis:** essential deterministic alerts and ordinary operations in core; reasonable Smart Entry/Ask allowance; premium analysis/vision usage only after observing costs. No final plan, price, free quota or unlimited usage is approved.
- **Providers:** central authorization and budget enforcement before paid calls; customer consent and rights checked for any training; privacy/licensing audit; never infer commercial deployment permission from local model weights existing.

## 5. Gate and sequence

0. Verify current live code/DB, worker deployment, existing data rights and hosted RLS; compare Brain versus deployed behaviour.
1. **Instrumentation first:** versioned per-call telemetry for image and text workloads, with business scope and cost estimates; no sensitive prompt leakage.
2. **Baseline validation:** photograph conditions, region quality, colour measurement and OCR accuracy on permitted annotated examples; establish abstention and human correction rates.
3. **Offline specialist candidates:** start with eligible category/pattern and carefully localized single-label experiments; motif multi-label contract/evaluator next. Do not train with unverified or nonconsenting images.
4. **Business Intelligence pilot:** validate ten read-only questions, five exceptions, coverage, misleading answers, alert usefulness and rate/cost budgets.
5. **Promotion only after gates:** paired held-out data, approved model registry, pinned weights, rollback, no auto-write to master facts. Stronger model subscriptions and predictions follow measured value.

This branch adds only **read-only specialist readiness policy and its tests/documentation**. It does not train, deploy, trigger customer notification, apply migrations, spend provider credits, alter prices, move stock or post accounting.

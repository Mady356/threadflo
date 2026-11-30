# 04 — Saree compatibility

## What `saree-v1` is

`SAREE_V1` in `lib/vision/category/saree.ts` is built from the constants the pipeline already uses:

| Protocol field | Source |
|---|---|
| `protocolId: "saree-v1"` | The value stored in `vision_capture_sessions.protocol` (105:14) |
| Required views `overview, body_detail, border_detail, pallu_detail`; optional `motif_detail` | `CAPTURE_PROTOCOLS["saree-v1"]` |
| `tasks` | `TASK_EVIDENCE["saree-v1"]` (same object reference) |
| Regions `body, border, pallu, motif` | `REGION_KINDS` |
| Attributes `motif.family`, `pattern.family` and their vocabulary without `other` | `PROMOTABLE`, `promotableValues` |
| Embedding pin | `DINO_MODEL`, `DINO_VERSION`, `DINO_PREPROCESS` |
| Evaluation status `synthetic_only` | Phase 7: real-garment evaluation not run, pilot NO-GO |

Body, border, pallu and motif semantics are therefore exactly today's semantics. The saree whole-layout rule, fold prompt, coverage review and submission decision remain in `capture-session.ts` and are not changed.

## Verified

| Check | Where |
|---|---|
| Views, tasks and regions equal the live constants | `category-vision-tests.ts` "saree-v1 is derived from…" |
| Views and regions equal the CHECK lists in migrations 105, 106 and 107, parsed from the SQL files | "…matches the hardcoded database vocabulary" |
| Generic `missingRequiredViews` returns the same result as the saree function on five cases, including an asset with no checksum | "generic missing-view logic agrees…" |
| Saree proposals never auto-accept and keep the Phase 6B vocabulary | "saree attributes keep the Phase 6B vocabulary…" |
| Draft SQL: historical saree rows remain valid; `saree-v1` stays the default; the same five views and four regions are accepted and everything else refused | `category-protocol-sql-tests.mjs` |
| Existing suites still pass | `vision-capture-session-tests.ts`, `vision-phase3-tests.ts`, `vision-phase6b-tests.ts` |

## Existing data

Sessions, assets, region observations, specialist evidence, embeddings, galleries, evaluations and promotions keep their rows and meanings. Under the draft SQL each row resolves to `saree-v1` through the existing `protocol` column; no backfill is needed. Embeddings keep their model/version/preprocessing keys; the protocol adds category to the comparison key but does not rewrite vectors.

## Not changed on purpose

- 001 `component_type` CHECK (clothing profile components) — product side, Agent 3.
- 113 `attribute_key in ('motif.family','pattern.family')` — the promotion vocabulary is still saree-only by design; widening it is a later, reviewed change (see 09).
- The view list inside `attach_vision_capture_asset` and the whole-layout logic in the review RPC (105) — replaced only after their effective bodies are snapshotted, as the canonical RFC requires for RPCs.

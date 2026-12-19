# 11 — Remaining decisions

| Id | Decision | Options | Recommendation | Blocks |
|---|---|---|---|---|
| V-01 | Apply the protocol migration | apply after numbering; hold | Apply on the disposable project first, then the chain, after migration coordination | Cap sessions in the database |
| V-02 | Required cap views | front only; front + side; front + side + rear | **Front only**, with coverage advice. Requiring more would exclude most existing listings | Coverage UX |
| V-03 | Cap vocabulary | as drafted; revise after seeing real listings | Revise after reviewing ≥ 50 real listings with the merchant | Labelling |
| V-04 | VLM for cap attributes | local Qwen2-VL-2B; existing OpenAI provider with opt-in (D-09) | Local first; the 180 s timeout must be fixed before any batch | Real evaluation |
| V-05 | Labelling | founder + staff; contracted labellers | Two people per attribute, blind to model output; merchant staff for "cannot tell" calibration | Real evaluation |
| V-06 | Similarity relation in the canonical model | add a never-verifying `resembles` candidate; keep similarity vision-local | Keep vision-local until a review UI needs persistence | Near-duplicate review |
| V-07 | Promotion vocabulary (113) beyond `motif.family`/`pattern.family` | widen per protocol; keep saree-only | Widen only after V-03 and a passing evaluation | Cap attribute promotion |
| V-08 | Acceptance thresholds | per-attribute precision, abstention ceiling, Recall@5 | Founder sets them before the first real run | Any merchant-facing cap attribute |
| V-09 | Interior/label photographs | use for text extraction; exclude | Exclude from identity; allow size/material OCR only as merchant metadata with review | — |

Decisions already made upstream and respected here: D-08 (no training, no cross-tenant use), D-09 (local by default for Palitu images), D-16 (ingest + coverage first; attributes after evaluation).

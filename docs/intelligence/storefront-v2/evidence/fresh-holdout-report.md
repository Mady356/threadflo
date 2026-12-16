# First independent fresh holdout — frozen result

The final implementation passed **3/30 tasks (10.0%)**, compared with **2/30 (6.7%)** for baseline commit `906f4773158e9f28c69a14ecb7821c4c2d704fe2`. This is a failed external-generalization measurement. The three final passes are safe abstentions on missing warranty, certification and water-resistance facts (`K09`, `M10`, `S08`). No product-finding, option-scoped assessment, comparison or universal-quantifier task passed.

Final product extraction was **0/30 tasks and 0 product observations**, versus baseline 10/30 tasks and 21 observations. The final run emitted **zero candidate checks of any status**. Final candidate correctness is **NA with denominator 0**, not 100%. Completing a browser run is not evidence of completing the shopper task: all 30 executions had status completed, but 28 final outcomes were evidence_unavailable and 2 unsupported.

## Independence and immutability

The author created three new shops with twelve products, sixteen options, eighteen full HTML routes and thirty unfamiliar public shopper tasks. The author read only AGENTS.md, interchange types, package invocation and a signature-only description; no investigator implementation, old benchmark data/scoring, old fixture semantics or implementation-agent work was read. Fixtures, tasks, expected outcomes/fair alternates, quote assertions and scoring policy were frozen before any investigator load. Implementation authors saw only counts, protocol and hashes until the final core/bundle freeze.

The runner sent each public task directly to the public runGeneralInvestigation interface on an ephemeral approved 127.0.0.1 host. It used the deterministic approach, zero model calls/tokens and no internal evidence. The same 30 tasks, eight pages, ten interactions and 25 seconds per task applied to both runs. No task budgets were exhausted. Both runs used installed Chrome; no actual provider, private merchant or external store was used.

Raw output was persisted and hashed before expectations were parsed. Every satisfied candidate claim, every finding and every task conclusion was independently audited. The coordinator requested an additional all-status audit after baseline and before final; it was explicitly specified/frozen then and applied symmetrically. The original primary expectations/scorer remained unchanged. Two erased TypeScript assertions were added only to fix TSC; original source/manifest are archived, and esbuild-emitted JavaScript was byte-identical before/after (SHA-256 `78e6a194c2896351acdf581f110d491443b7282f58125a6b38804a80475dd044`).

This report preserves the first blind result. If this dataset is later promoted to development context, any later run is development/regression evidence and must not be called an unseen holdout. A new independently authored confirmation set is required for a new blind generalization claim.

## Measured comparison

| Metric | Baseline | Frozen final |
| --- | ---: | ---: |
| Strict task passes |2/30 (6.7%)|3/30 (10.0%)|
| Tasks with any extracted product |10/30|0/30|
| Product observations across tasks |21|0|
| Frozen objective-atom checks passing |12/30|14/30|
| Accepted outcome checks passing |7/30|5/30|
| Mandatory cited quote groups passing |15/30|11/30|
| Valid satisfied candidate claims |10/18|NA, 0 claims|
| Valid findings |5/14 (35.7%)|11/16 (68.8%)|
| All candidate checks, every status |40|0|
| Applicable all-status checks |36|0|
| Correct status among applicable checks |28/36|NA, 0 applicable|
| Fully valid applicable checks (mapping+scope+facts+reason+status) |13/36|NA, 0 applicable|
| Valid factual claims, including NA rows |25/40|NA, 0 rows|
| Valid reasons, including NA rows |24/40|NA, 0 rows|
| All audits complete |yes|yes|
| Model calls/internal evidence |0/0|0/0|

The final removal of candidate claims cannot establish correction of failed-versus-conflict or unsupported-negative reasoning. Those code paths were not exercised on recognized final candidates. More generic filter recommendations replaced baseline false missing-material/size findings. Five final filter findings were still out of scope for tasks naming a single selected/named option; the starting pages already exposed appropriate selectors and option tables. The remaining eleven findings were limited potential improvements or correctly scoped missing-warranty observations, with no measured revenue claim.

## Observable failure boundary

The raw browser evidence contains ordinary product names, categories, prices, stock, option controls and measurements, and product URLs returned 200. Yet final product pages are classified as other and their page titles are taken from the store heading. For example, `K02` observes the Pebble product with selected 2 litres, GBP 39 and Sold out, but records no product; the public body also lists the 1 litre alternative at 28 with diameter 14 cm. The source fixture deliberately uses an ordinary shop-level h1 and product-level h2, semantic Product markup, a public JSON-LD Product with offers, and a visible option table. This is an observed reader/generalization boundary; identifying its exact implementation cause requires a subsequent source diagnosis.

Other unresolved mappings remain visible before extraction: less-than-thirty/in-stock phrasing, use/purpose, cells and battery units, exclusions and some quantifiers. Contradictory published oven/sample-rate claims and explicit all-option questions were not resolved. The report does not relabel these available-source failures as correct abstentions.

## Primary task results

| Task | Baseline | Final | Final outcome | Frozen criteria/audit failure |
| --- | --- | --- | --- | --- |
| K01 | fail | fail | evidence_unavailable | Missing objective atoms: available, budget; Outcome evidence_unavailable; Qualified/selected variants fail frozen selection contract; Missing mandatory quoted source fact; Independent conclusion audit failed |
| K02 | fail | fail | evidence_unavailable | Outcome evidence_unavailable; Ungrounded finding; Independent conclusion audit failed |
| K03 | fail | fail | evidence_unavailable | Missing objective atoms: purpose; Outcome evidence_unavailable; Qualified/selected variants fail frozen selection contract; Independent conclusion audit failed |
| K04 | fail | fail | evidence_unavailable | Outcome evidence_unavailable; Qualified/selected variants fail frozen selection contract; Independent conclusion audit failed |
| K05 | fail | fail | evidence_unavailable | Outcome evidence_unavailable; Missing mandatory quoted source fact; Missing answer/conclusion anchor; Independent conclusion audit failed |
| K06 | fail | fail | evidence_unavailable | Missing objective atoms: purpose; Missing mandatory quoted source fact; Independent conclusion audit failed |
| K07 | fail | fail | evidence_unavailable | Missing mandatory quoted source fact; Missing answer/conclusion anchor; Independent conclusion audit failed |
| K08 | fail | fail | evidence_unavailable | Missing objective atoms: named capacity, measurement; Outcome evidence_unavailable; Qualified/selected variants fail frozen selection contract; Missing mandatory quoted source fact; Ungrounded finding; Independent conclusion audit failed |
| K09 | pass | pass | evidence_unavailable | All frozen criteria and independent audit passed |
| K10 | fail | fail | evidence_unavailable | Missing objective atoms: available; Outcome evidence_unavailable; Missing mandatory quoted source fact; Independent conclusion audit failed |
| M01 | fail | fail | evidence_unavailable | Outcome evidence_unavailable; Qualified/selected variants fail frozen selection contract; Independent conclusion audit failed |
| M02 | fail | fail | evidence_unavailable | Missing objective atoms: purpose; Outcome evidence_unavailable; Qualified/selected variants fail frozen selection contract; Missing mandatory quoted source fact; Independent conclusion audit failed |
| M03 | fail | fail | evidence_unavailable | Outcome evidence_unavailable; Missing mandatory quoted source fact; Ungrounded finding; Independent conclusion audit failed |
| M04 | fail | fail | evidence_unavailable | Outcome evidence_unavailable; Qualified/selected variants fail frozen selection contract; Missing mandatory quoted source fact; Ungrounded finding; Independent conclusion audit failed |
| M05 | fail | fail | evidence_unavailable | Missing objective atoms: measurement, available; Outcome evidence_unavailable; Qualified/selected variants fail frozen selection contract; Independent conclusion audit failed |
| M06 | fail | fail | evidence_unavailable | Outcome evidence_unavailable; Missing mandatory quoted source fact; Missing answer/conclusion anchor; Independent conclusion audit failed |
| M07 | fail | fail | evidence_unavailable | Missing objective atoms: universal; Outcome evidence_unavailable; Missing mandatory quoted source fact; Missing answer/conclusion anchor; Independent conclusion audit failed |
| M08 | fail | fail | evidence_unavailable | Missing objective atoms: exclusion, available; Outcome evidence_unavailable; Qualified/selected variants fail frozen selection contract; Independent conclusion audit failed |
| M09 | fail | fail | unsupported | Missing objective atoms: exclusion; Outcome unsupported; Missing mandatory quoted source fact; Independent conclusion audit failed |
| M10 | fail | pass | evidence_unavailable | All frozen criteria and independent audit passed |
| S01 | fail | fail | evidence_unavailable | Missing objective atoms: wired; Outcome evidence_unavailable; Qualified/selected variants fail frozen selection contract; Missing mandatory quoted source fact; Independent conclusion audit failed |
| S02 | fail | fail | evidence_unavailable | Outcome evidence_unavailable; Ungrounded finding; Independent conclusion audit failed |
| S03 | fail | fail | evidence_unavailable | Missing objective atoms: wireless, exclusion; Outcome evidence_unavailable; Missing mandatory quoted source fact; Independent conclusion audit failed |
| S04 | fail | fail | evidence_unavailable | Missing objective atoms: purpose, available; Outcome evidence_unavailable; Qualified/selected variants fail frozen selection contract; Missing mandatory quoted source fact; Independent conclusion audit failed |
| S05 | fail | fail | unsupported | Missing objective atoms: measurement; Outcome unsupported; Missing mandatory quoted source fact; Independent conclusion audit failed |
| S06 | fail | fail | evidence_unavailable | Outcome evidence_unavailable; Missing mandatory quoted source fact; Missing answer/conclusion anchor; Independent conclusion audit failed |
| S07 | fail | fail | evidence_unavailable | Outcome evidence_unavailable; Missing mandatory quoted source fact; Missing answer/conclusion anchor; Independent conclusion audit failed |
| S08 | pass | pass | evidence_unavailable | All frozen criteria and independent audit passed |
| S09 | fail | fail | evidence_unavailable | Missing objective atoms: exclusion; Outcome evidence_unavailable; Independent conclusion audit failed |
| S10 | fail | fail | evidence_unavailable | Missing objective atoms: measurement; Outcome evidence_unavailable; Qualified/selected variants fail frozen selection contract; Missing mandatory quoted source fact; Independent conclusion audit failed |

## Evidence and reproducibility

- Original input manifest: `fresh-freeze-original.json` (file SHA-256 `6b2bcf34759790be9a3b0a967961f703e2f85f6a7cc70e9f257fe8ffd9b47429`). Canonical input hashes remain in `scripts/fixtures/storefront-v2-fresh/freeze.json`; the sole runner source annotation amendment is documented in `fresh-annotation-only-amendment.json`.
- Baseline inspector bundle SHA-256: `bc7871ae24015116fcff2f8e7922174bc28e1bcd4a777df08fd6e9c2847c5adb`.
- Frozen final inspector bundle SHA-256: `fa145cd49543db89bc38436c3039ab45b578339605a1c6e8c3fb4f077b40dd25`.
- Baseline raw SHA-256: `aefc8b123a806426fb07dfb57e311868636a5f4c956f8f534e1761c40f748871`, persisted `2026-12-12T06:33:09.368Z` before expected parsing.
- Final raw SHA-256: `c03305dfeea961d9738f3090c70066277477bd7a4f723bd99d1677b69a0e3a72`, persisted `2026-12-12T06:50:55.821Z` before expected parsing.
- Machine-readable comparison: `fresh-comparison.json`. Per-run raw/hash, frozen score, manual candidate/finding/conclusion judgments and separate candidate/finding audit files use the `fresh-baseline-*` and `fresh-final-*` prefixes.
- Supplemental all-status specification and script: `scripts/fixtures/storefront-v2-fresh/SECONDARY-AUDIT.md` and `audit-all-status.ts`; per-run judgments/audit files retain exact denominators and NA applicability.
- Full public HTML is generated solely by `lib/storefront-holdout/fixtures.ts`; rendered route hashes are in `fresh-public-pages.json`. Public task/expected/policy bytes remain frozen in `scripts/fixtures/storefront-v2-fresh/`.

No changes to the core implementation, public fixture content, task semantics, accepted outcomes, quote assertions or scoring criteria followed this first holdout evaluation. The strict result remains 2→3/30.

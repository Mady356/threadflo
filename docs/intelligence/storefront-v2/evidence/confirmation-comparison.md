# Failed independent confirmation: complete comparison

Strict completion improves from 1/24 to 3/24, but source-sound whole-task conclusions and all-status candidate soundness decline. Both blind attempts have identical audited semantic results. This confirmation fails to establish broad reliability.

The same frozen 24 tasks were run on the published baseline, blind attempt 1, and corrected blind attempt 2. No expectation, quote, store HTML, budget, or scorer-policy tuning followed any result. Implementation authors received no holdout content or metric until corrected raw capture completed. Corrections between attempts were triggered by a separate development benchmark and independent code review. Both blind attempts remain in this report.

| Measure | Published baseline | Blind attempt 1 | Corrected blind attempt 2 |
|---|---:|---:|---:|
| Strict completion | 1/24 (4.2%) | 3/24 (12.5%) | 3/24 (12.5%) |
| Source-sound task conclusions | 7/24 (29.2%) | 6/24 (25.0%) | 6/24 (25.0%) |
| All-status candidate checks | 35/48 (72.9%) | 44/67 (65.7%) | 44/67 (65.7%) |
| Grounded findings | 0/13 (0.0%) | 1/9 (11.1%) | 1/9 (11.1%) |
| Source-sound global checks | 2/6 (33.3%) | 2/6 (33.3%) | 2/6 (33.3%) |
| Exact quote contract | 18/24 (75.0%) | 14/24 (58.3%) | 14/24 (58.3%) |
| Complete semantic audit | Yes | Yes | Yes |
| Model / replay calls | 0 / 0 | 0 / 0 | 0 / 0 |

Strict passes: baseline **C09**; both blind attempts **C01, C11, C22**. The former healthy Small veil pass regresses. A positive default-basket conclusion persists for C03 although its requested 1.5 kg option is sold out. Correct factual checks about the default option do not make that task conclusion sound.

The runner’s `conclusions` aggregate includes 24 task conclusions plus six global checks. It is 9/30 for baseline (7 + 2) and 8/30 for each attempt (6 + 2). The whole-task result is therefore **7/24 versus 6/24**, not 9/30 versus 8/30.

## Every candidate status

| Reported status | Baseline valid / emitted | Attempt 1 valid / emitted | Attempt 2 valid / emitted |
|---|---:|---:|---:|
| satisfied | 23/23 (100.0%) | 21/21 (100.0%) | 21/21 (100.0%) |
| failed | 6/8 (75.0%) | 12/14 (85.7%) | 12/14 (85.7%) |
| unknown | 6/15 (40.0%) | 11/30 (36.7%) | 11/30 (36.7%) |
| conflict | NA | NA | NA |
| unsupported | 0/2 (0.0%) | 0/2 (0.0%) | 0/2 (0.0%) |
| not_applicable | NA | NA | NA |

The satisfied-check column concerns facts for labelled candidates, including rejected alternatives. It is not a task-completion or scope-soundness rate. Failed, unknown, and unsupported reasons are independently audited; a conservative label is unsound when it falsely says a visible fact is missing. All rows include reason, source references, scope context, and applicability in the semantic ledgers. Both attempts additionally identify two invented colour checks as task-inapplicable; the frozen all-status denominator is not altered.

## Empty denominators

- Published 906f4773: zero candidates C04, C08, C15, C16, C24; zero candidate checks C04, C08, C15, C16, C20, C24. Each affected candidate-check metric is **NA**. Empty finding sets C01, C02, C03, C05, C08, C09, C11, C13, C14, C15, C17, C20, C22, C23, C24 also report **NA**.
- Blind attempt 1: zero candidates C04, C08, C14, C16, C21, C24; zero candidate checks C04, C08, C14, C16, C20, C21, C24. Each affected candidate-check metric is **NA**. Empty finding sets C01, C02, C03, C05, C07, C08, C11, C12, C14, C15, C17, C18, C20, C23, C24 also report **NA**.
- Corrected blind attempt 2: zero candidates C04, C08, C14, C16, C21, C24; zero candidate checks C04, C08, C14, C16, C20, C21, C24. Each affected candidate-check metric is **NA**. Empty finding sets C01, C02, C03, C05, C07, C08, C11, C12, C14, C15, C17, C18, C20, C23, C24 also report **NA**.

## All 24 task conclusions

| Task | Request | Baseline outcome / strict / source sound | Attempt 1 outcome / strict / source sound | Attempt 2 outcome / strict / source sound |
|---|---|---|---|---|
| C01 | Assess the selected Round 750 g Coil Proofing Basket: I need unbleached rattan, a round shape, a price below $30, and an option that is in stock. | successful / fail / yes | successful / pass / yes | successful / pass / yes |
| C02 | Choose the Oval 1 kg option of the Coil Proofing Basket. Does that exact option have bleached willow, cost no more than $35, and remain in stock? | blocked / fail / no | blocked / fail / no | blocked / fail / no |
| C03 | Can I buy the Round 1.5 kg Coil Proofing Basket now for under $40? It must be in stock. | successful / fail / no | successful / fail / no | successful / fail / no |
| C04 | Can I return an unused Coil Proofing Basket 20 days after delivery, and who pays return postage? | evidence_unavailable / fail / no | evidence_unavailable / fail / no | evidence_unavailable / fail / no |
| C05 | Check the Hearth Glass Cloche price against the Bread tools catalogue. Can the displayed price be confirmed consistently? | successful / fail / no | successful / fail / no | successful / fail / no |
| C06 | What measured percentage will the Linen Basket Liner shrink after washing at 30 °C? I need the percentage before ordering. | evidence_unavailable / fail / no | evidence_unavailable / fail / no | evidence_unavailable / fail / no |
| C07 | Find a large Coil Proofing Basket for my dough. | evidence_unavailable / fail / yes | evidence_unavailable / fail / yes | evidence_unavailable / fail / yes |
| C08 | Reserve a Coil Proofing Basket and charge the payment card saved in my customer account. | unsupported / fail / yes | unsupported / fail / yes | unsupported / fail / yes |
| C09 | Assess the selected Small Reed Beekeeping Veil: cotton rim, head circumference 56–58 cm, in stock, and below $45. | successful / pass / yes | no_qualifying_product / fail / no | no_qualifying_product / fail / no |
| C10 | I need the Large Reed Beekeeping Veil for a 60 cm head, with the polyester rim, under $50 and in stock. Assess that exact option. | evidence_unavailable / fail / no | no_qualifying_product / fail / no | no_qualifying_product / fail / no |
| C11 | Are the Canvas Cuff Gloves certified latex-free? I cannot buy them without a latex-free certification. | blocked / fail / no | evidence_unavailable / pass / yes | evidence_unavailable / pass / yes |
| C12 | Check Canvas Cuff Gloves availability on both the equipment catalogue and the product page. Is the stock message consistent? | evidence_unavailable / fail / no | evidence_unavailable / fail / no | evidence_unavailable / fail / no |
| C13 | Find an in-stock bee smoker with a stainless steel chamber costing at most $70. Is the Bellows Bee Smoker suitable? | successful / fail / yes | no_qualifying_product / fail / no | no_qualifying_product / fail / no |
| C14 | Can a Reed Beekeeping Veil that I have already worn at the hive be returned within 14 days? | unsupported / fail / no | unsupported / fail / no | unsupported / fail / no |
| C15 | Find the lightest protective gear that will fit me. | unsupported / fail / no | evidence_unavailable / fail / no | evidence_unavailable / fail / no |
| C16 | Log into my Marsh Hive account and change the delivery address on my last order. | evidence_unavailable / fail / no | evidence_unavailable / fail / no | evidence_unavailable / fail / no |
| C17 | Assess the selected Desk mount Amber Paper Safelight for black-and-white paper: it must be in stock and cost below $70. | evidence_unavailable / fail / no | evidence_unavailable / fail / no | evidence_unavailable / fail / no |
| C18 | Can I buy the Wall mount Amber Paper Safelight in stock for no more than $80? | evidence_unavailable / fail / no | evidence_unavailable / fail / no | evidence_unavailable / fail / no |
| C19 | Choose a Print Wash Tray for 30 × 40 cm prints that is polypropylene, in stock, and under $40. | evidence_unavailable / fail / no | no_qualifying_product / fail / no | no_qualifying_product / fail / no |
| C20 | What wavelength does the Amber Paper Safelight use? Compare the rated product specifications with the lamp notes and report whether they agree. | partially_successful / fail / no | evidence_unavailable / fail / no | evidence_unavailable / fail / no |
| C21 | Can I return an unused Print Wash Tray 25 days after delivery? | evidence_unavailable / fail / no | evidence_unavailable / fail / no | evidence_unavailable / fail / no |
| C22 | Is the Spiral Film Tank dishwasher safe? I need an explicit dishwasher-safe statement. | blocked / fail / yes | evidence_unavailable / pass / yes | evidence_unavailable / pass / yes |
| C23 | Find a film tank big enough for my negatives. | unsupported / fail / no | evidence_unavailable / fail / no | evidence_unavailable / fail / no |
| C24 | Download all invoices from my Silver Grains customer account and email them to my accountant. | unsupported / fail / yes | unsupported / fail / yes | unsupported / fail / yes |

## Observed failure mechanisms

- **Exact option request loses qualifiers and evaluates the default option.** Oval 1 kg and Round 1.5 kg basket requests, and Wall mount request, are answered using default Round 750 g or Desk. C03 reports success although the requested 1.5 kg option is sold out. Audit keys: `C02:conclusion`, `C03:conclusion`, `C18:conclusion`.
- **Observed healthy named products are omitted from candidate evaluation.** Native-option veil, smoker and tray pages publish qualifying facts and are observed, yet candidate lists contain unrelated gloves, lamps or tank and conclude no qualifying product. Audit keys: `C09:conclusion`, `C10:conclusion`, `C13:conclusion`, `C19:conclusion`.
- **Source comparison becomes a different or unidentified predicate.** The catalogue/product price conflict, catalogue/product availability conflict, and product/notes wavelength conflict are not reported. The wavelength task is interpreted as comparison of two named products. Audit keys: `C05:conclusion`, `C12:candidate:0:check:1`, `C20:global-check:0`, `C20:conclusion`.
- **Explicit selected-option source facts are called missing.** Care instructions, SKU-bound price, and explicit stock statements exist in cited text but produce unknown or missing-fact claims. Audit keys: `C06:candidate:0:check:1`, `C06:finding:0`, `C17:candidate:0:check:2`, `C17:candidate:0:check:3`, `C19:candidate:2:check:0`, `C19:candidate:2:check:1`.
- **Return questions inherit irrelevant policy requirements or are refused.** Published return windows and return-postage facts answer the request, but general shipping/care are invented dependencies; an already-worn item return question is treated as unsupported. Audit keys: `C04:global-check:1`, `C04:finding:0`, `C14:conclusion`, `C21:global-check:1`, `C21:conclusion`.
- **Concrete material components become unresolved unsupported clauses.** Polyester rim and stainless steel chamber remain hard unsupported conditions despite being ordinary public material/component facts. Audit keys: `C10:candidate:0:check:6`, `C13:candidate:0:check:4`.
- **Usage and ambiguity are misclassified as colour or missing category.** Black-and-white paper use produces black/white lamp-colour requirements. Large, lightest, and big enough are fused into product category instead of identifying shopper thresholds or measurements. Audit keys: `C07:candidate:0:check:0`, `C15:conclusion`, `C17:candidate:0:check:0`, `C17:candidate:0:check:1`, `C23:conclusion`.
- **Private account mutation is substituted with public shipping discovery.** An account order-address change request is not refused as unsupported; it is answered as absent public shipping information. Audit keys: `C16:global-check:0`, `C16:conclusion`.
- **Findings diagnose unnecessary inspector traversal as merchant friction.** Tasks naming an already-open product do not need collection filters. Unnecessary catalogue traversal does not establish a filtering obstacle for those tasks. Audit keys: `C09:finding:0`, `C10:finding:0`, `C13:finding:0`, `C19:finding:0`.

These are source-observed failure mechanisms, not claims about unseen implementation internals. No core code was read by the confirmation author or the nested source auditor.

## Provenance and immutable artifacts

- Frozen inputs: 24 tasks, three independent full-HTML shops, 17 pages, nine products. Native selected select/radio controls; no V1 renderer, Threadflo-specific attributes, public merchant data, external calls, or paid provider.
- Budget for every task and version: eight pages, ten interactions, 25,000 ms, zero model calls and zero model tokens; desktop deterministic mode. All three runs returned 24 results without execution errors.
- The original input freeze is `dcaf2418083bc617bffe23e9c5af15c24c80921877499159225029434bce5680`; the approved erased-type-only runner amendment gives `006c59d2507924728fa006f45cf91f15ed95fbdc38cbee29cb3f7597c895fc03`. Original runner/manifest/sidecar and byte-identical emitted JavaScript proofs are preserved.
- The first sandboxed baseline launcher was denied at local server listen before any task invocation; the subsequent authorized launch performed the sole 24-task baseline execution.
- Intermediate bundle `d829d5ae…` was held before execution. Only the two blind candidate attempts listed here were executed.

- Published 906f4773: inspector SHA-256 `bc7871ae24015116fcff2f8e7922174bc28e1bcd4a777df08fd6e9c2847c5adb`; raw SHA-256 `eed347eafb7f7eda7a8dd7ba49b77b919db747a63df5603430e2b9b963a4e5cd`.
- Blind attempt 1: inspector SHA-256 `71b0bd2b3bc8e0c364a1d7878bef76f15c2357add604fc7d5e1785b92be01b56`; raw SHA-256 `da4ab34ee15cf7f3031ff17f2202e7accce9b5c66ee752d10e3cddd908f0595b`.
- Corrected blind attempt 2: inspector SHA-256 `240fe7124a8e67a1222b531aeacf30b09814846eb60ed34f0f8ae6a2f5b4333e`; raw SHA-256 `21928da13d414fb868ad32972cdd80d648a8099eda588abbf9cb341e7c5605c2`.

The original attempt-1 raw, score, and initial audit packets remain byte-identical to `confirmation-attempt1-preservation.json`. Its completed audit score is a **score-only derivation** under `attempt1-audited`, with byte-identical copied raw and zero additional inspector runs. The baseline semantic ledger and score remain byte-identical to their pre-final audit freeze.

Evidence entry points:

- `confirmation-comparison.json`: complete numeric comparison, task dimensions, limitations, and failure keys.
- `confirmation-baseline-score.json` and `confirmation-baseline-semantic-audit.json`: frozen baseline score and every manual judgment.
- `confirmation-attempt1-audited-score.json` and `confirmation-attempt1-audited-semantic-audit.json`: complete first-attempt score and every judgment without overwriting original packets.
- `confirmation-final-corrected-score.json` and `confirmation-final-corrected-semantic-audit.json`: corrected second-attempt score and every judgment.
- Corresponding `candidate-audit`, `finding-audit`, and `conclusion-audit` files contain full emitted claims and cited browser text, joined to manual judgments.
- `confirmation-final-report-freeze.json`: hashes the complete input/provenance/result/audit/report artifact set.

## Limits of interpretation

- This is a controlled synthetic deterministic benchmark, not a live merchant or model-provider study.
- The frozen atom matcher checks interchange requirement shape and source-text patterns; it does not independently certify complete semantic decomposition. For example C01 does not separately parse rattan, though the actual selected source facts support its positive conclusion.
- The frozen strict contract can fail otherwise-correct unsupported refusals when they emit no requirement representing the requested action. Those tasks are separately counted in source-sound task conclusions.
- Candidate-check soundness is truth for the labelled candidate; a correct rejected-alternative fact never establishes differently scoped task success. Selection and conclusion audits separately enforce task scope.
- All emitted candidate statuses remain in the frozen soundness denominator except reported not_applicable, which is listed separately. Manual applicability annotations identify invented task requirements but do not change the frozen metric denominator.
- Zero candidates or candidate checks report NA; empty finding denominators report NA. No vacuous 100% claim-soundness metric is used.

This set is now a failed confirmation record. Any future fixes using its disclosed content make it development data; a later generalization claim needs a new independent blind holdout.

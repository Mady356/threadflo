# Fourth-corpus development followup

**DEVELOPMENT ONLY: 21/24 complete tasks.** This reuses the now-promoted fourth corpus after its content and failures were available to engineering. It is not another independent test. The original blind study remains unchanged at 0/24 baseline and 1/24 original candidate. No sealed final-holdout namespace was read.

One new immutable module was captured once and then fully audited against the same unchanged oracle and policy. All 24 returns were persisted and fsynced before audit; all 359 audit rows are adjudicated. Chrome was released immediately after capture. No original frozen input, oracle, scorer, raw, audit, report, or manifest was modified.

| Metric | Development result |
|---|---:|
| Complete tasks | 21/24 |
| Honest partial but failing tasks | 2/24 |
| Check statuses/reasons/applicability/binding | 219/227 |
| Exact candidate identities | 57/57 |
| Candidate qualifications | 57/57 |
| Findings | 5/6 |
| Conclusions | 21/24 |
| Frozen hard-condition groups answered | 41/45 |
| Shopper interpretation coverage | 23/24 |
| Emitted-row source/reason soundness | 298/314 |

Compared with the original fourth-study candidate on this reused corpus: 20 fail→pass, one pass→pass, three fail→fail, zero pass→fail. This development change is not evidence of blind generalization.

| Returned status | Top-level | Candidate rows | Combined |
|---|---:|---:|---:|
| satisfied | 5/5 | 164/164 | 169/169 |
| failed | NA (0) | 27/27 | 27/27 |
| unknown | 1/1 | 14/18 | 15/19 |
| conflict | NA (0) | 8/12 | 8/12 |
| unsupported | NA (0) | NA (0) | NA (0) |
| not_applicable | NA (0) | NA (0) | NA (0) |

The three residual complete-task failures are:

1. **NH-07 — omitted requested cross-source verification.** The explicit no-return policy answer is correct, but the shopper asked to check both the product page and returns policy. Only the home and policy pages were visited. The product-page agreement was not verified, so this is a partial answer.
2. **NH-09 — incorrect determinate-no outcome.** All Alder bowl options correctly fail oven-safe and have accurate stock/price checks. However, four visibly named lunchbox entities are marked unknown category, preventing the correct no-qualifying-bowl conclusion. The result says evidence unavailable instead of the determinate no-match answer. Four unknown check rows are wrong.
3. **NH-21 — wrong property binding inside a conflict.** The output compares technical cold retention 12 hours against hot retention 6 hours, treating the hot value as cold. The actual contradiction is description cold 24 hours versus technical cold 12 hours. It omits 24 hours and repeats the hot/cold mistake in a merchant finding. A conflict enum alone is insufficient; four conflict rows, the finding, and the conclusion are unsound.

All other tasks pass: NH-01, NH-02, NH-03, NH-04, NH-05, NH-06, NH-08, NH-10, NH-11, NH-12, NH-13, NH-14, NH-15, NH-16, NH-17, NH-18, NH-19, NH-20, NH-22, NH-23, NH-24. Correct negative information, genuine missing-fact uncertainty, exact option facts, all-options comparisons, reliable care/leakproof contradiction answers, and necessary native option clarification are credited under the original scoring policy. Contextual oracle facts that were not requested by the shopper are not invented as extra required answer fields.

Every check, candidate identity/qualification, finding, conclusion, and frozen hard-condition group has a manual audit row. Status counts above include every returned row, with empty denominators NA. All cited evidence IDs resolve and every returned candidate ID belongs to its recorded product, but semantic binding is independently scored. The 45 frozen hard-condition groups include compound assertions and were not amended.

Capture provenance:

- Module SHA-256: `c40056e51eca3062ee872ab6dc01127b79de8928357d90eaf2cf11eea3263365`.
- Corpus SHA-256: `7ea2fc019b0b4c4c35a62231519b6e5fecf301a88f3e3dd03bcedb83658fd8c3`.
- Raw SHA-256: `4acc1f44275aabe25d0fab4e1a70cec3627a0e1bb8a5efa088cc533038df5423`.
- Captured at `2026-12-12T19:27:00.689Z`.
- Same frozen budgets: eight pages, 40 interactions, 45 seconds, zero model calls/tokens, desktop/directed/deterministic, loopback controlled targets. All 24 returned completed; observed model calls zero.
- All 23 original authoring hashes and all 18 artifacts in the original audit manifest were reverified unchanged.

Artifacts use the new prefix `next-holdout-development-followup-c40056e5`: raw NDJSON, receipt, completed audit, summary, three auditor subsets, this report plus JSON, and a new development-only manifest. The original fourth-study report and manifest remain intact. This result describes reused development behavior only; a separate independently frozen study is required for generalization evidence.

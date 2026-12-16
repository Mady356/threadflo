# Independent next holdout: final paired audit

The frozen candidate completed **1/24 tasks (4.2%)**, compared with **0/24** for published baseline `35861f49`. The one full improvement is NH-13: the candidate correctly reports that a warranty period was not established. The other **23 tasks still fail**. This is a small synthetic study and provides no general release-readiness claim.

Both complete captures were persisted, fsynced, and hashed before the expected oracle was loaded. The engine and frozen authoring inputs were not changed or rerun after either capture. All failed results remain in the raw files. Three auditors manually adjudicated 887 rows: 445 baseline and 442 candidate. Each store auditor paired the same eight tasks across versions.

## Frozen provenance

- Corpus: 24 natural shopper tasks, three independently chosen fictional stores, nine products, 36 exact option identities, and conventional editorial, catalogue-table, and compact visible HTML layouts. Each store has eight tasks.
- Corpus SHA-256: `7ea2fc019b0b4c4c35a62231519b6e5fecf301a88f3e3dd03bcedb83658fd8c3`.
- Baseline module SHA-256: `0a991977cca99c8e8829a5e41ca2c546747c6ed563e53effe016028015cb7378`.
- Candidate module SHA-256: `3721d4c4d15d5141151ddaa3694258b350896e52163b4def2622e36dd377a57f`.
- Baseline raw SHA-256: `ff98249cef20ca025db059b6817a7645dadf76ee3b5c0dfe3e3b2e76c883732a`.
- Candidate raw SHA-256: `eaf489e71518456f2324675d75b2a8d95a3d549ffb4d2400befa9f3bba8057df`.
- Capture timestamps: baseline `2026-12-12T09:45:31.865Z`; candidate `2026-12-12T18:56:51.359Z`.
- Authoring freeze: `next-holdout-freeze.json`, created `2026-12-12T09:03:33.728Z`, hashes all 23 authoring files. Scoped TypeScript, ESLint, and static route/HTML/cardinality checks passed before execution.
- Budgets were identical: eight pages, 40 interactions, 45 seconds per task, zero model calls/tokens, desktop, directed, deterministic, controlled loopback targets. Both sets contain 24 completed returns, no thrown task errors, and observed model usage zero.

## Metrics and denominators

A complete-task pass requires every frozen requested condition, correct exact identity, a correct semantic answer/outcome, and source-sound output. Knowledge text that merely contains an answer is not itself an emitted answer. Correct negative information answers and honest evidence-based answers to genuinely missing facts can pass. Partial answers remain task failures. The status metrics below audit the returned status together with its reason, applicability, and source/identity binding. Their denominators are all emitted rows of that status; they are not the fixed task denominator.

| Metric | Baseline | Candidate |
|---|---:|---:|
| Complete tasks | 0/24 | 1/24 |
| Partial but failing tasks | 13/24 | 14/24 |
| All check statuses/reasons | 155/279 | 164/283 |
| Candidate exact identities | 76/81 | 76/76 |
| Candidate qualification decisions | 56/81 | 60/76 |
| Findings | 1/16 | 1/14 |
| Conclusions | 2/24 | 2/24 |
| Frozen hard-condition groups answered | 4/45 | 7/45 |
| Full shopper interpretation coverage | 3/24 | 5/24 |
| Emitted-row source/reason soundness | 185/400 | 206/397 |

The 45 frozen hard-condition groups include some compound assertions. They were authored before execution and were not split or relaxed to match either engine. Candidate qualification is evaluated for the actual option and applicable shopper predicates; a real relevant comparison identity may qualify while its emitted answer remains incomplete. An unknown or conflicting required fact does not establish qualification. Literal evidence-ID resolution passed for every cited row and all candidate IDs resolve internally, but citations and IDs alone do not make their assertions or exact option identities correct.

| Returned status | Baseline top-level | Candidate top-level | Baseline candidate rows | Candidate candidate rows | Baseline combined | Candidate combined |
|---|---:|---:|---:|---:|---:|---:|
| satisfied | 0/1 | 1/2 | 120/128 | 119/129 | 120/129 | 120/131 |
| failed | NA (0) | NA (0) | 25/31 | 26/28 | 25/31 | 26/28 |
| unknown | 1/4 | 1/5 | 8/84 | 16/114 | 9/88 | 17/119 |
| conflict | NA (0) | NA (0) | 0/10 | NA (0) | 0/10 | NA (0) |
| unsupported | NA (0) | NA (0) | 0/16 | NA (0) | 0/16 | NA (0) |
| not_applicable | NA (0) | NA (0) | 1/5 | 1/5 | 1/5 | 1/5 |

Paired transitions: **1 fail → pass, 0 pass → fail, 23 fail → fail, 0 pass → pass**. The candidate emitted no conflict or unsupported check statuses; these empty denominators are NA, not 100%. In particular, absence of conflict rows is not successful contradiction detection: all three genuine contradiction tasks remain failures.

## Task-by-task result

Every baseline task fails. Candidate NH-13 passes; every other candidate task fails. The observations below preserve the concrete failure for each task.

| Task | Baseline → candidate | Visible-fact adjudication |
|---|---|---|
| NH-01 | Fail → Fail | Four Cedar options visibly satisfy stock and USD 65 ceiling; both call stock unknown. Long sleeve and exact 100% material coverage are incomplete. False merchant missing-stock finding. |
| NH-02 | Fail → Fail | Moss / M is sold out at USD 58. Both miss the determinate unavailable answer and claim missing stock. |
| NH-03 | Fail → Fail | Chalk / M is USD 62, in stock, 100% linen. Price/material are partial facts; stock is unknown and an invented intended-use clause yields a false finding. |
| NH-04 | Fail → Fail | Waterproof No and not waterproof agree. Candidate fixes the false conflict and answers waterproof no, but omits the separately requested not-lined answer. |
| NH-05 | Fail → Fail | Machine washable genuinely conflicts with Dry clean only / Do not machine wash. Both assert yes without the contradiction. |
| NH-06 | Fail → Fail | Scarf gram weight is genuinely unstated. Baseline calls the ordinary request unsupported; candidate reports interpreter inability without the source-based missing-weight answer. |
| NH-07 | Fail → Fail | Both scarf colors are explicitly final sale and not returnable. Baseline merely locates policy; candidate demands item condition despite the universal exclusion. |
| NH-08 | Fail → Fail | Moss / L USD 58 is in stock; Chalk / L USD 62 is sold out. Stock answers are omitted; extra Moss / S is selected and comparison scope is misparsed. |
| NH-09 | Fail → Fail | Only serving bowl explicitly says oven safe No. Oven-safe constraint is dropped and both fail the determinate no-match answer. |
| NH-10 | Fail → Fail | Mist / 2.0 L is USD 32, in stock, dishwasher safe. Both miss stock and include 1.2 L; candidate also leaves explicit capacity as interpreter limitation. |
| NH-11 | Fail → Fail | Mist 1.2 L USD 24 and 2.0 L USD 32 are in stock. Both reverse the Rust exclusion, omit complete stock answers, and falsely claim missing availability. |
| NH-12 | Fail → Fail | Lunchbox leakproof Yes genuinely conflicts with not leakproof / do not pack soup. Baseline calls it unsupported; candidate answers unqualified yes. |
| NH-13 | Fail → Pass | Warranty duration is genuinely unstated. Baseline has useful uncertainty but falsely rejects real Flint identities due possessive wording. Candidate gives correct bounded warranty uncertainty; its separate 30-day return fact is factual, unasked, and is not presented as warranty. |
| NH-14 | Fail → Fail | Mug is not microwave safe and includes no lid. Candidate fixes false microwave conflict and answers no, but drops lid and still claims the compound question answered. |
| NH-15 | Fail → Fail | Both exact 350 ml mugs have correct price/dishwasher facts, but stock is omitted. False comparison-identity uncertainty remains despite both entities being observed. |
| NH-16 | Fail → Fail | No color/capacity was chosen and prices vary USD 24/32/34. Both assume default USD 24 and claim success instead of requesting necessary clarification. |
| NH-17 | Fail → Fail | Only Amber / 1800 mAh qualifies at USD 39, in stock, rechargeable, cable included, no charger. Both fail these combined facts. |
| NH-18 | Fail → Fail | Slate / 3600 mAh is USD 55 and in stock. Candidate reaches exact identity/price unlike baseline; stock still called unknown. |
| NH-19 | Fail → Fail | Slate / 28 L USD 84, in stock, fitting 15-inch laptop is the witness. Both omit it and inspect 20 L plus excluded/sold-out Ochre / 28 L instead. |
| NH-20 | Fail → Fail | Ochre / 20 L fits only up to 13 inches. Candidate avoids baseline false success for a 15-inch laptop but does not give the visible determinate fit rejection. |
| NH-21 | Fail → Fail | Bottle cold retention says 24 hours in description and 12 hours in specifications. Neither states both or the genuine contradiction. |
| NH-22 | Fail → Fail | Battery replaceability is genuinely unstated; rechargeability cannot establish it. Both report interpreter limitation rather than this evidence-based unknown. |
| NH-23 | Fail → Fail | Visited delivery policy explicitly excludes Saturday, including express. Both call shipping unestablished; candidate adds a truthful unasked returns check. |
| NH-24 | Fail → Fail | Ocean 500 ml USD 26 and 750 ml USD 32 are both in stock; Clay excluded. Both miss the complete set/stock answer and emit false merchant-information findings. |

## Interpretation and limits

There are meaningful partial gains: exact battery option identities are restored; false conflicts from agreeing negative waterproof and microwave statements are removed; unsupported ordinary-clause labels disappear; and a false laptop-fit success becomes unresolved rather than a recommendation. These improvements do not establish full success for those tasks. Genuine contradictions in care, leakproofness, and numeric retention are still missed, including unqualified affirmative care and leakproof answers. Explicit stock text already exists in the cited browser displays; this is an extraction/reasoning failure, not evidence that the merchant omitted stock.

NH-13 is deliberately credited as a complete answer to a genuinely missing fact. Its extra return-window check is scored inapplicable, but the factual 30-day return statement does not falsely claim a warranty duration. In contrast, interpreter inability by itself does not establish a missing merchant fact (NH-06/NH-22), and a true answer to only one clause does not finish a compound task (NH-04/NH-14).

Every finding and conclusion has a separate audit row. One bounded missing-warranty finding is sound in each version; the other emitted findings are unsupported by the visible facts or the actual shopper scope. Two conclusions are sound in each version: the bounded warranty-unknown result and the honest partial-comparison outcome for NH-15. This does not rescue the baseline warranty task, whose other emitted identity claims are false, or finish the comparison task.

This synthetic corpus does not estimate live merchant reliability, customer frequency, conversion, revenue, or causal impact. The same set is now unsealed and must not be reused as a new blind confirmation set for future remediation. Preserve it as the failed study. Future work needs a separately frozen independent holdout after any implementation change.

## Reproduction and retained artifacts

Run command (the existing labels refuse overwrite):

```sh
node --import tsx scripts/storefront-v2-next-holdout-benchmark.ts run ABSOLUTE_CJS EXACT_SHA256 UNIQUE_LABEL
```

The runner serves only the frozen loopback routes, verifies the corpus/module hash, captures the unchanged returned objects, and does not load the expected oracle. Audit-template creation is a separate phase after raw receipt verification; completed manual audits are summarized without rerunning the engine.

- `next-holdout-freeze.json`: immutable authoring manifest.
- `next-holdout-policy.md`: frozen scoring and isolation policy.
- `next-holdout-{baseline-35861f49-sealed,finalcandidate-3721d4c4-sealed}-raw.ndjson`: all original results.
- Corresponding `-receipt.json`, `-audit.json`, and `-summary.json`: raw provenance, every manual row, and metrics.
- `next-holdout-auditor-{juniper,sprig,waypoint}-{baseline,candidate}.json`: independent paired audit portions.
- `next-holdout-paired-report.json`: machine-readable paired metrics and all task reasons.
- `next-holdout-audit-manifest.json`: final retained-artifact hashes.

# Independent verification failed

The new, frozen 24-task study produced **0/24 complete task passes for the published baseline and 1/24 for the final reviewed candidate**. The only complete final pass was K08: every Juniper Bottle colour was available, with Blue at USD24 and Coral at USD26, separately identified and checked. The release criterion of 24/24 complete tasks and no unsound checks, bindings, findings or conclusions was not met. PR108 must remain draft, unmerged and undeployed.

Returned-output source quality declined on this matched study despite the single new complete pass: all-dimensional check soundness fell from 52/64 (81.3%) to 53/82 (64.6%), and conclusion soundness fell from 9/24 (37.5%) to 2/24 (8.3%). The failure mix changed, so these denominators are shown explicitly; the result supports no general quality or release claim. Pure status correctness is 55/82 in the final run; 53/82 is the stricter conjunction of status, reason, applicability and binding. Reason soundness is separately 70/82.

This report compares only the matched new baseline and final candidate. It does not pool earlier development studies. The two runs use the same predeclared default budget: 8 pages, 40 interactions, 45 seconds, zero model calls/tokens. Earlier studies used a different interaction budget and cannot form this matched comparison.

## Complete outcome and soundness results

| Metric | Published baseline | Final reviewed candidate |
| --- | ---: | ---: |
| Primary complete task pass | 0/24 | 1/24 |
| Complete constraint coverage | 0/24 | 1/24 |
| Correct task outcome | 10/24 | 2/24 |
| Correct selected/assessed identity scope | 12/24 | 12/24 |
| Complete requested answer | 0/24 | 1/24 |
| All-dimensional returned check soundness | 52/64 | 53/82 |
| Status semantics sound | 54/64 | 55/82 |
| Check reasons sound | 53/64 | 70/82 |
| Check applicability sound | 57/64 | 73/82 |
| Check evidence/option binding sound | 59/64 | 76/82 |
| Candidate binding/qualification sound | 18/28 | 20/30 |
| Findings sound | 0/1 | 1/3 |
| Conclusions sound | 9/24 | 2/24 |
| Completed-run execution errors | 0 | 0 |
| Budget-exhausted tasks | 0 | 0 |
| Model/replay calls | 0/0 | 0/0 |

A primary pass requires the full original task, every hard requirement, correct outcome and identities, complete answer, and sound returned checks, candidate bindings, findings and conclusion. Honest disclosure of an interpreter limitation can be a true reason while the unsupported status and task outcome remain wrong for the frozen ordinary read-only scope. True partial facts are not automatically false: final P03 correctly identifies the available USD32 Slate watering can, but omits required 1 L capacity and detachable-spout checks, so its conclusion is sound and its task fails coverage/completeness.

Check counts differ because the final interpreter emits additional unresolved clauses and checks. Rates describe the returned objects and are not a causal estimate. Omitted hard requirements fail task coverage rather than silently disappearing from the denominator.

| Returned status: checks sound across status, reason, applicability and binding | Baseline | Final |
| --- | ---: | ---: |
| satisfied | 47/53 | 49/52 |
| failed | 5/5 | 3/13 |
| unknown | 0/3 | 1/4 |
| conflict | NA (0) | 0/2 |
| unsupported | 0/3 | 0/11 |
| not_applicable | NA (0) | NA (0) |

The JSON summaries also separate objective checks from candidate checks, record all semantic dimensions, and enumerate finding categories with NA for empty denominators. No zero denominator is reported as a perfect score.

## Source-grounded failures and valid negatives

* K01 and C01 have ordinary visible compound facts, including 750 ml/leakproof and 2 L/water resistance. The final interpreter retains them as unsupported clauses and withholds source-supported positive answers. The limitation wording is candid; it does not complete those tasks.
* K03 calls `Microwave safe No` and `Not microwave safe` a conflict. Both are agreeing negatives and satisfy the requested exclusion. Its Moss option is incorrectly rejected.
* C02 calls `Waterproof No` and `the bag is not waterproof` conflicting information. They agree. The correct outcome is a determinate no-qualifying-product answer. The resulting high-confidence merchant-conflict finding and recommendation have a false premise.
* C04 correctly binds Large Black socks to USD20, sold out, and EU44–47 in the final observation. Its failed in-stock check is sound and is credited. The task still fails because the size goal becomes `s`, the product name incorrectly fails a category check, and the answer is blocked instead of the requested precise rejection.
* C07 labels a record Rear while assigning Front position, USD29, 400 lumens, USB-C and 4-hour runtime. The actual Rear option is USD19, 80 lumens, Micro-USB and 8 hours. Both options were observed, so its missing-comparison-subject explanation is also false.
* P04 invents a hard literal `a home` intended-use condition despite the visible Indoor plant category, Pet safe Yes and Bright indirect light. Its missing-information finding and blocking recommendation are inapplicable to the shopper's actual constraints.
* P05 qualifies Small/14 cm instead of the requested sold-out Medium/18 cm fern. True stock and price for Small cannot establish Medium purchase readiness.
* K04, C05 and P07 omit the actual requested quantities and fail to explain genuine visible 12/8-hour, 6/4-hour and 1.5/1.2-litre contradictions. K05, C06 and P06 do not identify the precise genuinely missing manufacture-country, charging-time or mature-height facts.
* C08 reaches the returns policy but converts a negative policy answer into a product-qualification task. `Worn socks cannot be returned` should be a successful information answer.

Every final finding was reviewed, including factual observations, identity/evidence attachment, causal certainty, impact claims and recommendation. K07's finding is the sole sound one: only the homepage was visited, so the visible policy link remains unverified in that bounded journey. Its inconclusive framing and recommendation to inspect that existing destination do not falsely claim a merchant policy is absent. The task still fails because it never reaches the destination or answers the 30-day/customer-postage questions.

## Freeze, independence and reproducibility

The holdout has three newly authored ordinary stores, nine products, nineteen option identities, fifteen HTML routes and twenty-four natural tasks. Categories, layouts, shopper wording, complete source facts, expected semantic identities/outcomes and scoring rules were authored before any inspector execution or output inspection. Native selects/radios, option tables, product facts and policy links are conventional visible controls; no engine-specific hooks or selector metadata were added.

The author read repository AGENTS, the permitted interface types and package configuration, and authored only the new verification namespaces. No engine implementation, prior fixture datasets or prior reports/metrics were consulted before authoring, freezing or either execution. After both raw captures, the coordinator sent aggregate DEVELOPMENT-study counts. That disclosure contained no prior inputs, expectations or implementation and was not used in adjudication. The audit continued solely against this study's frozen oracle and source facts.

* Input/runner freeze manifest SHA256: `900f8f4213acf8b615e606462f78ca11846c07695e4a6f2f078915ca6712a663` (22 files).
* Published baseline module SHA256: `bc7871ae24015116fcff2f8e7922174bc28e1bcd4a777df08fd6e9c2847c5adb`.
* Final reviewed immutable module SHA256: `0a991977cca99c8e8829a5e41ca2c546747c6ed563e53effe016028015cb7378`.
* Baseline raw aggregate SHA256: `99578e1cf59e78bfab53b2c3222de717e84bea60c0c9a754ca38262385ca75f8`.
* Final raw aggregate SHA256: `03ccf4d87845d8a43cfeb0eb8766e1a555b66ded26905ed14a29f0b188134402`.

The RUN phase verified immutable bundle/input hashes, saved untouched raw JSON and its SHA before expected-answer parsing, then exited. A separate AUDIT phase verified those raw bytes before loading the oracle. The author audited all 141 baseline items and all 112 final checks/bindings; an isolated independent Codex helper audited all 24 final tasks, 24 conclusions and three findings. All 163 final items have explicit judgments and reasons. Semantic review is by Codex agents, with no external model-judge API or inspector model/replay calls; it is not a human-shopper study. The scoring rules, tasks, facts, HTML and runner did not change after freeze. Scoped TypeScript validation passed before either run.

The first baseline startup could not bind loopback because of sandbox EPERM. It failed before requiring or invoking the inspector. That partial startup directory is preserved; the distinct loopback-authorized label is the sole completed baseline execution. The final immutable candidate was executed once after the coordinator confirmed its source freeze. Each completed run has 24 raw records; no bad results were discarded or rerun.

See `verification-holdout-summary.json` for the matched machine-readable report, `verification-holdout-identity-bindings.json` for every semantic product/option mapping, each run's `raw-freeze.json`/`raw-results.json`, and each run's `semantic-audit.json`/`summary.json` for the complete returned-item review and all denominators. The runner rejects reused labels and missing, duplicate or incomplete reviews.

The evidence is synthetic browser display only. It proves neither real inventory correctness nor physical claims, shopper frequency or conversion impact. The study is now unsealed; a later revision may use it as development/regression evidence, but cannot claim a fresh independent verification from reusing the same tasks.

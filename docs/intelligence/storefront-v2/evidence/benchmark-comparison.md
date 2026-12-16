# Independent synthetic storefront benchmark

The benchmark contains 48 shopping tasks across three independently authored shops: 39 development tasks and 9 held-out tasks. Fixtures, tasks and expected answers were frozen before the first investigation. The investigator receives the objective, starting URL, viewport and separately authorized synthetic merchant records; it does not receive expected outcomes or task classifications.

Frozen benchmark SHA256: `c45fd0610a990f62a7a73c59e6cc04a2ba4aa799b38fcd12598dbdf3d74d9fe3`.

The final candidate accepted 18/48 tasks (37.5%) under the bounded rubric. It improves browser reliability and structured identity capture, but these results do not establish broad general shopping-investigation acceptance.

| Measure | First baseline | Candidate 1 | Candidate 2 | Candidate 3 | Final candidate 4 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Bounded task acceptance | 5/48 | 9/48 | 10/48 | 14/48 | 18/48 |
| Exact outcome classification | 12/48 | 9/48 | 14/48 | 14/48 | 19/48 |
| Relevant product and variant observed | 10/28 | 24/28 | 8/28 | 25/28 | 24/28 |
| Explicit selection satisfies frozen constraints | 1/11 | 0/11 | 3/11 | 3/11 | 6/11 |
| Expected problems detected | 2/14 | 8/14 | 4/14 | 6/14 | 6/14 |
| Expected problems missed | 12/14 | 6/14 | 10/14 | 8/14 | 8/14 |
| Automated confirmed false-positive findings (limited rubric) | 16 | 3 | 0 | 2 | 0 |
| Other findings sent for semantic review | 3 | 31 | 27 | 24 | 20 |
| Correct abstentions under the stated rubric | 2/18 | 4/18 | 7/18 | 5/18 | 3/18 |
| Browser execution failures | 11/48 | 0/48 | 0/48 | 0/48 | 0/48 |
| Budget-exhausted investigations | 30/48 | 36/48 | 29/48 | 15/48 | 10/48 |
| Required evidence snippets reached | 61/85 | 76/85 | 79/85 | 76/85 | 76/85 |
| Interactions, total / mean per task | 663 / 13.81 | 433 / 9.02 | 350 / 7.29 | 257 / 5.35 | 235 / 4.9 |
| Elapsed time, total / mean per task | 46,315 / 965 ms | 95,192 / 1,983 ms | 65,390 / 1,362 ms | 37,258 / 776 ms | 26,315 / 548 ms |

The same 48 merchant-directed tasks, 8-page / 40-interaction / 45-second budgets and revised acceptance criteria apply to all five columns. General-review behavior is covered by separate application/domain checks and is not counted as an additional benchmark success. Every run records source hashes before and after execution; all five report unchanged runtime sources during execution. Raw artifacts are written once and preserved.

| Task group | First baseline | Candidate 1 | Candidate 2 | Candidate 3 | Final candidate 4 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Ridge Cap Workshop | 2/16 | 2/16 | 6/16 | 6/16 | 6/16 |
| Juniper & Loom | 2/16 | 4/16 | 2/16 | 4/16 | 5/16 |
| Stillroom Objects | 1/16 | 3/16 | 2/16 | 4/16 | 7/16 |
| Development partition | 4/39 | 8/39 | 8/39 | 12/39 | 15/39 |
| Held-out partition | 1/9 | 1/9 | 2/9 | 2/9 | 3/9 |

The first scoring pass reported 4/48 acceptance. A generic evaluator correction strips price and stock decorations from native option labels before comparing the exact variant name. This changed baseline acceptance to 5/48 and identity observation from 0/28 to 10/28. The first scoring report, corrected scoring report and original raw bytes are all retained. No expected answers, products, tasks or raw investigations changed.

Development observations explain several failures:

- The first baseline interpreted collection filters as product variants, repeatedly changed selections without submitting the form, and exhausted interactions before reaching product pages.
- Candidate 1 exercised native forms and option buttons and eliminated observed browser failures. It still dropped requirements, treated an 8 cm ease requirement as a monetary bound, and failed to require availability for a question asking whether a sold-out option could be bought.
- Candidate 2 completed some cap tasks sooner. It also misclassified boutique and home product pages as collections when product decision content appeared inside an article alongside navigation. Those shops retained visible evidence but lost structured product identities. This is a runtime regression, not an evaluator label mismatch.
- Candidate 3 restored structured product identities across the three layouts. It still had failures involving packing destinations, light temperature versus product finish, selected size/currency binding and material scoping across comparison partners.
- Candidate 4 resolves several mechanical bindings and completes compound garment and mug tasks. Remaining development issues include omitted care conditions, universal campaign scope, currency resolution from a deep product entry point and incomplete filter/navigation goals. The separate claim audit also records objective-coverage issues that individually correct source claims do not resolve.
- Some failures are strict outcome-taxonomy disagreements: a received HTTP error page can produce the correct unavailable-page finding while the terminal outcome differs from the frozen expected enum. These remain failures under the unchanged exact-outcome rubric and are distinguishable in the raw results.

Final category examples: discovery plus multiple-constraint selection accepted 4/6; missing attributes 2/3; public policies 3/3; product comparison 1/2; campaign consistency 0/2; contradictory information 0/3. Full category denominators and per-task results are in `benchmark-candidate-4-results.json`.

The final independent audit reviewed all 20 unmatched finding records: 10 supported secondary observations, 4 unsupported/false-positive findings and 6 inconclusive findings. The ten supported secondary records repeat one price disagreement, which is also an expected matched problem; they are not ten additional unique problems. All 6 automatically matched finding records were additionally source-checked. The audit therefore confirms 4 unsupported records among 26 total findings, with 6 unresolved records; the automated limited-rubric zero is not a zero-false-positive result. Exact captured quotes and raw source pointers are in `benchmark-candidate-4-semantic-audit.json`. A separate independent audit reviewed all 204 candidate constraint checks: 185 supported, 17 unsupported and 2 inconclusive, plus 13 objective-coverage issues. Those claim and finding denominators overlap and must not be added.

Bounded acceptance requires the exact frozen outcome, relevant observed identity, a qualifying explicit selection where applicable, expected findings, confirmed filter/sort result URLs for control tasks, and no browser execution failure. It does not certify every free-text policy answer, calculation or inference. Semantic assertions and forbidden-claim checks are retained for review in each result. Citation provenance counts demonstrate that cited text appeared on the recorded page or came from a current authorized record; they do not establish full semantic entailment. Unmatched findings are not silently counted as either true or false positives. A zero confirmed false-positive count is therefore not a global zero-false-positive claim.

All measured runs use the deterministic approach. Actual model-assisted and hybrid runs were skipped because no provider credentials and spending approval were available. Synthetic replay tests are separate and do not measure pretrained-model accuracy. Model calls and replay calls in these benchmark runs are zero. Tokens and actual cost are null where unmeasured; browser infrastructure cost was not measured.

| Artifact | SHA256 |
| --- | --- |
| `benchmark-raw.json` | `3332f4ee0f856692d44a6c863bdac0852a3b3b9517c65e64c67672fe319f486f` |
| `benchmark-candidate-1-raw.json` | `e9d81bf646835ebeb4b1d3e37e298fb577ebab537e66a29a2597caa522ee133a` |
| `benchmark-candidate-2-raw.json` | `596635423f3c5f8f99823004286cc1b79171aca26811b68ff9c7157a614c90a8` |
| `benchmark-candidate-3-raw.json` | `0d9cbd219328e2e3580a4cdf07a3ad2b00977837bdafdb87c0e8dc4c285f5d06` |
| `benchmark-candidate-4-raw.json` | `f13fdb9d86e333f0f3afea3e0331902c370ccacdf2dcd287207cc6c9821c2d59` |

Reproduce freeze and scorer checks with `node --import tsx scripts/storefront-v2-benchmark.ts --check` and `--self-test`. Use a new `--run-id` for a separate measurement; existing raw files cannot be overwritten. `--score-only` evaluates an existing raw artifact without opening a browser. The runner requires permission to bind a disposable loopback server and launch isolated Chrome contexts.

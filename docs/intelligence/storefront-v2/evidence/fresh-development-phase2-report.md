# Development phase2 — product recognition verification

Product recognition is restored on **30/30 reused development tasks** across the first three shops: **57 product observations**, all **12 distinct product names**, and all **16 distinct option labels** appeared. Product URLs now classify as product pages. This verifies mechanical recognition on known development data; it does not establish shopper-task correctness or blind generalization.

The original first blind study remains immutable at **2/30 baseline → 3/30 frozen final**, with zero product observations in that frozen final. Its 33-file manifest was rechecked after this run and no file changed. This phase2 dataset had been explicitly promoted to development context; it cannot support a new unseen-holdout claim. No confirmation-set files were read.

| Known development shop | Tasks with products | Product observations | Distinct names | Distinct option labels |
| --- | ---: | ---: | ---: | ---: |
| kiln-kettle | 10/10 | 22 | 4 | 5 |
| mossline | 10/10 | 16 | 4 | 6 |
| switchyard-audio | 10/10 | 19 | 4 | 5 |

Exactly one investigator run used the existing unchanged runner, original 30 tasks/expectations/policy and original budgets. Raw output was written and hashed before expected parsing. The phase2 bundle SHA-256 is `1f9ff70259ab0fbcaa9b5e736b8da16ca648ad84d9c7db429e43f883050cba21` and raw SHA-256 is `293d00a40aab3f7aa032a72f1d871e0383ae9446d29622461794bbdbeeca117e`. All executions completed with no budget exhaustion and zero model calls/internal evidence. Chrome was released immediately after execution.

The unchanged primary machine screen returns **2/30**. This is **provisional and semantically unaudited**, not an audited task-quality score. The run emitted 67 satisfied candidate checks and 12 findings. No claim is made that they are correct; the goal of this additional run was the mechanical recognition boundary.

Source-backed residual observations from the immutable raw result:

- **K02:** Current 2 litre option is correctly captured at GBP 39 and Sold out, and the local stock/price checks fail correctly. An unresolved_product_request is also added, causing unsupported overall despite the observable selected-option facts.
- **M04:** The browser text has `Size: Medium; Palm: 18–20 cm` and `Size: Large; Palm: 21–23 cm`. The extracted selected variant includes size but no palm attribute/measurement. Its objective separately maps requested palm 22 cm to head_circumference. Recognition, compound-cell fact extraction and measurement mapping are separate boundaries.
- **K06:** Both 240 °C and 180 °C oven statements survive in variant attributes. The objective retains only product_query=Cove Casserole, drops 220 °C/the conflict request, and returns successful. Product identity success therefore does not verify the requested safety constraint.
- **S07:** Black Sold out and White Available are captured, but an all-colours task is scoped as catalogue/any and succeeds after White. Correct local option stock observations do not establish the universal conclusion.
- **S01:** Product category Headphones, Connection Wired, White price 79 and stock are available. The objective treats wired headphones as one literal category, which fails against Headphones. The false no-match is downstream of successful fact recognition.

These observations locate residual mechanics without proposing fixture-specific changes or changing any first-study expectations. Full records and source quotes are in `fresh-development-phase2-recognition.json`; raw output, hash and unchanged scorer output retain the same prefix. The original first-study report and metrics were not rewritten.

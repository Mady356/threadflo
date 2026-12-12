# Independent verification holdout

Read scoring-policy.md before using this suite. This namespace is independent of development benchmarks. The author was instructed not to read implementation, earlier fixtures or earlier result reports. Source facts and all expectations were written before executing either immutable inspector.

The fixtures use three ordinary stores with distinct HTML layouts, native visible controls, product facts, option tables, links and policy pages. They have no engine-specific selectors or metadata. This runner serves only exact registered fixture routes from loopback and invokes the inspector directly with a controlled-test target; it creates no merchant, database or deployment state.

First freeze all namespace files plus the runner into `docs/intelligence/storefront-v2/evidence/verification-holdout-freeze.json` with SHA256 per file. That manifest is generated once, before any inspector execution. The runner checks every frozen byte on all phases.

Run using the installed Chrome/Playwright setup only after Chrome is allocated by the coordinator:

```sh
VERIFICATION_INSPECTOR_MODULE=/absolute/immutable-inspector.cjs VERIFICATION_INSPECTOR_SHA256=ACTUAL_SHA256 node --import tsx scripts/storefront-v2-verification-benchmark.ts --phase run --label distinct_label
node --import tsx scripts/storefront-v2-verification-benchmark.ts --phase audit --label distinct_label
node --import tsx scripts/storefront-v2-verification-benchmark.ts --phase score --label distinct_label --reviews /absolute/completed-independent-review.json
```

RUN creates a new label directory exclusively and saves untouched raw JSON before oracle parsing. AUDIT verifies that raw freeze, then creates a worksheet and review template. The evaluator must finish a source-only semantic review of every item and every task dimension; SCORE refuses missing, duplicate or incomplete entries. Every output is retained. Summary rates with no denominator use JSON null and NA, not a fabricated perfect score.

Only the matched new baseline and new candidate may be compared. The budget is 8 pages, 40 interactions and 45 seconds per task, with zero model calls/tokens. Earlier studies used a different interaction budget and are development evidence. A release criterion requires all 24 tasks and every returned check, binding, finding and conclusion to pass. PR 108 stays draft, unmerged and undeployed regardless of benchmark outcome.

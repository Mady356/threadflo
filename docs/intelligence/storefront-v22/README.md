# Storefront V2.2 structured evidence experiment

**Decision.** Keep the local model off the merchant path. Use direct option records for displayed prices and availability. Test the planning step on independently written questions before increasing its authority. This experiment runs offline, uses synthetic shops and produces evidence for a reviewer. It does not change the signed-in app, write inventory, contact Shopify, or publish changes.

## Result

On the 24 reused V2 tasks and six reused V2.1 probes, the same local Qwen2.5 1.5B Instruct Q4_K_M generated 30 parseable plans. It saw only the shopper question. Total usage was 3,919 input and 2,504 output tokens, USD 0 in hosted inference, with unmeasured local compute cost. Median planning time was 5.532 seconds and p95 was 6.521 seconds. This covers a much smaller task than V2.1 answer generation.

The planner suggests which local evidence readers to run. Explicit keyword cues in the question add any readers that the model missed. Product names, exclusions, budget operators and variant selection are checked from the source question and displayed tables. The proposed mode, product and exclusion are diagnostic only. This design limits what a faulty plan can affect.

- Six plans matched the keyword-based field set exactly. Nine omitted at least one detected field and 24 proposed extra fields. These counts overlap. The keyword set is a diagnostic reference with known blind spots, not human ground truth.
- The model added 93 local evidence lookups. With and without those suggestions, all 30 original investigations returned the same review state, reason, cited lines and option records. This is expected given the constrained authority of the planner. The comparison does not test whether another planner can improve semantic understanding.
- The first eight development questions cover 12 displayed options. All 12 matched manually specified option, price and stock expectations. Separate checks covered measurement and accessory facts. There were also 64 generated permutations of one two-option template. These measure extraction on supported USD table layouts. They cannot be compared as an answer score against V2.1's three complete answers out of eight.
- Policy snippets, missing evidence, user clarification and conflicting claims remain separate review outcomes. The verifier reconstructs literal option rows and checks quoted source lines. It does not validate reasoning, conflict detection or policy applicability end to end.

## What changed when we acquired more evidence

The original records stay frozen. A separate Chromium pass rendered exactly five already-linked synthetic fixture pages, with scripts disabled and network requests blocked. It used the recorded store origin and allowed path scope. The follow-up ran from explicit cues alone, with no model choosing destinations.

| Task | Extra page | Review evidence |
| --- | --- | --- |
| F09 | Jacket | Roomy Ochre has 116 cm garment chest, displayed in stock at USD 98 |
| F13 | Journal | Grid Linen lists 120 gsm at USD 24, in stock |
| F16 | Towel | Waffle Blue at USD 32 exceeds the strict USD 30 ceiling |
| F17 | Riser | Tall Charcoal shows 12 cm clearance at USD 52. Laptop compatibility still needs separate review |
| F21 | Returns | The exception explicitly makes personalised crossbody bags final sale even when unused |

F02 keeps the sold-out screw lid separate from the available flip lid. F14 and P5 surface inconsistent measurements. F22 preserves the installed-item exception and return postage language. No free return or shipping guarantee is generated. An option row can fail one or more checks, and even a row passing every implemented check may omit a shopper requirement. Never treat a row as automatic qualification.

## Reproduction

From the repository root on Node 24, check saved outputs without installing a model or browser.

```sh
node --test scripts/storefront-v21.test.mjs scripts/storefront-v22.test.mjs
node scripts/storefront-v21-replay.mjs
node scripts/storefront-v22-eval.mjs
```

For a new run use the optional local dependencies and GGUF in [V2.1](../storefront-v21/README.md). V2.2 used five CPU threads, 100 maximum generated tokens, greedy decoding, a fresh sequence per question and the same weights. The browser pass used Playwright 1.66.0 with Chromium 141.0.7390.0.

```sh
work=$(mktemp -d)
node scripts/storefront-v22-plan.mjs "$GGUF" "$work/plans.json"
node scripts/storefront-v22-follow.mjs "$work/follow.json"
```

These commands write only to new destination files. The default evaluator reads the committed [plans](plans.json) and [browser records](follow.json), checks hashes against the runner, questions, captures and source HTML, then recomputes the [review report](report.json). It trusts recorded model and browser output. To regenerate a report for different recordings, use a disposable checkout, replace the two input JSON files there, move the previous report aside and run the evaluator with --record.

## Limits and next test

No independent holdout or merchant compatibility test was performed. The tools are narrow by design. They use keyword cues, English labels, USD amounts and a limited set of comparisons. They cannot reliably handle arbitrary negations, units, crossed variant names, product relationships or exceptions. A new evaluation should freeze the reader and compare genuinely new product layouts, INR pricing, policy scope, missing evidence and ambiguity. Score complete shopper answers separately from row extraction and require adverse examples where the correct action is to ask for clarification.

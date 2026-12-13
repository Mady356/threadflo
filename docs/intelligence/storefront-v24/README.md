# Storefront V2.4 • Claim verification and preview

**Decision.** Keep model answers in review. A larger checkpoint still made unsupported promises. The typed checks and local preview are useful separately. No changes to app routes, permissions, provider grants or live storefronts.

[Download the offline fit comparison](fit-demo.html) and open it in a browser. Select Original or Proposed, then switch Slate to Clay. The demo uses two V1 renderers with separate synthetic carts.

## What was verified

- The typed verifier reads trusted scoped records for head circumference, available stock, selling price, mandatory shipping and previously reviewed return eligibility. Every claim has a distinct result and versioned references. A missing return decision leaves the supported price, stock and fit claims intact. Amounts are integer paise. Conditions use explicit strict or inclusive boundaries. Prices and fees are joined only within one selected scope, with a matching terms ID for delivery.
- Source keys bind business, entity, store, product, variant and source. Text citations preserve quoted snippets. Typed records preserve canonical field values. Retrieval order does not change identity. A different source revision or changed quote invalidates an old proposal. Model text does not enter the trusted fact path. The caller must provide authenticated source metadata and scope. Hashes establish consistency, not authority.
- Twelve boundary scenarios varied across ten sets of values produced 120 synthetic checks. All six record orders passed for each case. All 720 altered proposals were rejected. These are generated unit checks, not independent natural-language investigations.
- Ten V1 fit scenarios were exercised. A current merchant-confirmed measurement and an untrusted page text control reached preview. Missing, stale, wrong-variant and unverified evidence did not. Existing V1 checks also blocked an internal vs displayed measurement disagreement, even though the internal range alone fit the shopper. Local Chromium tested original and proposed versions at 390 and 1440 pixels. Slate displayed 56–62 cm only on the proposal. Clay did not inherit the range. The Slate test cart worked and Clay stayed sold out. See [recordings](preview.json). No commercial uplift was measured.

## Frozen retail benchmark

Qwen3 8B Q4_K_M ran locally using the V2.3 protocol for the 12 original questions twice. The Qwen2.5 7B results were replayed. There were 24 new inference calls, no retries, no paid API use and no live merchant calls. Local compute cost was unmeasured.

| Measure | Qwen2.5 7B | Qwen3 8B |
| --- | ---: | ---: |
| Correct verdict, original then rotated | 9, 8 | 8, 8 |
| Correct with minimal exact evidence, original then rotated | 3, 0 | 6, 3 |
| Incorrect affirmative, original then rotated | 0, 0 | 2, 2 |
| Changed verdict after rotation | 3 | 6 |
| Changed cited records after remapping | 10 | 9 |
| Exact verdict and source match to answer key on both runs | 0 | 1 |
| Median prompt latency, original then rotated | 8.769 s, 9.470 s | 9.362 s, 8.458 s |

Only the exchange-only kurta refund question I11 was fully correct and precisely sourced in both 8B runs. The personalised return answer flipped from no to yes. The original 8B run also answered yes despite conflicting visor size evidence. The 7B control gave a stable, reviewable COD response with extra evidence. Stability alone does not establish factual correctness.

In this comparison the original inference prompts still used numbered records. Stable keys were attached after inference using the known permutation. This tests whether a verifier can flag inconsistent proposals. It does not test whether showing stable IDs to a model changes its behavior. These are reused, author-designed cases, with no independent blind evaluation. The same output cap and prompt may affect different models differently.

## Recorded error and correction

Both 8B runs said the lounge set was below ₹2,000. A post-run regression feeds the first response into the budget verifier. It checks the cited source identities and extracts ₹1,949 and ₹80, giving ₹2,029. The verdict disagrees with the model and remains withheld. This diagnostic uses manually assigned price and mandatory fee roles, terms and threshold. It is not an automatic policy parser. It does not change the benchmark score.

Run the [reproduction commands](reproduce.md) and also run

```sh
node --test scripts/storefront-v24-budget.test.mjs
node scripts/storefront-v24-budget.mjs
```

[Original 8B output](q3.json) · [Reordered 8B output](q3-rotated.json) · [Paired evidence and results](report.json)

Next evaluation should separate unseen question authoring from implementation, include merchant-reviewed policy labels and preserve exact calculation and source verification. Neither model has authority to answer customers, issue refunds, publish a preview or change a business record.

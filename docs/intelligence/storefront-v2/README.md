# Storefront & Conversion V2 — general investigation

The [generalization remediation](generalization-remediation.md) adds a compositional, late-bound semantic layer and a sixth blind holdout: **candidate 1/24 strict vs published 0/24, so generalization is still unsolved**; interpretation remains the bottleneck and the next step needs a founder decision on a Storefront model grant.

The earlier [variant, negation and objective continuation](final-remediation.md) passes 429 V2 regression groups and the 12-group merchant walkthrough, but **new independent verification still fails: 0/24 → 0/24 complete tasks**. The reused original benchmark is 22/48; a separate reused development study reached 21/24. Those development gains do not establish general reliability. PR #108 remains draft, unmerged and undeployed.

The preceding objective, contradiction and exact-option follow-up is documented in [remediation and independent confirmation](remediation.md). Its original benchmark improved from **18/48 to 21/48** on reused development cases. Its independent holdout accepted **0/24 → 1/24**, while sound conclusions declined **9/24 → 2/24**; verification failed. The later fourth study is preserved in [its repair report](next-remediation.md). Historical results and the original source-only audit remain in [delivery](delivery.md).

V2 adds anonymous, read-only shopping investigation on independently authored storefronts. It preserves V1's strictly controlled renderer, two editing operations, independent preview verifier, merchant review, history and restoration. Products, stock, measurements and stores in the delivered demonstration are synthetic. A browser result is not evidence of customer frequency, conversion loss or commercial uplift.

## Merchant walkthrough

```sh
npm run dev:storefront:v2
```

Requirements: the repository's installed dependencies, PostgreSQL 17 binaries on PATH and installed Chrome. Open the local sign-in link printed by the command. In **Intelligence → Storefront**, choose **General investigations**. The command blanks hosted auth/model configuration, uses a disposable loopback database, and removes that database when stopped normally. Its temporary `local-session.json` is a local fixture credential and must not be committed.

1. Select one of the independently authored cap, boutique or home-goods stores. Choose mobile or desktop.
2. Enter a shopping objective, or choose **General storefront review**. Optional limits bound pages, interactions, runtime and model usage. A starting path must remain inside the selected approved storefront.
3. Watch saved progress while an anonymous browser follows real controls and links. Open the journey to see each action, its reason, resulting evidence and the point at which the task stopped.
4. Review the predeclared requirements, exact product/option checks, prioritized findings, alternative explanations and remaining uncertainty. Open the cited public page for reproduction.
5. An owner/admin can accept, dismiss or request revision of a recommendation. Acceptance records a recommendation, re-inspects current sources and changes no storefront.
6. For an eligible missing fit fact with complete current merchant measurement, price and stock records, build a **reconstructed local demonstration** through V1. It is explicitly not a faithful preview of the inspected theme. V1 repeats the task, verifies the proposed information section and retains its usual review/restore history. Upstream V2 sources are checked again before V1 accepts the reconstruction.
7. Reopen a saved investigation, run it again and compare with the earlier run. Explicitly superseding an unfinished run prevents the older execution from overwriting current history.

The **Local previews** area retains V1's original fit and discovery fixtures and working test-cart scenarios. V2's external inspection never invokes a real cart, account, checkout, purchase, POST form or customer message.

## Architecture and reuse

- `lib/intelligence/storefront-v2/types.ts`: composable requirements; hard constraints versus preferences; ambiguity; declared success; displayed/internal/model/inferred evidence; knowledge graph; journeys; outcomes; reusable findings and qualitative priority reasons.
- `objectives.ts`, `diagnosis.ts`: deterministic objective baseline and exact currency, amount, option, availability and measurement checks. Positive existence tasks need a qualifying witness; negative catalogue-wide conclusions need sufficient coverage. A missing or ambiguous condition is retained rather than invented.
- `reasoning.ts` and the bounded model diagnosis helper: provider-independent structured model output can affect the objective, approved candidate selection and source-cited interpretations/hypotheses. Exact identities, destinations, quantities, prices, measurements, freshness, authority and budgets remain application-owned. Synthetic replay tests prove influence; they do not establish pretrained-model accuracy.
- `lib/server/storefront-general-inspector.ts` and `storefront-general/`: isolated real Chrome, generic visible text/roles/labels/native forms, bounded destination admission, read-only request handling and source-backed extraction. No V1 DOM attributes, known product IDs, benchmark expected answers or fixture product definitions are imported by the investigator.
- `lib/server/storefront-general-service.ts`: shared Intelligence actor, Inventory/Sales store permissions, durable progress, execution ownership, versioned results, immutable events, idempotent receipts, current approvals and review audit. It uses the existing local PostgreSQL boundary. No hosted migration was applied.
- V1's `storefront.ts`, renderer and verifier: supported demonstration bridge. Its explicit upstream source guard preserves merchant facts and rejects stale acceptance instead of treating an old local reconstruction as current truth.
- `lib/storefront-lab/fixtures.ts`: three separately authored HTML storefronts with different navigation, option controls and terminology. This module is used by the public fixture route and evaluator, not by the investigator.
- Existing authorized Passport/Product & Stock reader compatibility remains available from V1. V2's sample internal facts are explicitly scoped synthetic merchant records. Native product/option/URL mappings and actual merchant records require authorized integration; browser-displayed availability is not canonical sellable stock.

The Shopify product profile and model provider use existing guarded read/provider patterns without expanding existing grants. See [inspection boundary](inspection-boundary.md), [model reasoning](model-reasoning.md) and [minimal Shopify profile](shopify-profile.md).

## Model approaches and access

The deterministic path runs without credentials. Model-assisted mode consults a bounded reasoner for candidate actions. Hybrid mode combines model objective interpretation with deterministic navigation, asking for action reasoning when choices are ambiguous or tied. Both modes use the same deterministic fact/authority checks.

No Storefront-specific model connection or spending allocation was available. The merchant API therefore rejects model execution and nonzero model budgets. It does not discover environment keys or borrow another project's credits. The actual provider implementation, durable usage reservation and replay tests are separate from live enablement. Actual model-assisted/hybrid benchmark runs are **skipped**, never counted as successes. No model, paid browser, Shopify service or subscription was purchased.

No merchant-authorized external storefront was supplied. Public inspection requires a current scoped server-owned grant, explicit HTTPS origin/path policy, reviewed site-policy permission and public-address transport admission. The shipped merchant catalogue registers only the three synthetic loopback shops. External transport is tested separately with injected transport/DNS tests; real-store compatibility is unverified. The minimal Shopify profile requires product-read access, not order/customer/financial access. No app was installed and no theme was read or written live.

## Independent evaluation and reproduction

The independent author froze 48 tasks, nine held-out tasks, source-backed expectations and all three sites before the first evaluation. Combined benchmark SHA256: `c45fd0610a990f62a7a73c59e6cc04a2ba4aa799b38fcd12598dbdf3d74d9fe3`. Public task input reaches the investigator without IDs, partitions, expected outcomes or category labels. The scorer reads expected answers only after the raw runs have been written and hashed. Development-only journey failures informed general corrections; held-out expected answers were not supplied to the implementation agents.

```sh
npm run test:storefront
npm run test:storefront:v2
npm run test:storefront:v2:benchmark -- --check
# Use a fresh run-id; frozen raw artifacts are never overwritten:
npm run test:storefront:v2:benchmark -- --run-id review-run
# With the local demo running:
npm run test:storefront:browser
npm run test:storefront:v2:browser
npx tsc --noEmit --pretty false
npm run test:intelligence:v4
node --import tsx scripts/intelligence-tests.ts
node --import tsx scripts/intelligence-workspace-tests.ts
```

The persistence suites use explicitly labelled investigator/verifier doubles to isolate transactions and concurrency. Separate inspector, benchmark and signed-in acceptance tests run actual Chrome. Cost and token values remain unavailable where no actual provider usage exists; local compute cost was not metered. Frozen synthetic merchant evidence has recorded validity periods, which are part of the evaluation context and remain subject to expiry.

See [delivery and measured results](delivery.md) for final counts, representative failures, V1/V2 comparison and the next milestone. Keep the PR draft, unmerged and undeployed.

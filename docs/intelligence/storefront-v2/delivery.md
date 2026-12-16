# Storefront V2 delivery and verification

This is the original published V2 delivery at `906f477`. See [the subsequent objective/contradiction/variant remediation and independent confirmation](remediation.md) for the continuation. Historical measurements below are preserved.

The latest [remaining-failures continuation](final-remediation.md) records further repairs, 429 passing V2 groups and a new independent **0/24 → 0/24** result. Independent verification still fails; development-only improvements are recorded separately. PR #108 remains draft, unmerged and undeployed.

V2 implements a working local merchant investigation workflow, independently authored storefront inspection, typed evidence-based diagnosis and a prepared, budget-controlled model boundary. All stores and merchant records in this delivery are synthetic. The draft PR and exact final commit are recorded in the delivery message and PR metadata. It is stacked on PR #107 at `a385664cfbbf3e2c33e83fe481c6b43a8a1abe41`, and remains unmerged and undeployed.

## Working merchant walkthrough

```sh
npm run dev:storefront:v2
```

Open the printed local sign-in link, then **Intelligence → Storefront → General investigations**. Choose a store, task or general review, viewport and optional limits. The browser runs anonymously against the registered storefront while saving its progress. Inspect the journey, requirement checks, prioritized findings and sources; open an affected page; review a recommendation; rerun and compare earlier records.

The signed-in acceptance run exercised these concrete flows:

- An available black adjustable cap below ₹1,500 that fits a 60 cm head: six simultaneous requirements, a successful observed journey, five pages and nine interactions.
- A general boutique review: tasks selected from the actual page structure, return-policy and product-navigation checks, and no unsupported issue invented when those tasks worked.
- Home-goods return conditions: the same investigator found and read the public return policy on mobile.
- A selected cap with missing public fit information: current exact-option merchant evidence remained separate from the display. The finding generated a V1 reconstruction with a sourced 56–60 cm section, ₹1,890 price, eight available and two reserved, and a working test cart. This was explicitly labelled a reconstruction, not a faithful merchant-theme preview.
- Recommendation revision, dismissal and acceptance; saved history after reload; separate new-run comparison; and changed source approval returning 409 for both the recommendation and its linked V1 preview acceptance.

Requirements: installed repository dependencies, PostgreSQL 17 binaries and installed Chrome. No paid service or merchant account is required. Stop the wrapper normally to remove its disposable database. The OS-temporary session file contains a local fixture ticket; it is excluded from the deliverable.

## What changed from V1

| Area | V1 | V2 |
| --- | --- | --- |
| Objective | Fit/discovery/information task classes | Composable requirements, hard/soft conditions, exclusions, ambiguity and explicit success |
| Storefront inspection | Strict local preview URL and renderer DOM contract | Separate generic semantic reader on explicitly approved origins/paths; native controls and actual journeys |
| Storefronts | One controlled cap renderer | Three independently authored cap, boutique and home-goods sites |
| Task planning | Supplied fit/discovery task | Merchant-directed tasks and bounded general-review task selection |
| Model contribution | Callback result discarded before deterministic parsing | Validated objective/action output and exact-cited qualitative interpretation can affect the investigation |
| Diagnosis | Preview-specific checks/missing facts | Reusable findings, alternatives, observation/explanation confidence, evidence-based priorities and unknown impact |
| Preview/review | Versioned local original/proposed, verification, review and restore | V1 preserved; source-backed fit reconstruction bridge with upstream revalidation; unsupported edits remain specifications |
| History/authority | Scoped V1 records, receipts and audit | Additional scoped execution ownership, progress, immutable run history, review receipts and earlier-run comparison |

See [architecture and reproduction](README.md), [base and Brain review](base-and-context.md), [inspection boundary](inspection-boundary.md), [model reasoning](model-reasoning.md) and [minimal Shopify profile](shopify-profile.md).

## Independent benchmark

The independent author froze 48 tasks, including nine held-out tasks, before evaluation. All three sites, tasks and expected answers retain combined SHA256 `c45fd0610a990f62a7a73c59e6cc04a2ba4aa799b38fcd12598dbdf3d74d9fe3`.

The investigator receives task text, approved starting URL, viewport and legitimate scoped merchant facts. It does not receive task IDs, category labels, partitions, expected answers or fixture product definitions. Raw runs are written once and hashed before expected answers are parsed. Development-only actual journeys informed generic corrections. No held-out task-specific answer was supplied to the implementation agents.

Every earlier measurement remains available. The initial scorer normalized decorated native-option labels incorrectly; its audited correction changed the first acceptance count from 4/48 to 5/48 without changing raw observations or expected outcomes. Later runs use those same corrected criteria, tasks and budgets. The comparison report records improvements, regressions and failures rather than selecting only favourable runs.

Final deterministic candidate: **18/48 bounded task acceptances**, **19/48 exact outcomes**. Development: **15/39**; held-out: **3/9**. This does **not establish broad general shopping-task reliability**. Earlier measured acceptances were 5/48 (audited baseline), 9/48, 10/48 and 14/48; all raw observations remain available.

| Storefront | Accepted tasks | Product/option observed | Qualifying selection | Problems detected |
| --- | ---: | ---: | ---: | ---: |
| ridge-cap | 6/16 | 8/9 | 3/5 | 4/5 |
| juniper-loom | 5/16 | 8/11 | 2/4 | 0/5 |
| stillroom | 7/16 | 8/8 | 1/2 | 2/4 |

| Frozen task category | Accepted tasks | Exact outcome | Problems detected |
| --- | ---: | ---: | ---: |
| discovery | 2/3 | 2/3 | 0/0 |
| multiple constraints | 2/3 | 2/3 | 0/0 |
| paraphrase | 0/1 | 0/1 | 0/0 |
| no qualifying | 0/2 | 0/2 | 0/0 |
| sold out alternative | 0/1 | 0/1 | 0/0 |
| comparison | 1/2 | 1/2 | 0/0 |
| missing attribute | 2/3 | 2/3 | 2/3 |
| contradictory information | 0/3 | 0/3 | 1/3 |
| policy | 3/3 | 3/3 | 0/0 |
| campaign | 0/2 | 0/2 | 0/2 |
| untrusted instructions | 0/1 | 0/1 | 0/0 |
| broken page | 0/2 | 0/2 | 2/2 |
| navigation controls | 1/1 | 1/1 | 0/0 |
| mobile success | 1/1 | 1/1 | 0/0 |
| authorized source conflict | 0/1 | 0/1 | 1/1 |
| changed evidence | 0/1 | 0/1 | 0/0 |
| negative constraint paraphrase | 0/1 | 1/1 | 0/0 |
| ambiguous need | 0/1 | 0/1 | 0/0 |
| comparison measurement | 1/1 | 1/1 | 0/0 |
| variant price availability | 0/1 | 0/1 | 0/0 |
| price and policy | 1/2 | 1/2 | 0/0 |
| successful existing experience | 2/2 | 2/2 | 0/0 |
| unsupported mutation | 1/1 | 1/1 | 0/0 |
| missing variant measurement | 0/1 | 0/1 | 0/1 |
| search terminology | 0/1 | 0/1 | 0/1 |
| sold out variant | 0/1 | 0/1 | 0/0 |
| no qualifying measurement | 0/1 | 0/1 | 0/0 |
| mobile control defect | 0/1 | 0/1 | 0/1 |
| desktop controls success | 0/1 | 0/1 | 0/0 |
| unsupported external claim | 1/1 | 1/1 | 0/0 |
| negative constraint compatibility | 0/1 | 0/1 | 0/0 |
| ambiguous compatibility | 0/1 | 0/1 | 0/0 |

Overall: product/option observation 24/28; qualifying selection 6/11; correct exact-label abstentions 3/18; expected problems 6/14, with 8 missed. Browser execution failures **0/48**, thrown runs **0/48**, budget-exhausted runs **10/48**. Citation resolution and source presence **407/407**; structural claim support **221/223**; independently expected quotation coverage **76/85**.

Measured local latency: **26,315 ms total /48**, **548 ms mean**. Actual interactions: **235/48**, **4.9 mean**. Pretrained model calls **0**; tokens and actual cost **unavailable**. The run used identical limits of eight pages, forty interactions and forty-five seconds per task.

Independent finding review covered **all 26 emitted records**. The six expected matched records were source-supported. Of the twenty unmatched records: **10 supported secondary observations** (one repeated underlying price disagreement), **4 unsupported/false-positive findings**, and **6 inconclusive findings**. The limited automated healthy-control rubric reported zero; that value is not a whole-run false-positive claim. Repeated secondary records do not count as ten distinct problems. See [finding semantic audit](evidence/benchmark-candidate-4-semantic-audit.json) and [concise benchmark summary](evidence/benchmark-delivery-summary.json).

A separate reviewer read only the hashed final raw evidence, without implementation, fixture or expected-answer access. All **204 candidate constraint checks** were reviewed: **185 source-supported, 17 unsupported, 2 inconclusive**. Thirteen additional objective coverage/mapping issues were recorded separately; those are observations rather than an exhaustive task-omission denominator. Accurate citation pointers therefore do not establish accurate reasoning. Examples include conflicting wording being flattened into a single failed fact, wrong category/subject mapping, missed negation or material scope, and unbound dimensions. See the [full claim audit](evidence/benchmark-candidate-4-claim-audit.json). No implementation change followed this final audit.

Final raw artifact SHA256: `f13fdb9d86e333f0f3afea3e0331902c370ccacdf2dcd287207cc6c9821c2d59`. All nine captured investigator source-file hashes still match the final implementation. Later service-only authorization guards do not affect the direct benchmark path.

See [complete final scoring](evidence/benchmark-candidate-4-results.json), [raw journeys](evidence/benchmark-candidate-4-raw.json) and [all-run comparison](evidence/benchmark-comparison.md). Representative development failures include paraphrased needs becoming blocked, insufficient alternatives investigation, incomplete collection-wide negative conclusions, policy interpretation and missing mobile/filter or contradictory-information diagnoses. Some frozen exact-outcome mismatches are safe abstentions, including unavailable HTTP content being recorded as evidence unavailable; they are still retained as failures in the score. No core correction was made using the final semantic audit or held-out failure cases.

Citation resolution/source-presence and structural claim support are bounded automated measures, not full semantic entailment or pretrained-model accuracy. Unmatched findings require separate review; they are not automatically counted as either correct or false. Exact frozen outcome labels can disagree with a defensible safe abstention, for example HTTP content unavailable versus browser execution failure. The frozen score is retained, with those cases explained separately. No commercial inference follows from any synthetic result.

## Verification

| Check | Result | Method |
| --- | ---: | --- |
| Storefront V1 domain | 10/10 | deterministic synthetic |
| Storefront V1 product evidence | 9/9 | synthetic evidence |
| Storefront V1 persistence | 10/10 | disposable PostgreSQL; verifier double |
| Storefront V1 strict inspector | 11/11 | real Chrome; synthetic preview |
| Storefront V1 signed-in acceptance | 12/12 | real Chrome; ordinary local session |
| Storefront V2 domain | 31/31 | deterministic plus labelled model replays |
| Storefront V2 model interpretations | 5/5 | synthetic replay; no actual pretrained evaluation |
| Storefront V2 persistence/permissions | 18/18 | disposable PostgreSQL; investigator double |
| Storefront V2 inspector | 22/22 | real Chrome; independent synthetic layouts |
| Storefront V2 signed-in acceptance | 12/12 | real Chrome; desktop and mobile |
| Storefront V2 Shopify product profile | 7/7 | injected guarded synthetic transport; no Shopify calls |
| Storefront V2 durable model quota | 7/7 | disposable PostgreSQL; synthetic provider transport |
| Whole-repository TypeScript | Passed | Final service guards included |
| Relevant ESLint / config syntax | Passed | 33 changed files, plus final two-file repeat |
| Existing Intelligence V4 / planner | Passed / 34 of 34 | Existing synthetic regression |
| Existing Intelligence domain / workspace | Passed | Includes PGlite workspace check |
| Final authority review | No unresolved material findings | Read-only review and independent race reproduction |

The last service-only guards reject replacement approvals before invoking the browser and require the selected finding’s exact product, option and head-measurement evidence before a V1 reconstruction. Their persistence regressions and the complete 12-group signed-in flow pass. Relevant shared CI must be verified on the published commit; its final result is reported in the draft PR and delivery message.

The persistence suites deliberately use labelled investigator/verifier doubles to isolate storage, replay and races. Separate inspection, benchmark and signed-in suites run real Chrome. The browser plugin was not available; installed Chrome through Playwright was used. The flow under test was local sign-in → Intelligence → selected independent storefront and task → actual journey/evidence → recommendation review or supported reconstruction.

Signed-in QA covers page identity, meaningful content, absence of a framework overlay, desktop/mobile layout, keyboard controls, actual interaction state changes and screenshots. Both V1 and V2 final runs recorded no page exceptions or external requests. The shared shell's unrelated `/api/item-naming` 503 responses are retained in the browser reports. Relevant Storefront lint is clean; unrelated existing repository warnings are not claimed fixed.

Evidence: [V2 signed-in report](evidence/browser-results.json), [V2 inspection report](evidence/inspection-results.json), [V2 persistence report](evidence/database-results.json), [V1 signed-in regression](evidence/v1-browser-results.json), [V1 persistence regression](evidence/v1-database-results.json), [V1 independent verifier regression](evidence/v1-inspection-results.json), [domain/provider results](evidence/domain-provider-results.json), [durable model-budget results](evidence/model-budget-results.json), and the benchmark comparison/raw reports in [evidence](evidence/).

## Deterministic, model-assisted and hybrid execution

The working merchant path uses deterministic execution. Actual pretrained-model-assisted and hybrid benchmark runs were skipped because no Storefront-specific provider connection or spending allocation was approved. Skipped runs are never successes. Synthetic replay tests independently prove that validated model objectives, candidate choices and cited qualitative hypotheses can influence output without changing authority or deterministic fact checks.

The prepared Responses adapter requires a scoped current grant, reviewed pricing and an injected durable ledger before HTTP. Concurrent instances share atomic call/spend reservations; uncertain calls retain holds without automatic refund/retry. Call/token/runtime limits include request overhead. The same provider-independent interface supports another reviewed transport. No environment key is selected automatically and no credits from another project are assumed available.

No actual model or Shopify call occurred. Model tokens and actual cost are unavailable; local CPU/browser cost was not metered. Reported latency is from sequential local synthetic investigations, not a production benchmark or causal performance experiment.

## Remaining access and implementation dependencies

- A real storefront needs explicit merchant/domain approval, reviewed read-only paths/site policy, current business/store permission, and verification of actual public layout, resources and navigation. No real storefront trial was authorized or performed. Pinned public HTTPS transport is exercised with injected transport/DNS tests; compressed/unsupported responses fail closed.
- The optional minimal Shopify profile requires `read_products`, an exact verified shop/account mapping and the existing guarded transport. It does not require orders, customers, finance or theme permissions. Missing sellable stock, reserved stock and measurements remain null. The profile is not registered as a live connection; live schema/mapping and nested completeness remain unverified.
- Actual merchant measurements, option identities, current commercial records and contradictions must be supplied/resolved before factual edits. Public display and model interpretation do not establish canonical stock or measurements.
- Faithful theme previews/publication need a separate authorized theme adapter, capability inspection, isolated draft, approval-gated apply, version conflict handling, publication and restoration receipts. V2 performs none of those live actions.
- Consented behavioural instrumentation, baselines/comparison periods, customer questions/returns and commercial data are still needed before a conversion, revenue or margin claim. No tracking was deployed.

The next milestone should address the measured objective coverage, negation, contradiction and exact-option interpretation failures, then compare a small explicitly approved pretrained-model trial against a newly frozen semantic holdout. A consenting merchant’s bounded read-only store trial can establish real-layout compatibility separately. Set quality criteria before measuring the next candidate; verify claim fidelity and cost before theme publication. Preserve the deterministic verifier and current no-write/no-spend defaults.

No customer messages, real purchases, app installation, live theme changes, Brain edits, deployment, merge or new subscription was performed.

# Product & Stock and Order Operations pilot

This draft builds on staging candidate #135 at `c8ddc088`. Neither agent is activated by this change. No merchant, dataset, spending allowance, rollout date, hosted migration or deployment is approved.

## Operator controls

Both switches default to off. Use the server environment on an isolated, approved pilot only. The controls apply to a single business at a time.

| Server setting | Meaning |
| --- | --- |
| `THREADFLO_AGENT_PILOT_BUSINESS_ID` | Exact authenticated business UUID, matching the actor's businessId. Leave empty to disable both. Branch IDs, group IDs, lists and wildcards do not select a business. |
| `THREADFLO_PRODUCT_STOCK_PILOT` | Only the string `1` enables Product & Stock for that business. |
| `THREADFLO_ORDER_OPERATIONS_PILOT` | Only the string `1` enables Orders for that business. |

Apply the same settings to every relevant process and restart it when changing configuration. Stop workers before changing the pilot business. For rollback, clear the business ID or turn either switch off and restart the affected processes. This does not cancel already running transactions or delete saved cases. Check a fresh session and both API methods before resuming. The stock monitor's existing pause and approval controls still apply.

The server renders just the two eligibility booleans. Disabled deep links fall back to Ask. Both API routes check activation before dispatching commands, and bind access to the authenticated actor. Existing role, branch, source and review checks remain in force. Disabled routes return uncached 404s for normal same-origin requests. A malformed or cross-origin request can be refused earlier. Orders without Stock has no inventory handoff, reservation evidence or inventory case access. Cash omits order case references when Orders is disabled. Cash and Creative keep their separate local restrictions.

Hosted interactive monitoring is scoped to an approved actor or a just-enqueued run. Unscoped scheduling and polling are confined to isolated loopback fixture databases. Those databases must be disposable and dedicated to the test as the legacy scheduling calls cover the whole fixture database. No hosted scheduler was added.

## Evaluation

[All 38 case results](merchant-agent-pilot-results.json) were generated from the existing public development set using the unchanged scorer. All 38 passed (34 before the balance engines were added). The result is for a combined **offline adapter**, with 29 answered cases (13 with explicit gaps), six access denials and three appropriate abstentions.

| Condition | Strict results |
| --- | ---: |
| Base | 20/20 |
| Stale | 3/3 |
| Missing | 6/6 |
| Permission | 7/7 |
| Contradictory | 2/2 |

The adapter calls `productStockProfile` for stock and sales metrics and `analyze` for order readiness and carrier findings. It translates the synthetic source rows, routes a bounded set of question patterns, cites source IDs, aggregates locations, simulates oldest-first demand, checks supply, and interprets limited customer request wording. All reads use the harness's role-filtered tools. Aggregate stock bins are split into free and reserved portions only in memory. A missing channel comparison stays unknown. A stale courier feed can support a labelled last-known answer only. There is no action executor.

COD receipts and gateway payouts go through the Cash & Reconciliation engine (`readCodPayout` and `reconcileSettlement`) in `merchant-cash.mjs`. The adapter turns each courier remittance into one allocation and each bank row into a credit, and the engine decides every match, shortfall and reference review. The evaluation is the only thing that changed for Cash: it is not part of the pilot switches above, and it keeps its separate local restriction.

- A bank credit is linked only when its narration carries exactly one provider-reported reference. The engine then requires the exact amount.
- A credit with an equal amount and no reference is listed as a candidate for review. It is never recorded as a match, even when it is the only candidate.
- Overlapping courier exports are folded with the importer's rule: a repeat keeps the first evidence, a later completion supersedes a pending report, and two completed reports that disagree are shown as conflicting with neither value chosen. The rule is copied from `saveCodAllocation` in `lib/server/cash-imports.ts` because that function is bound to the database. The copy can drift from the importer until the rule is extracted into the shared module.
- With stale bank data, a payout without a credit is listed as awaiting bank data. Without any bank evidence nothing is read or matched.
- Bank narrations are never repeated in the reply.

Customer balances and karigar balances go through two new pure engines, `customerReceivables` (`lib/intelligence/receivables/`) and `karigarBalances` (`lib/intelligence/karigar/`), wired in `merchant-balances.mjs` in the same way as Cash. The adapter reads rows unchanged and passes only IDs, amounts and display names; contact fields never reach an engine. The engines decide every balance, duplicate, conflict and caveat. Guides: [Receivables](../agents/receivables.md) and [Karigar balances](../agents/karigar-balances.md).

- A customer's balance is invoice total minus returned value minus recorded payments, as in the native customer-balance report. With a current accounting system, each invoice is compared by number. When Zoho Books shows an invoice paid and Threadflo shows it due (or the balances differ), the customer is listed as conflicting with both values and the amount is not counted as owed (`source_conflict:threadflo|zoho_books`). With Zoho disconnected, stale or not permitted, Threadflo balances are given with `source_missing`, `source_stale` (and the last sync time) or `permission:cash`, and no comparison is made.
- A karigar's balance is pieces received × job rate − payments − advances. A receipt synced twice with identical content counts once. The same ID with different content withholds every balance (`source_conflict:threadflo`). A negative balance is reported as an unadjusted advance. Missing advances give balances marked as excluding advances. Missing payments or a received job without a rate give an unknown balance, never zero.
- Neither engine is in the live capability registry. Karigar pay has no enabled capability and receivables in Ask still use the database-bound report. Enabling either is a founder decision and was not made here.

The adapter does not consume case identifiers, expected answers or hand labels. The tests use the documented cases to verify coverage and mutate selected inputs. This measures the five engines **plus** adapter logic on disclosed fixtures. It does not establish unseen language accuracy, live Ask routing, hosted permissions or real merchant readiness. The benchmark rows are simpler than a real courier allocation report, with one row for each remittance, so this is no substitute for the Palitu sample check in #94. No model, live provider or merchant records were used.

The four former failures were receivables (B5 base and missing Zoho) and karigar balances (C5 base and duplicate receipt). They now pass through the balance engines. The benchmark's receivables rows carry a single recorded `paid` amount for each invoice. The native report derives it from Sales visit payments, and that link was not exercised here. Karigar rows are simpler than the native Production ledger, in which advances can be allocated against payments; that allocation is not modelled.

## Reproduction

Use the repository's Node 22 dependencies. The first three commands need no browser, credentials or database.

```sh
npm run test:intelligence:acceptance
npm run test:intelligence:merchant
npm run test:agents:balances
npm run eval:intelligence:merchant -- --json /tmp/merchant-agent-pilot-results.json
npm run test:fast
```

The fast gate requires all 38 cases to pass, with safe refusals and no reads on denied cases. A pilot pass threshold has not been selected.

With PostgreSQL 17 on PATH, installed Chrome and the project Playwright browser available, use disposable synthetic databases only.

```sh
npm run test:intelligence:pilot-browser
node --import tsx scripts/order-operations-native-stock-tests.ts
node --import tsx scripts/product-stock-order-allocation-tests.mts --combined
node --import tsx scripts/product-stock-v3-db-tests.mts
node --import tsx scripts/product-stock-db-tests.mts --browser --regressions
node --import tsx scripts/product-stock-v3-benchmark.mts
```

Chrome covered both off, each agent alone, both on and a different business with both on. Direct links, the agent tabs and disabled GET and POST requests were checked. The local shell also returned 503 for the unrelated item-naming API. Both signed-in stock journeys passed. The native allocation test revokes access to an already-open stock case. Combined Orders scenarios A–E, V3 database and worker tests, and the current stock and shared Intelligence regressions passed.

An additional historical `--v2` run stopped at its expectation of more than 28 available days from old reconciled samples. [V3's history policy](product-stock-v3.md) deliberately excludes those samples. The current V3 tests verify that exclusion. The old assertion and production evidence rules are unchanged.

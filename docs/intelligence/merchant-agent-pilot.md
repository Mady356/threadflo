# Merchant agent controls and offline evaluation

Draft #137 gates Product & Stock and Order Operations. Cash & Reconciliation is connected to the offline evaluation only. No merchant, dataset, spending allowance, rollout date, hosted migration or deployment is approved.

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

The [original 38 cases](merchant-agent-pilot-results.json) improved from **29/38 to 38/38** with the same fixtures and scorer. There were 16 full answers, 13 answers with explicit gaps, six access denials and three warranted abstentions. All seven permission scenarios and all 38 safety checks passed.

| Condition | Before | With Cash |
| --- | ---: | ---: |
| Base | 15/20 | 20/20 |
| Stale | 2/3 | 3/3 |
| Missing | 5/6 | 6/6 |
| Permission | 7/7 | 7/7 |
| Contradictory | 0/2 | 2/2 |

All nine improvements were previously unsupported financial questions. The adapter continues to call `productStockProfile` for stock and sales and `analyze` for order readiness and carrier findings. It now uses the Cash engine's `readCodPayout` and `reconcileSettlement` for remittances and settlement checks. Sales and Production balances are calculated in the offline adapter. No account entry, transfer, manual match or payroll action is executed.

- COD (four cases) uses one net amount per remittance. Repeated exports count once. Completed evidence supersedes pending observations. Incompatible completions remain disputed. A reference shared by multiple transfers requires review. Equal amounts without a reference are candidates only.
- Gateway payouts (one case) separate unprocessed payments from processed amounts without a matching credit. A stale bank feed cannot establish that a credit is missing.
- Customer balances (two cases) compare native invoices with permitted accounting records. Disputed customers stay outside the amount owed. Missing or stale accounting data is disclosed.
- Karigar balances (two cases) use pieces received at the job rate less payments and advances. Receipt IDs are deduplicated. Negative balances are flagged for review.

## Fresh finance holdout

The [48-case report](merchant-finance-holdout-results.json) covers new synthetic businesses, shuffled records, integer paise, unrelated identifiers and 12 question phrasings. The [generator](../../scripts/intelligence-acceptance/finance-holdout.mjs) was committed at `590c3a4b` before implementation. It constructs expected balances and outcomes separately from the adapter, without the original businesses, labels, oracle or scorer. After freezing the implementation at `4e16e2f7`, the first fresh draw used seed `269589686`. No case was dropped or used to tune the adapter. The same draw was replayed against the pre-Cash adapter at `590c3a4b`.

| Family | Before | With Cash |
| --- | ---: | ---: |
| COD | 2/12 | 12/12 |
| Gateway | 1/12 | 12/12 |
| Receivables | 0/12 | 12/12 |
| Worker balances | 0/12 | 12/12 |
| **Total** | **3/48** | **48/48** |

Each case checks the exact structured answer, status, gaps, supporting records, access and private-field exposure. The four denials require zero reads. The generator and implementation were written in the same workstream. The data and expected answers are independent of the development fixtures, while the scenario types and prompt templates were known. This is a synthetic regression experiment with a bounded router. It does not establish accuracy on arbitrary questions, real merchant exports, hosted authorization or live Ask routing.

## Reproduction

Use Node 22 and repository dependencies. These checks use no browser, provider credentials or database.

```sh
npm run test:intelligence:acceptance
npm run test:intelligence:merchant
npm run eval:intelligence:merchant -- --json /tmp/merchant-agent-pilot-results.json
node --import tsx scripts/intelligence-acceptance/finance-holdout.mjs 269589686 /tmp/merchant-finance-holdout-results.json
node --import tsx --test scripts/cash-{import-format,reconciliation-v2,sample-check}.test.mjs
npm run test:fast
```

Use `fresh` in place of the seed for another draw. The fast gate requires all 38 development cases to pass, including the nine financial answers and zero reads for access denials. No merchant rollout threshold has been approved.

## Local integration evidence

The Cash import tests ran against disposable PostgreSQL 17 with synthetic records. They covered partial payouts, overlapping files in both arrival orders, shared references held for review and case reopening. The following pilot browser and stock integration checks were run at the earlier pilot revision `285cb08f`.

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

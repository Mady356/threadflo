# Regression reassessment

The strict Figma parity correction was checked in the isolated worktree `/private/tmp/threadflo-more-approved`. No hosted database, deployment, or production data was used. The connected Sales suite used only the private PostgreSQL fixture on `127.0.0.1:55435`; the other suites below create their own PGlite databases.

## Additional Sales and retail validation

All four commands completed with exit code **0**. Commands were run from the isolated worktree.

| Command | Result | Local log |
| --- | --- | --- |
| `npm run test:sales:legacy` | PASS | [parity-sales-legacy.log](checks/parity-sales-legacy.log) |
| `npm run test:sales-refunds` | PASS | [parity-sales-refunds.log](checks/parity-sales-refunds.log) |
| `npm run test:retail` | PASS | [parity-retail.log](checks/parity-retail.log) |
| `THREADFLO_SALES_TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55435/threadflo_sales_20261001 NEXT_PUBLIC_SUPABASE_URL= SUPABASE_SERVICE_ROLE_KEY= npm run test:sales:connected` | PASS | [parity-sales-connected.log](checks/parity-sales-connected.log) |

`test:sales:legacy` checks posting, stock changes, receipts, cash change, fulfilment, alterations, stale revisions, original return values, exchange credit, and role isolation. `test:sales-refunds` checks deferred refund obligations, partial and split settlement, replay, authorization, overpayment limits, historical paid refunds, and unchanged original stock and invoice data. `test:retail` runs the naming, purchase naming audit, retail purchase, retail Sales, and retail Production suites; it checks immutable piece identities and barcodes, exact allocation, replay, held and reserved stock, customer verification and consent, and dispatch and arrival. `test:sales:connected` exercises real SQL persistence for deposits and balance payments, exchanges, concurrent last-piece Sales, partial handover and competing returns, scoped reads, original-value refunds, and historical Sales/Production links.

## Pre-existing Sales catalogue failure

`npm run test:sales:catalogue` still fails at `scripts/sales-catalogue-tests.ts:114`: the assertion expects `CAT-CH-01`, while the catalogue returns `Blue Chanderi Saree-<random suffix>`.

The same failure was reproduced from a clean archive of base commit `5ebfd36dc9b2611a495b343c0227406c228b926f` in `/private/tmp/threadflo-more-parity-baseline`, using the isolated Sales fixture. The correction run returned `Blue Chanderi Saree-d5c32fcd`; the base run returned `Blue Chanderi Saree-573c0b96`. Both expected `CAT-CH-01` and failed at the same assertion. The random suffix comes from the test fixture, so its exact value is not compared between runs.

Evidence logs:

- Correction: [parity-sales-catalogue.log](checks/parity-sales-catalogue.log)
- Clean base: [parity-baseline-sales-catalogue.log](checks/parity-baseline-sales-catalogue.log)

`git diff 5ebfd36dc9b2611a495b343c0227406c228b926f -- lib/server/sales-catalogue.ts scripts/sales-catalogue-tests.ts` is empty. SHA-256 hashes also match between the clean base archive and current worktree:

| File | SHA-256 in both trees |
| --- | --- |
| `lib/server/sales-catalogue.ts` | `9143796271e8405451737d07914a9b8d6690eeb41f0c970ece2cb9c95a223d83` |
| `scripts/sales-catalogue-tests.ts` | `af5b77392db09c2011975dc63fef755836ca47209d45ece3e2780c7bbf8aca6a` |

The failing assertion remains intact. This result is a baseline failure, not a passing check.

## Lint reassessment

The final `npm run lint` run exits **1** with **2 errors and 135 warnings**; see [parity-lint.log](checks/parity-lint.log). Both errors are in unchanged generated handoff code, `design_handoff_purchase_invoice/support.js`: deprecated `ReactDOM.render` at line 198 and assignment to `module` at line 1215. The generated file has identical SHA-256 in the clean base archive and current worktree: `8fe7df74405f3c55f49b7249c74ea1397e65d07dea2b1bd3b4a489bec2e28cbe`.

The clean base and initial correction trees were also linted with `./node_modules/.bin/eslint . --ext .js,.jsx,.ts,.tsx -f json` (exit code **1** in both trees). Their diagnostic snapshots are [parity-baseline-lint.json](checks/parity-baseline-lint.json) and [parity-lint-before-dependency-cleanup.json](checks/parity-lint-before-dependency-cleanup.json). Comparing diagnostics by repository-relative path, rule, and message avoids treating formatting line shifts as new warnings. The base has **2 errors and 135 warnings**; the initial correction snapshot had **2 errors and 137 warnings** before dependency cleanup.

The initial correction introduced two `react-hooks/exhaustive-deps` diagnostics in `components/threadflo/StockMovementHistory.tsx`, both now resolved:

| Snapshot line | Diagnostic |
| --- | --- |
| 123 | `useEffect` has a missing dependency: `catalogue.data`. |
| 128 | `useEffect` has a complex expression in its dependency array. |

The other warning differences relative to the base belong to the earlier More implementation already present at correction-start HEAD `7a8c4b4dc61da344c5891f68c7fcc9e0cc988b26`: two image warnings each in `MoreItemOverview.tsx` and `MoreSurface.tsx`, offset by four removed image warnings in `CodeRules.tsx`, `Connections.tsx`, and `Godowns.tsx`. Linting the HEAD contents of the first two files with the same ESLint configuration confirms both image warnings were already present in each file; HEAD `StockMovementHistory.tsx` has zero warnings. Existing image warnings elsewhere in changed files are also inherited, rather than newly introduced by formatting.

The final scoped run collected all changed tracked and untracked `.js`, `.jsx`, `.ts`, and `.tsx` application and test files under `app`, `components`, `lib`, and `scripts`, relative to HEAD. Generated `next-env.d.ts` and build caches were excluded. It invoked `./node_modules/.bin/eslint` with those paths and exits **0** with **0 errors and 19 warnings**; the exact file list is in [parity-scoped-lint.log](checks/parity-scoped-lint.log). All 19 warnings are existing `@next/next/no-img-element` diagnostics. Linting current and correction-start HEAD contents of every warning-bearing changed file confirms identical warning counts and messages; `StockMovementHistory.tsx` has zero diagnostics in both. See [parity-scoped-warning-comparison.json](checks/parity-scoped-warning-comparison.json). The final scope also includes newly edited `Customers.tsx` (four inherited image warnings) and `ItemMasterV2.tsx` (one inherited image warning); both counts match correction-start HEAD exactly, accounting for the increase from the earlier scoped count of 14 to the final 19.

No new lint warnings remain. Full lint continues to fail on the two demonstrated baseline errors; it is not reported as passing.

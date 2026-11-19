# Workflow corrections — implementation checkpoint

This is **not completion of the 27-finding request** and is not a production-readiness or exact-parity certification. See [the finding matrix](CORRECTION_MATRIX.md) for independent implementation, functional and visual statuses. Unfinished implementation is not labelled an external dependency.

## Scope and branch

- Baseline: `b620d0fcb6971db0ded65dc2ee040ddb1882990b`, verified against GitHub main when this work started.
- Branch: `codex/approved-workflow-corrections` in the isolated `/private/tmp/threadflo-implementation-package` worktree.
- The original checkout's unrelated changes were not edited, discarded, staged or committed.
- No GitHub push, production deployment, hosted migration, live customer transaction, real-document model request, money transfer or physical print was performed.
- The handoff identifies the tested commit; use that commit, not the moving branch name, to reproduce the checkpoint.

## Implemented slices

- Version-3 Purchase read-only document preview before final confirmation; compact item-first review, optional notes and persisted physical colour/size allocations; grouped recorded actions and a separate full-screen original viewer; original-value return review before confirmation.
- Sales invoice-review boundary, compact issued invoice and persistent share action; dedicated draft-management API/page; customer profile edits and append-only notes; catalogue display-code guard, reaction/quantity cards and quantity-based cart summary.
- Saved Sales Order → explicit Production planning review and an authoritative revision-linked plan command. Existing orders open details before deliberate editing. Per-item/unit job cards and Source/Edit receive controls.
- One physical received output may retain multiple source-order relationships with unresolved allocation. No automatic attribution/cost split is invented.
- Prospective saved transfer → dispatch/in transit → partial/final arrival, using the existing physical-stock commit boundary. Holds, reservations, valuations and permanent barcodes are retained. Historical immediate moves remain completed moves.
- Independent employee records (no login/access grant), godown descriptive create/edit, persisted supplier/worker detail fields, actual Bridge state/handoff, minimal Items/zero-stock creation, editable creation code, group-specific versioned code formats including size, and current/retained-alias lookup.
- Retained prior explicit requests: employee/business-scoped last-screen restoration and front-page multi-item transfer selection.

## Not finished

The following remain implementation work, not requests for another business approval:

1. S-01 advances and their invoice allocation, actual purchased/manufactured item matching, partial fulfilment/invoicing and the complete approved Sales Order form/details.
2. S-03 initial Return/Adjust branching and a genuine no-stock amount-only correction with the correct accounting/settlement semantics. The existing owner-held physical return policy remains intact.
3. M-04 complete customer/supplier account projections, payments/credits/refunds/due dates and source-linked account navigation. Existing generic contact summaries are not the requested account ledger.
4. M-03 shared customer identity between More and Sales; More still has legacy external-party customers. Address/tax and all approved master detail states need completion.
5. PR-01 compact Job Issue/picker redesign; PR-03 complete detail-to-WIP/history journeys; normal-entry PR-06 worker-directory versus Jobs-card hierarchy.
6. S-02 Checkout composition and Invoice/Sales Order choice; full S-05 multi-variant catalogue presentation; exact Purchase expanded edits/saved-master picker and remaining screen/sheet parity.
7. Remaining per-finding browser, connected integration, permission/recovery, keyboard and visual acceptance listed in the matrix. No all-630-state claim is made.

## Migration requirements

Apply only through the normal reviewed migration process after baseline 092. None have been applied to hosted Supabase.

| Migration | Purpose |
|---|---|
| 093 | Saved-demand Production planning, immutable source snapshots and replay |
| 094 | Independent employees; godown note/revision |
| 095 | Scoped draft rename/discard/restore and legacy discard spelling repair |
| 096 | Customer profile CAS edits and append-only notes |
| 097 | Persisted prospective transfer lifecycle around the existing stock transaction |
| 098 | Descriptive, zero-stock master creation with editable business code and uniqueness guards |
| 099 | Group-specific future code formats, immutable versions and exact retained-alias lookup |
| 100 | Physical receipt size metadata alongside existing colour/location partitions |

The code-history and employee tables use service-only writes. New functions preserve role/group/entity checks. Anchor-based migration extensions deliberately fail if their expected predecessor is missing; do not bypass those guards. Existing products, codes, aliases and barcodes are not backfilled or rewritten.

## Verification environment and evidence

- Node/Next development test server: `http://localhost:3184`, credential-free `npm run dev:test`; fictional data and blocked external requests in browser fixtures.
- Browser plugin not available. Regular Playwright Chromium was used with the repository's installed browser cache. Browser/API-contract tests are **mocked HTTP**, not evidence of hosted persistence or real authentication.
- PGlite tests execute real SQL and domain effects for the new migration boundaries, roles/scopes, CAS/replay, stock conservation, physical size and one-record shared outputs.
- Existing Production and sharing services were additionally exercised against a private loopback PostgreSQL 17 cluster on port 55439, using disposable `threadflo_production_isolated_*` databases. This is not a hosted JWT/Supabase integration test.
- Actual operational 390 × 844 screenshots were manually inspected against relevant canonical frames. Found and corrected the inherited short Purchase header/global nav, More/Sales native-dialog sizing, Items border/scan composition and Production task-title cascade. This remains a partial comparison, not exact parity approval.
- Prototype-only status chrome is excluded. Fixture names/photographs/amounts are not production data. See `screenshots/` for selected actual app images and the matrix for missing comparisons.

### Checks

Passing before final build check: TypeScript; new workflow SQL suites; receipt-partition/size suite; existing retail suites; Production service regression; Production response/planning suites including shared-output replay; sharing integration; navigation tests; package tests; package browser tests; Purchase browser preview/label replay; new master/code/employee/return/transfer/planning browser contracts.

Repository-wide `npm run lint` reports the **two existing errors in `design_handoff_purchase_invoice/support.js`** (deprecated ReactDOM render and `module` assignment), plus existing/image warnings. They are not suppressed or edited. Scoped changed-file lint and build results follow in the verification addendum.

### Verification addendum

- `NEXT_DIST_DIR=.next-corrections-build npm run build`: **passed**, including production compilation, route generation and type validation. Existing hook/image, Browserslist and Supabase Edge-runtime warnings remain. Next's build lint scope does not include the separate reference JavaScript that fails repository-wide lint.
- Explicit changed-API/component ESLint run: **passed, zero errors**, with 21 image-element warnings. No hooks-dependency warnings in the scoped new components.
- Final new browser contracts: **passed**, including an uncertain code-rule acknowledgement followed by a browser reload and retry of the same operation, plus transfer draft/dispatch/partial/final arrival and pending-demand review.
- `npm run test:production`: **passed** on `threadflo_production_isolated_corrections_20261118`, loopback PostgreSQL 17 port 55439. The initial invocation without its required isolated URL was refused, as intended by its guard; no production database was used.
- `npm run test:share`: **passed, six integration checks**, using its separate disposable sharing fixture on that private local cluster.
- Additional serialized-transfer regression: **passed** under the real immutable-piece trigger and unique live-barcode index. Dispatch/arrival/replay retain one active copy, original barcode/cost/colour and no availability while in transit.
- Standalone TypeScript and `git diff --check`: **passed**. Generated Next `next-env.d.ts`/tsconfig build-path edits are restored before commit.

Observed browser boundaries are UI → mocked HTTP request → response rendering. SQL tests exercise the separate data boundary; these facts must not be combined into a false claim that every new browser API has been tested against hosted Supabase. No uncompleted workflow is certified by these passing checks.

### Intentional compatibility choices

- Transfer selection remains inline, as explicitly requested immediately before the consolidated audit; the persisted lifecycle is prospective. Existing immediate moves are not relabelled as in transit.
- Sales follows the latest explicit consolidated context row (customer + Draft sales), superseding the older illustrative Walk-in-below-search layout.
- Optional receipt photos do not block saving; the existing retained outbox is reused. A new item never starts with stock.
- A historical Purchase without a usable original tax snapshot explicitly says its tax breakdown is unavailable. Its saved-value return is not recalculated using today's rate.
- Additional stock/pricing/sharing and global supplier/product/colour label controls remain in contextual advanced destinations, not the minimal Items listing or the primary group-rule index.

## Reproduction

Run `npm run test:workflow-corrections`, `node --import tsx scripts/purchase-partition-tests.ts`, `npm run test:retail`, `npm run test:production:planning`, `npm run test:workspace-navigation`, and `npm run test:implementation-package` from the isolated branch. Connected Production and sharing suites require their documented new disposable loopback database; never point them at an existing working database.

For browser contracts, start `PORT=3184 npm run dev:test`, set `PLAYWRIGHT_BROWSERS_PATH` to the installed local Chromium cache, then run `npm run test:workflow-corrections:browser`, `npm run test:implementation-browser`, and `RETAIL_TEST_URL=http://localhost:3184 node scripts/retail-purchase-browser-tests.cjs`.

The existing 630-state coverage manifest remains conservative: 606 mapped-but-unverified, 22 missing workflows, 2 partial workflows, one printable asset. A passing package validator does not turn those into completed states.

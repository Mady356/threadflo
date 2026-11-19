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
3. M-04 canonical account projections, source links and separate refund-payable creation/settlement are now implemented (continuations below). Amount-only correction integration remains; legacy Sales balances need reconciliation rather than guessed historical allocations.
4. M-03 More and Sales now share the actual customer identity and address/tax/type/contact form. Complete supplier/master visual acceptance and connected API verification remain; old external-party contacts are retained separately, not automatically merged.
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

## Continuation — shared customer master and source-linked accounts

The next checkpoint builds on `81c2534` on the same isolated branch; it is still not completion of all 27 findings.

### Implementation

- More → Customers reads the same `customers` identities used by Sales and Sales Orders. The shared New/Edit form persists name, optional normalized phone, Retail/Wholesale type, address, contact note and optional GSTIN/state. Sales customer creation/profile editing reuse this form. New records have zero stock and no receipts, reservations or accounting effects.
- Customer creation keeps the complete original request through interruption, refresh and subsequent temporary permission loss. Profile edits retain revision/CAS and operation replay. Older clients that omit address/tax fields cannot erase those saved fields or change old operation hashes.
- Legacy `external_parties` customer contacts remain at `/more/customers/legacy`. They are not auto-merged by name or phone: that would risk changing permanent historical references.
- New customer/supplier account routes read canonical invoices, receipts/payments, posted returns, remaining customer credit and original recorded due dates. Summary totals cover the full scoped account, not just the loaded page. Supplier credit is not automatically netted across unrelated invoices. Every displayed entry has its source invoice link. Reads work without Bridge pairing and never post a payment or move stock.
- A refund is shown as settled only by its recorded refund receipt; return-credit documents are not presented as spendable credit. Existing physical returns still record their refund in the same command. A separately retained refund-payable/settlement workflow remains S-03 work.
- Earlier Sales records without the current receipt-allocation ledger stay discoverable as linked original records. Their balances are explicitly marked as needing reconciliation and excluded from the labelled Sales workspace balance, rather than assumed paid or guessed from gross totals.
- Godown read-only details now display the persisted location note. Complete godown browser CRUD acceptance is still pending.
- Exact People back/search/chevron assets were downloaded from Figma. Customer list/New/Edit and account hierarchy use the shared Manrope/People controls; optional address/tax editing is contextual. Prototype-only device chrome is omitted. No claim is made for all master/error/permission visual states.

### Additional migrations

- `101_shared_customer_master.sql`: scoped shared directory/create command, stable creation replay, normalized-phone coordination, complete profile fields and backwards-compatible edit/note operations.
- `102_source_linked_party_accounts.sql`: indexed, read-only canonical account projection and source-linked/paged transactions, including explicit legacy-balance reconciliation state.

Neither migration has been applied to hosted Supabase. They require the preceding repository migration chain, including 096. No existing customer identity, document snapshot, barcode or stock row is backfilled/rewritten.

### Verification

- `npm run test:workflow-corrections`: passed. New 101/102 PGlite checks cover creation/edit/paging, identity/hash replay, old-client field preservation, phone collisions, scope, net invoice balance, payments/refunds, spendable versus accounting credit, supplier credit, legacy visibility, full-account totals and zero stock effects.
- `npm run test:retail`: passed, including naming, receipt/piece identities, Sales held returns and serialized Production/transfer regression.
- `npm run test:implementation-package`: passed; conservative 630-state counts remain 606 mapped/unverified, 22 missing workflows, 2 partial workflows. Route mapping was corrected for the new customer/account/profile/draft components without upgrading acceptance statuses.
- `npm run test:implementation-browser`: passed for existing Purchase/More/Receive/optional-phone Sales/Sales Order/owner-approval contracts.
- `npm run test:customer-accounts:browser`: passed on `http://localhost:3184`, Playwright Chromium, 390×844 plus 360/412/1440 overflow checks. Normal More entry, optional-phone create, cancellation/keyboard focus, interrupted acknowledgement → refresh → temporary 403 → identical retry, shared edit → reload, search/back, account source links, legacy warning and failed account read all pass. No runtime/console errors; expected synthetic 403/503 responses are excluded. All visible People assets are non-empty and rendered at their exact 20px root geometry; primary colour is asserted as `#8b9ec4`.
- New customer/account screenshots were manually inspected against 12347/12814/23812/24143/23982. The mismatched old 21px back icon and animated/pale primary colour were corrected. These are selected populated states, not every required state.
- `NEXT_DIST_DIR=.next-corrections-build npm run build`: passed. Standalone TypeScript and scoped changed-file lint passed (image-element warnings only). Repository-wide lint still has the same two pre-existing errors in `design_handoff_purchase_invoice/support.js`, now 118 warnings total; none were suppressed.
- Browser HTTP is mocked with fictional records and blocked external traffic. PGlite exercises real SQL separately. Hosted JWT/RLS/PostgREST end-to-end verification is not claimed.
- Notion access was rechecked after its connector appeared: HQ fetch returned 404/not shared and search returned no HQ result. No newer HQ decision was verified and no Notion write was made.

No push, deployment, hosted migration, real customer transaction, money movement or physical printing was performed. Continue with S-01/S-03 financial workflows and the remaining approved compositions in the matrix.

## Reproduction

Run `npm run test:workflow-corrections`, `node --import tsx scripts/purchase-partition-tests.ts`, `npm run test:retail`, `npm run test:production:planning`, `npm run test:workspace-navigation`, and `npm run test:implementation-package` from the isolated branch. Connected Production and sharing suites require their documented new disposable loopback database; never point them at an existing working database.

For browser contracts, start `PORT=3184 npm run dev:test`, set `PLAYWRIGHT_BROWSERS_PATH` to the installed local Chromium cache, then run `npm run test:workflow-corrections:browser`, `npm run test:implementation-browser`, and `RETAIL_TEST_URL=http://localhost:3184 node scripts/retail-purchase-browser-tests.cjs`.

The existing 630-state coverage manifest remains conservative: 606 mapped-but-unverified, 22 missing workflows, 2 partial workflows, one printable asset. A passing package validator does not turn those into completed states.

## Continuation — deferred refunds and reachable physical-return credit

This continuation completes another bounded part of S-03/M-04, **not** all Return/Adjust branches or all 27 findings.

- Physical returns now have an explicit settlement review before commitment. The approved Refund/Credit/Exchange choices are reachable; Credit uses the existing actual customer-linked spendable-credit ledger rather than the former blocked “Credit note” option. Existing unpaid-balance adjustment and legacy exchange behavior remain, without claiming their full new prototype presentation.
- A new versioned Refund return creates a payable, not an already-paid refund receipt. Migration **103_deferred_sales_refunds.sql** is required after 101/102 and the existing reviewed-GST/owner/custody chain. The server checks ledger version before calling the physical-return command: an older RPC would otherwise ignore the new flag and falsely record an inline paid refund. Missing migration fails closed; other Sales reads do not depend on 103.
- `/sales/refunds?visit=…` shows original-invoice linkage, actual refund methods/references, remaining due and separate manager-authorised payment recording. Partial and up-to-four-method split payments create actual receipts and accounting rows once. They do not execute a stock-return branch, change the issued invoice or count its credit again. The current Bridge refund trigger receives the actual method/date from each child event; hosted Bridge delivery is not certified by these tests.
- Customer accounts show paged refund-payable links with return navigation. Full-account due totals are independent of history pagination. Historical unversioned refunds retain their original recorded-paid state; no cash or stock backfill is inferred.
- Payment requests are retained before sending, scoped to business/user/source/payable. Lost responses, refresh, temporary 403 and a payable reaching zero do not erase their operation identity. An exact retry returns the original receipt IDs. A new edit is offered only after an explicit server rejection establishes that that request was not committed. Old single-return device recovery is copied to its source-scoped key before the old key is removed.
- Failed device retention prevents a POST; corrupt or conflicting retained return data blocks creating a fresh return rather than overwriting an uncertain request. A linked source invoice loads through its independently scoped Sales API without waiting for the unrelated full operational snapshot.
- Original return amounts retain the separate reviewed cumulative-paise and legacy allocation branches. Damaged/unsaleable stock still needs owner approval before availability; refund payments never release held stock.

### Verified boundaries

- `npm run test:sales-refunds`: real PostgreSQL-WASM SQL; installs 103 after 087/090/091, exercises a pre-existing issued invoice, prospective payable/no paid receipt, spendable store credit, partial/split/full settlement and exact replay, stale revision, altered payload, unsupported version, date/role/entity/amount fences, account projections and unchanged stock/movements/issued document. Also tests the server's missing-ledger fail-closed gate. This is not a hosted JWT/API test or every modern-tax/refund combination.
- `npm run test:sales-refunds:browser`: credential-free local Next server at `http://localhost:3184`, fictional API fixtures, external requests blocked. Operational invoice Return → review/cancel → Credit review → Refund confirmation → payable → partial payment → lost acknowledgement/refresh/403/original retry → split final payment → lost acknowledgement at zero due → exact recovery passes. Failed ledger loads hide unconfirmed balances; 360/390/412/1440 overflow checks pass. No app runtime/console errors beyond expected synthetic HTTP failures.
- Regressions: workflow corrections, retail, implementation-package, reviewed-GST, customer/account browser, workflow browser and implementation browser pass. Scoped lint/type/build results are recorded at handoff; existing reference-file repository lint failures are unchanged.
- Manual screenshot comparison: Figma 2188:25207, 2197:13256, 2188:29889 and 2188:12513; exact approved 20px Close and 21px Back assets (reused Back verified byte-identical). Compact settlement controls and credit footer cascade were corrected after rendered inspection. Prototype-only device chrome is omitted. Live data replaces sample references; until an actual numbered return document exists, the form truthfully labels its source “Return · [issued invoice]” rather than inventing an SR number. Expanded amount/method/reference/split/date inputs are functional extensions of the approved editable payment controls, not all-state pixel certification.

### Still implementation work

The initial Return/Adjust chooser and no-stock amount-only correction are not implemented by 103. They require their own immutable credit/debit documents, original tax entitlement, cumulative adjustment/return limits and settlement integration; no physical return quantity is fabricated to simulate them. Exact physical-selection and new exchange/credit-redemption journeys also remain, including composite settlement of a return that spans both paid and unpaid value; existing per-outcome paid/unpaid caps are retained here. No new external blocker has been established. No hosted migration, deployment or push was performed.

Final continuation checks: production build, standalone TypeScript and changed-file lint pass (static SVG `<img>` advisories only). Repository-wide lint still has the same two reference-file errors in `design_handoff_purchase_invoice/support.js`, with 123 warnings. No lint rule is suppressed. Selected fictional screenshots are committed alongside the matrix; raw customer evidence and credentials are not included. The local test server is stopped and generated Next config-path edits restored before commit.

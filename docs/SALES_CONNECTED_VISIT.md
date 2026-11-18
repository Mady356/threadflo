# Sales: connected visit implementation and continuation

Reference: the supplied 14-page `Sales Wireframes.pdf` and its implementation brief. Branch: `codex/sales-connected-visit`. No hosted migration, deployment, real payment, message, commit or push performed. Existing uncommitted Production work was preserved.

## Page/action matrix

| Reference | Implemented surface | Persisted operation |
| --- | --- | --- |
| 1–2 Sales home | Compact New sale / Return row, unchanged 1.2:1 footprint, search, status counts, paginated confirmed visits | Authorized visit reads; original legacy records retain `/r/:id` links |
| 3 Unfinished visits | Resume strip, more-visits sheet, scoped local-only drafts | Existing draft identity, no new invoice |
| 4 Catalogue | Shared visit, two-column catalogue, Add/Like/Pass and optional reason, existing scanner | Autosaved visit; reactions independent of basket |
| 5 Visit context | Optional occasion, buying-for and note; staged Save/cancel | Context does not rewrite catalogue filters; no demographic gate |
| 6 Bill | Shared basket, line editor, charges and tax disclosure | Draft changes only; line Done applies staged edits |
| 7 Confirmation | Payment allocation, cash change, explicit consequences preview | Atomic confirmation/stock/receipts/handover; remains on sale |
| 8 Item work | Work type, instructions, measurements, due date, private reference | One linked Production draft on confirmation, retained stock reserved |
| 9 Partial checkout | Identified customer/manager rules, split receipts, current-sale balance separate | Existing receipt allocation, no automatic older-debt allocation |
| 10 Confirmed sale | Sale/Paid/Handed over, readiness and exact Production link, receipt/activity history | Issued values remain read-only |
| 11 Collection | Select currently ready, partial quantity, payment-first detour preserves selection | Only explicit handover; money unchanged |
| 12 Return picker | Authorized search, Last 30 days/Any time | Search filter, not eligibility policy |
| 13 Return review | Original quantities/value, condition separate from disposition, receiving location, manager refund record | Append return; hold stock is not saleable; credit-note issuance explicitly unavailable |
| 14 Exchange | Original return context plus normal replacement catalogue/bill; Back preserves basket | One atomic linked return + credit allocation + replacement + receipt + handover |

The basket badge counts **lines**, not physical pieces; each line exposes its quantity/unit. Handed-over summary also counts fully fulfilled lines. No automatic delivery-provider integration or proof of delivery is claimed.

## Files and schema

- `components/threadflo/sales/`: home/workspace/catalogue/bill/return/customer/recovery updates; new `VisitContextEditor` and `SalesCollection`; scoped mobile CSS.
- `lib/threadflo/sales-visit.ts`: optional context, return/exchange linkage, reviewed financial calculations.
- `lib/server/sales-workspace.ts`: authorization, master pricing, reference ownership, Production readiness, atomic-exchange preparation.
- `app/api/sales/{visits,customers,media}`: durable records, private attachment route and recovery reads.
- `lib/server/sales-{database,local-snapshot}.ts`: explicitly enabled, non-production, loopback-only test adapter. The operational-query route uses it only when enabled.
- Production bridge in `lib/production/workspace.ts` and `lib/server/production-workspace.ts`: allocated stock remains customer-reserved after acceptance; linked work cannot replace allocation identity or abandon it through discard.
- **New migration `034_sales_connected_visit.sql`**, requires existing Sales migration 027 and Production migration 033 (and their predecessors). Adds payload-bound event results, line→Production link and replaces the service-role transaction function. No historical stock replay/backfill. Applies successfully twice locally.
- Tests: `scripts/sales-connected-tests.ts`, updated optional-context assertion in `scripts/sales-workspace-tests.ts`, `e2e/sales-connected.spec.ts`; npm scripts `test:sales:connected`, `test:sales:legacy`, `test:sales:e2e`.

## Verification actually performed

New isolated PostgreSQL database: `threadflo_sales_20261001`, loopback port 55439. No existing user database was reset. Its operational predecessor chain was bootstrapped using `scripts/production-local-db.ts`; this is not evidence of every unrelated vector/AI migration being applied.

```sh
THREADFLO_SALES_TEST_DATABASE_URL=postgresql://127.0.0.1:55439/threadflo_sales_20261001 npm run test:sales:connected
npm run test:sales:legacy
node --import tsx scripts/voucher-calculation-tests.ts
npm run test:inventory
npm run test:ops-security
npx tsc --noEmit
npx eslint components/threadflo/sales lib/server/sales-workspace.ts lib/server/sales-database.ts lib/server/sales-local-snapshot.ts app/api/sales e2e/sales-connected.spec.ts scripts/sales-connected-tests.ts
NEXT_PUBLIC_SUPABASE_URL='' NEXT_PUBLIC_SUPABASE_ANON_KEY='' SUPABASE_SERVICE_ROLE_KEY='' NEXT_DIST_DIR=.next-sales-build npm run build
```

Passed local database cases: ₹8,150 paid counter sale/no work; ₹9,300 sale/₹7,000 cash with one actual Production draft→issue→receipt→readiness→collection and separate ₹2,300 payment; no customer allocation becomes freely available; anonymous likes-only/no-purchase; duplicate/changed-payload confirmation; original-value held refund; ₹6,900 fully settled original→₹12,400 replacement with ₹5,500 receipt; equal/cheaper exchange with explicit residual credit or staff-recorded refund; unpaid-original rejection; stockout rollback; concurrent last-piece sales, partial handovers and competing returns; cross-business and revoked-location denial.

Existing Production regression suite also passed against its pre-existing isolated fixture database `threadflo_production_20260930`, including custody/rework/concurrency. Inventory/security/voucher regressions passed. `tsx` CLI initially hit a sandbox IPC restriction for voucher tests; `node --import tsx` ran that same suite successfully. Typecheck, scoped lint and optimized build passed; build retains pre-existing React-hook/image warnings. Repository-wide lint has the previously recorded unrelated errors in `design_handoff_purchase_invoice/support.js`; not suppressed.

Browser server: `127.0.0.1:3125`, empty hosted Supabase settings, `NEXT_PUBLIC_OPERATIONAL_BACKEND=supabase`, `THREADFLO_SALES_TEST_DATABASE_URL` as above and fictional `THREADFLO_SALES_TEST_TOKEN=isolated-sales-ui-20261001`. The server refuses this adapter in production or with a non-loopback/different database name.

```sh
PLAYWRIGHT_SKIP_WEBSERVER=1 PLAYWRIGHT_BASE_URL=http://127.0.0.1:3125 THREADFLO_SALES_TEST_TOKEN=isolated-sales-ui-20261001 npm run test:sales:e2e -- --timeout=120000
```

Browser verification uses real local API/database persistence. Only fault injection is the intentionally lost **response after a confirmed POST commits**; the resulting status check recovers the same sale. This exposed and fixed an in-flight/recovery-button race. 360/390px and desktop home checks enforce Return's unchanged footprint and no horizontal overflow. Core context→catalogue→bill→confirmation→reload passed. The expanded collection selection, return picker/review and original→replacement→original→same replacement basket browser flow also passed. Reference ownership and the Sales→Production private reference handoff passed the local integration suite; hosted file delivery remains unverified.

Screenshots are local QA artifacts: `/private/tmp/sales-home-{360,390,1440}.png`, `sales-visit-context-390.png`, `sales-catalogue-390.png`, `sales-bill-390.png`, `sales-payment-390.png`, `sales-confirmed-390.png`, `sales-collection-390.png`, `sales-return-picker-390.png`, `sales-return-review-390.png`, `sales-exchange-390.png`. Fictional fixture products intentionally use honest missing-photo placeholders. These are not a claim of pixel-perfect sign-off on every reference page.

## Explicit limitations and remaining approval

1. **Unpaid-original exchange allocation:** no established policy was found for converting return value while preserving original unpaid liability. The transaction rejects this case without effects. Specify debt-offset versus transferable-credit rules before enabling it.
2. **Credit note:** the existing spendable store-credit mechanism is not a credit-document issuance service. Credit note is visibly unavailable rather than silently issuing store credit. Requires the approved document/accounting integration.
3. **Service/custom refunds:** charged alteration/service lines and custom returns require an established refundable-component policy; they are rejected rather than guessed. Staff-issued refunds are records, never provider transfers.
4. Implementation/verification remaining, **not policy questions**: exhaustive all-14-state visual sign-off, native keyboard/hardware camera/scanner validation, historical-draft copy/requote coverage, cancellation of uncollected issued lines, deeper concurrent price-master-change/legacy direct-write auditing, private hosted media and full JWT/RLS testing. Home pagination currently loads authorized records in batches before filtering; a query/index optimization remains for large histories. Local tests do not prove provider partial-failure recovery because no external provider is invoked.
5. Hosted validation requires an explicitly approved **non-production** project. Proposed operations: inspect applied migrations; apply unapplied 033/034 only after compatibility review; create isolated fictional tenant/customer/products; run the above sale/work/payment/collection/return/exchange and cross-tenant tests; verify private Storage authorization; inspect accounting records. Do not infer the linked project is staging. No remote project has been approved, so none is named as a deployment target.

Before rollout, finish the remaining acceptance coverage and obtain policy/hosted approval. Do not claim live payments, messages, real-camera success or deployment from these local results.

## Reviewed HSN and GST

See [Reviewed GST and invoice rollout](REVIEWED_GST.md) for Item Master approvals, source-invoice comparison, immutable Sales tax snapshots and release gates.

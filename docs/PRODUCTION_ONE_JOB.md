# Production: one evolving job

Implementation branch: `codex/production-one-job`. Reference: the revised **15-page** “Threadflo Production Wireframes (1).pdf”. No remote migration, hosted operational write, deployment, commit or push was performed for this task.

## Architecture and changed files

- `components/threadflo/production/ProductionWorkspace.tsx`, `ProductionEditors.tsx`, `useProduction.ts`, `production.css`: overview, persistent draft/job, contextual sheets, exact-stock transfer, recovery.
- `app/production/{page,job-issue/page,job-receive/page,godown-transfer/page}.tsx`: common workspace entry points; existing global navigation retained.
- `components/master/InventoryMasterWorkspace.tsx`: selected inventory opens the same draft with exact stock IDs.
- `lib/production/workspace.ts`: typed domain effects; issue, batch receipt, held acceptance, rework, cumulative reconciliation, rates, payment allocation, transfer.
- `lib/server/production-workspace.ts`, `app/api/production/workspace/route.ts`: authenticated branch/operation authorization, current-state validation, transactional commit and operation lookup.
- `app/api/production/media/route.ts`: private, bounded, signature-validated references served through branch-authorized access.
- `app/print/production/[id]/page.tsx`: persisted issues, receipts, reconciliation and transfer print/browser-PDF views; no substitute/sample documents.
- `app/api/operational/query/route.ts`: compatibility snapshot protection for new private jobs, payments and references.
- `lib/server/operational/mutations.ts`: pooled legacy transfers direct managed Production stock to identity-aware Move stock.
- `supabase/migrations/033_production_workspace.sql`: additive schema and commit boundary. Existing applied migrations unchanged.
- `scripts/production-local-db.ts`, `scripts/production-workspace-tests.ts`, `e2e/production-workspace.spec.ts`: isolated persistence/bootstrap and regression checks.

## Page/action completion matrix

All mutations below use POST `/api/production/workspace` and the transactional `commit_production_workspace` RPC; reads/status use authenticated GET. Browser checks use the real local API and PostgreSQL, not success-response mocks.

| PDF | UI / operation | Persistence and verification | Status / limits |
| --- | --- | --- | --- |
| 1 | Overview, draft strip, search, filters, Receive, Move | Authorized jobs/stock; browser search, loading, empty and responsive checks | Implemented; pagination is client-side over authorized results, not a scalable server cursor |
| 2 | Empty editable draft, source/materials/output/instructions/rate/date | `save`, `discard`; autosave/reload browser check | Implemented; not a complete offline draft editor |
| 3 | Worker search / Create and select | Existing `external_parties`; deduplicated `worker` action | Implemented and browser tested; recent job workers are ranked/labeled |
| 4 | Same job after issue | Existing job, issue slip, inventory units/movements | Implemented; exact-stock issue tested locally |
| 5 | Receive picker / exact-job Receive | Same ReceiptEditor | Both entry points browser tested; job-slip camera decoding not added |
| 6 | Ordinary blank-batch receipt / Fill remaining | `receive`, existing receive record + accepted stock | Implemented; physical receipt does not require rate or payment |
| 7 | Mixed receipt, holds, Hold all / clear holds | Line-level quality and exact custody | Implemented; backend partial/held and browser controls tested |
| 8 | Partial job, outstanding and held review | Persisted original output counters + current held cohorts | Implemented; no cumulative receipt resubmission |
| 9 | Accept / rework / physical loss review | `accept`, `rework`, `rework_return`; `qc_records` loss review | Acceptance/rework tested; actual loss write-off blocked pending policy below |
| 10 | All originals returned, held remains | Held-only primary action; no false completion | Implemented and browser captured |
| 11 | Production complete, payment outstanding | Accepted-basis agreement + separate existing accounting payment | Implemented; simplified explicit fixture verified; payments are staff-recorded, not bank transfers |
| 12 | Different output, eligible next step | Existing stock IDs, condition/reservation filters, linked draft | Implemented; 9 accepted / 1 reserved / 8 eligible tested; no implicit issue |
| 13 | Cumulative material reconciliation | Validated deltas in original units; existing movements | Implemented; unchanged reopen produces no second stock return |
| 14 | Independent condition-preserving move | Locked exact inventory identities, durable operation/result | Implemented with searchable branch-grouped locations; concurrency and held destination tested; camera entry remains follow-up UI work |
| 15 | Loading/no-match/failure/uncertain/conflict | Frozen request + stable operation ID + durable status lookup | Lost-response and offline browser checks pass; manual mobile keyboard and all conflict-layout variants not fully signed off |

## Domain decisions

Create once; every subsequent event revises the same job. Autosave has no stock/charge effect. Repeating setup resets dates, agreements, receipts and payments; stock is revalidated. Additional issues append real issue history. Instructions and due-date revisions preserve previous values in events.

Same-item receipts relocate existing worker-custody identities. Held acceptance moves an existing held cohort; it does not receive a twenty-first item. Rework records its recipient, instructions, issue/return records and original output identity. It does not automatically add original returned quantity or a second work charge. Depleted source rows are archived; actual positive held/rework stock determines outstanding exceptions.

Transformation output is expected, not inventory, until physically received. Materials are reported separately in original units. Used/unused/scrap are cumulative totals; only nonnegative deltas post. Unused returns become available, scrap stays non-saleable at its explicit location, used material becomes consumed custody. No automatic yield or negative “correction” is inferred. Lowering posted totals requires an authorized correction rather than replaying a negative movement.

The explicit fixture agreement is ₹250 per accepted piece, due on acceptance, no taxes/adjustments. It progresses ₹3,000 → ₹4,000 → ₹4,750 → ₹5,000. An independent ₹2,000 allocation leaves ₹3,000 due and quantities unchanged. Unknown rate remains “To agree”. Approval/completion terms do not pretend money is immediately due. Recognized/paid amounts cannot be silently repriced. Payment accounting is flagged `needs_review`, not automatically tax/export ready.

Move stock is a completed physical move, not transit or production receipt. It retains condition, metadata, lot/component/barcode, reservation and valuation, splitting exact source rows. Quantities are never clamped. Job revision plus sorted stock locks and typed before-state comparisons protect concurrent quantity, condition, identity and valuation changes. Durable operation IDs reject changed payloads and return the committed original result on retry.

## Genuine policy/integration blockers

1. **Loss disposition:** no established approval/valuation/write-off policy was found. The manager can submit a real loss review with evidence; stock, payments and completion are deliberately unchanged. Required decision: approver, valuation/accounting treatment, and whether/when the worker owes compensation. A question was sent to the user. This is not implemented as a fake successful write-off.
2. **Sales alterations (superseded by the Sales follow-up):** migration 034 and the connected Sales workspace now create exact reserved customer allocations and one linked Production draft. Linked issue/receipt preserves allocation; Sales collection is independent of readiness and money. See `docs/SALES_CONNECTED_VISIT.md` for local evidence and remaining hosted validation. This supersedes the initial bridge rejection; no historical allocation is fabricated.
3. **Commercial adjustments/tax:** no general worker-liability/withholding policy or existing complete allocation UI was available to reuse. The implemented job-specific manual payment persists in existing accounting with review required. Advances, disputed amounts, extra-charge adjustments and tax-approved export need separately established rules/services.

Other unfinished implementation/verification, **not policy blockers**: exhaustive 15-page/device visual sign-off; hardware scanner and job-slip decoding; complete browser-history/offline-draft protection before autosave starts; hosted JWT/RLS/Storage verification and full-schema compatibility including unrelated vector extensions. Existing legacy pooled transfer preflight rejects managed Production stock, but broader legacy direct-write concurrency deserves a separate compatibility audit before rollout.

## Schema and security

Migration 033 adds JSON workspace/revision/entity to existing jobs and line-level quantities to existing slips/receipts. Mixed-unit aggregate quantity is NULL rather than a fabricated sum. Unknown rates remain nullable. Inventory movement quantity becomes numeric to support metres; no stock-history replay/backfill occurs. The existing status view is replaced in place to remove an unnecessary dependency before altering quantity.

The transaction commits job, stock, movement, event, issue/receipt/payment/review and idempotency result together. The RPC is service-role only. New workspace financial/reference data is hidden from direct authenticated legacy reads; relevant views use invoker security. The API independently authorizes branch and action, including destination locations and operation-history results. The new `threadflo-production-private` bucket is private and references are proxied only after authorization.

Local adapter is non-production, explicit-env, loopback-only, and requires a separate test header. It is not the hosted implementation and is not evidence of hosted Supabase authorization testing. Local media bytes live only in the isolated fixture database; hosted implementation uses private Storage.

## Verification actually performed

- Real PostgreSQL fixtures: A partial receipts/charges/payment; B rework/stale resolution; C decimal/mixed units/reservation/reconciliation; D moves; E concurrent receipts/accept-rework/transfers, duplicate replay, changed payload rejection, lost-response lookup, role/branch/cross-tenant denials; additional issue and loss review. Passed.
- Restricted roles are passed through the real server authorization service; direct authenticated RPC permission is checked. This is **not** a hosted JWT session test.
- Playwright: real API/database-backed worker creation, autosave/reload, both receipt entry points, quality shortcuts, reconciliation, held-only review, move rejection, mobile/desktop overflow, runtime-error checks. Passed. Fault injection only drops the response **after the real POST commits**, and separately sets browser offline before sending. Both recovery paths passed.
- Typecheck and scoped ESLint passed. Production build passed with pre-existing warnings.
- Existing inventory, operational-security and voucher-calculation regressions passed.
- Repository-wide lint still has two pre-existing errors in `design_handoff_purchase_invoice/support.js` (deprecated ReactDOM render and `module` assignment). Not suppressed or edited.
- A new empty local database successfully applied the full **operational predecessor chain** (001–015, 019, 026–028, 033). This is not the entire migration tree: unrelated vector/model migrations require additional extensions.

## Visual evidence and fidelity ledger

Actual screenshots are generated under `/private/tmp/production-*.png`: overview (360/390/1440), draft, worker, picker, issued, ordinary/mixed receipt, partial, held-only/review, completed, transformation, materials, move, loading, empty/no-match, uncertain and not-sent. The expanded suite adds some of these states; use the latest successful test run as authority.

Inspected reference pages and rendered overview, receipts, held-only, reconciliation and recovery screenshots. Warm off-white/navy, serif hierarchy, unchanged global navigation and stable job layout are retained. Fixed search double borders, multi-unit label alignment, Move button wrapping and long-reference header overflow. Honest missing thumbnails replace sketch boxes. Documents use printable HTML/browser PDF rather than introducing a separate generator. No 10/10 or exhaustive device-fidelity claim: short native-keyboard layouts and all fifteen state combinations still need manual sign-off.

The isolated server may display the inherited Shell environment badge “Staging database”; its Supabase URL/key variables were explicitly blank and Production used only loopback PostgreSQL. The badge is not evidence of any staging connection.

## Local runbook

Prerequisites: Node/dependencies, PostgreSQL 17, Playwright Chromium, an **empty disposable database**, and local platform roles `anon`, `authenticated`, `service_role` (service role needs BYPASSRLS). Never point these scripts at an existing database containing work. Bootstrap refuses a nonempty public schema. Fixture runner additionally requires the exact database name below.

```sh
# Create a NEW database on an isolated loopback cluster first. Do not reset an existing one.
export THREADFLO_PRODUCTION_TEST_DATABASE_URL=postgresql://127.0.0.1:55439/threadflo_production_20260930
node --import tsx scripts/production-local-db.ts
npm run test:production

# Use a locally chosen test token in both server and browser commands.
NEXT_PUBLIC_SUPABASE_URL='' NEXT_PUBLIC_SUPABASE_ANON_KEY='' SUPABASE_SERVICE_ROLE_KEY='' \
NEXT_PUBLIC_SATVASEEKR_APP_ENV=local THREADFLO_PRODUCTION_TEST_TOKEN=YOUR_LOCAL_TEST_TOKEN \
NEXT_DIST_DIR=.next-production-check npm run dev -- --hostname 127.0.0.1 --port 3124

PLAYWRIGHT_SKIP_WEBSERVER=1 PLAYWRIGHT_BASE_URL=http://127.0.0.1:3124 \
THREADFLO_PRODUCTION_TEST_TOKEN=YOUR_LOCAL_TEST_TOKEN npm run test:production:e2e
```

For an already bootstrapped isolated fixture database, skip bootstrap and run tests. Tests reapply **only the new migration** locally and append fictional fixtures; they do not erase previous data. Preview is `/production`; legacy issue/receive/move routes open its corresponding entry context.

Before any hosted validation: obtain approval for the exact non-production project reference, inspect its migration history and extensions read-only, review migration 033 and private bucket/RLS changes, then propose fictional users/branches/stock, private uploads, concurrency/payment tests and cleanup scope. No target has been approved for this task. Do not deploy or run remote migrations based on this document alone.

# Consolidated Production implementation — working checklist

Latest continuation: [tested Production integration checkpoint](production-completion-checkpoint-2026-11-24.md).
The notes below remain historical baseline evidence. They are not a current
claim that the subsequently implemented transfer, planning or record controls
are absent; see the continuation and per-frame matrix for exact current scope.

Branch: `codex/production-consolidated-figma`.
Base: `8a84da0cf467e9940937805f78420a1aab0f3da0`.
Contract: user-supplied “Threadflo Production — Strict Frontend Implementation”.
Canonical Figma section: `ecM1Kq4dgHe4s4uuesqtK7`, `2435:4387`.
P00 (`2435:7148`) and scenario selectors are navigation aids, not app screens.

## Status — NOT a completed frontend redesign

The backend extension was explicitly approved by the user on 21 November 2026.
This checkpoint implements and tests transaction contracts and the opt-in
incremental receiving UI. Four fictional-HTTP browser scenarios and initial
side-by-side screenshots are captured. None of the 63 app frames is accepted as
exact parity yet; the complete Production redesign is still unfinished.
No hosted migration, main merge or deployment is authorized by this checkpoint.
Notion HQ returned `object_not_found`; additional workstream decisions could not
be verified. The attached brief and consolidated Figma remain the source here.

## Implemented backend contracts

- New issues may opt into `receiptWorkflowVersion: 2`, grouped/incremental
  reconciliation. Existing issues cannot switch contracts. Newly created issues
  opt in; persisted historical drafts/issues keep their original contract.
- Incremental receipts explicitly record Used and Came back. They retain the
  rest in worker custody. A positive material-only return creates no output.
- Full unused return closes the issue, not its linked manufacturing demand.
  A manufacturing issue can also close with less output than its entire plan.
- Each returned material/output may have multiple exact location allocations.
  All locations must be in the same authorized store; allocation totals must
  exactly equal the quantity received. Original returns retain identity.
- Actual finished pieces receive unique permanent UF identities. Output requires
  an exact planned item, an Item Master variant, explicit used source material,
  and preserved source/customer revision metadata. No stock is made on planning.
- Plan-row locks and cross-issue bounds reject over-fulfilment, including inside
  atomic multi-issue receipt batches. Unmapped historical output is not guessed.
- Line planning supports partial quantities and conservative compatible batches
  (same explicit variant/reference, or same name without a reference, plus unit).
  Customer-specific instructions/colour/revisions remain separate immutable
  source snapshots. It never changes the Sales Order or inventory.
- Needs-production data returns only remaining eligible Make demand. Existing
  invoices at first planning are excluded as a baseline; later invoicing does
  not count both a plan and its invoice twice. Old whole-order clients cannot
  create a second plan over partially planned demand.
- `receive_now` posts one verified direct transfer transaction. `dispatch` and
  partial/final `arrive` keep their existing lifecycle and immutable identities.
- `discrepancy` appends evidence without writing off goods or releasing stock.
  Unverified stock remains in transit and can be received later.
- Existing authorization, revision CAS, request hashing and authoritative replay
  remain in place. Capability checks fail closed when updates are absent.

### Operational API surfaces

- `POST /api/production/orders`: new `planLines` payload alongside existing
  stock planning and historical customer-work conversion paths.
- `POST /api/production/workspace` and `/api/production/receive-batch`: opt-in
  incremental receipt payloads (`version: 2`, explicit material quantities,
  per-line `allocations`, output `orderItemId`).
- `POST /api/production/transfers`: additional `receive_now` and `discrepancy`
  actions. The new actions are not connected to unverified UI controls yet.
- `/production`: opt-in receiving uses the consolidated task shell, exact
  retained confirmation, review/recorded states and actual linked plan lookup.
  Historical receiving stays on the original editor. Mixed-contract batches
  are explicitly rejected rather than silently applying the wrong rules.

### Local-only migration order

1. `20261122052428_production_incremental_receipts.sql`
2. `20261122052434_production_planning_allocations.sql`
3. `20261122053021_production_transfer_completion.sql`

These extend predecessors 082/083/086/093/097/104. They have been exercised on
isolated SQL fixtures, not applied to a hosted Supabase project. Full-platform
migration-chain rehearsal and operational browser/API integration remain open.

## Verification at this checkpoint

`npm run test:production:contracts` runs the actual SQL committer tests under
PGlite, not a mocked transaction implementation. The same assertions also run
against a fresh native PostgreSQL 17 fixture through the explicitly named
`THREADFLO_PRODUCTION_FIXTURE_DATABASE_URL` adapter. It refuses non-loopback,
non-fixture names and nonempty databases; it does not clear or reuse databases.

Native tests additionally demonstrate:

- Two simultaneous 7-unit plans against 10-unit demand: one commits, one fails,
  3 units remain unplanned.
- Two simultaneous 6-unit receipts against a 10-unit plan: one commits, one
  fails, no over-fulfilment. Concurrent identical retries return one snapshot.
- A failing second issue rolls back the entire multi-issue receipt batch.
- Immediate transfer, dispatch, partial/final arrival, discrepancy evidence,
  no extra movements on replay, preserved barcode/cost/reservation/hold.

Other passing regression checks: `scripts/workflow-correction-tests.ts` and
`scripts/retail-production-tests.ts` (real physical-piece trigger and unique
live-barcode constraint), `scripts/production-response-tests.ts` and
`scripts/final-redesign-tests.ts`. Type checking and targeted ESLint passed.
The optimized Next.js production build passed, with existing warnings. Full
repository `npm run lint -- --quiet` fails on two unchanged handoff-file errors
in `design_handoff_purchase_invoice/support.js`: deprecated `ReactDOM.render`
at line 198 and assignment to `module` at line 1215. They are outside this scope.
The older `test:production` suite requires its own
fully initialized isolated application database; it is not replaced by these
fixture suites and has not passed in this checkpoint.

Browser: `scripts/production-incremental-browser-tests.cjs` passed material-only,
partial-material, finished-output and multiple-issue scenarios at 390 × 844,
including reload after an unknown response and identical-request retry.
These use fictional HTTP responses, not a connected authenticated database.
Screenshots and unresolved differences are under
`docs/design-review/production-consolidated/README.md`.

## Remaining work (do not mark complete from build/test success)

- [ ] Finish and visually accept the new Job Issue/Receive contracts, including
      recovery after an unknown response, zero/one/multiple source selection,
      source-specific quantities, and Back/Cancel behavior.
- [ ] Replace the old closed-receipt UI only for newly opted-in issues; keep
      historical imported issues on their original contract.
- [ ] Connect line selection/planning to Sales Needs production. Remove unplanned
      Sales demand from the ordinary Production workspace. Current API support
      alone does not complete this workflow.
- [ ] Expose derived per-plan fulfilment and active/history classification in
      authorized read models; wire searchable records under More. A returned
      issue must never imply the whole plan was fulfilled.
- [ ] Implement immediate/dispatch transfer forms, review/result states, verified
      arrival quantities, discrepancies and immutable-request recovery UI.
- [ ] Verify private plan media/reference-design handling and customer allocation
      through the actual Sales fulfilment/invoicing workflow, not metadata alone.
- [ ] Rehearse the complete migration chain in a separate local Supabase stack.
- [ ] Run the complete application-backed Production regression suite.
- [ ] Render actual operational routes at 390 × 844 and compare each changed
      screen to its Figma frame; test populated/empty/loading/error states.
- [ ] Complete all ten journeys from the brief and attach visual/functional
      evidence before making the PR ready for review.

## Canonical frame inventory — all pending application verification

| Journey | Approved nodes (`2435:` prefix) |
| --- | --- |
| Jobs / Issue P01–P08 | 4388, 4418, 4439, 4474, 4504, 4542, 4611, 4642 |
| Receive P09–P22 | 4685, 4715, 4745, 4767, 4791, 4823, 4845, 4869, 4901, 4924, 4948, 4981, 5004, 5028 |
| Production Orders P23–P32 | 5061, 5079, 5088, 5104, 5150, 5173, 5196, 5233, 5257, 5289 |
| Transfers P33–P46 | 5323, 5351, 5380, 5404, 5425, 5454, 5478, 5499, 5528, 5549, 5578, 5599, 5628, 5661 |
| Records P47–P50 | 5682, 5690, 5698, 5706 |
| Raw material / errors P51–P54 | 5727, 5756, 5780, 5807 |
| Multiple receives P55–P57 | 5831, 5854, 5878 |
| Additional approved states P58–P63 | 7183, 7206, 7227, 7287, 7324, 7348 |

The separate earlier 27-point full-app parity checklist is not superseded or
declared complete by this Production-specific checkpoint.

# Purchase V7 and Production implementation progress

Date: 1 November 2026. Branch: `codex/design-system-foundation`.

**Partial implementation. Neither supplied brief is fully complete. Do not deploy
this branch as a completed Purchase/Production cutover.** No hosted migration,
merchant write, inference, ERP export or print dispatch was performed.

## Latest continuation checkpoint (supersedes older progress notes below)

The user has requested a redesign handoff of the currently referenced screens.
The handoff contains **20 captured prototype screens/states**, labelled P01-P09
and R01-R11, in a seven-page PDF and an original-image ZIP outside Git at
`/private/tmp/threadflo-parity/`. These are reference captures, **not** screenshots
claiming all implemented states match. Sales code remains untouched.

Functional additions in this checkpoint:

- Retail item capture now uses the light Purchase camera surface. Colour captures
  have their own outbox identity and cannot replace the main item photograph.
  Reconnect and restore preserve main and colour photos independently.
- Optional receipt colour/location partitions retain one original financial line
  and an unspecified remainder. Migration **084** validates store locations and
  quantities and uses the existing inward transaction and serialized identities.
  Both main and partition cloud photo evidence are authorised before posting.
- Purchase return has an inline original chooser and barcode narrowing. Its
  recoverable operation IDs delegate to the existing return mutation. Migration
  **085** limits stock selection to the reviewed original purchase and location,
  preserving serialized barcodes; newer receipts cannot satisfy an older return.
- Recorded purchases have connected sharing, Tally, labels, original document,
  linked masters, history and return controls. Per-line receiving places are
  retained in the recorded summary.
- Grouped Job Issues have a compact detail screen with an always-visible Receive
  action. New grouped issues opt into the new receipt style; historical jobs keep
  their previous partial/single-receipt contract.
- Grouped Job Receive records today's unchanged returns, explicit consumption,
  recoverable waste and received WIP/finished items together in the existing
  stock-CAS transaction. Migration **086** inserts actual received item masters
  atomically, after the operation replay check, not during planning or draft save.
  Untouched materials remain with the karigar. Customer-owned outputs remain
  reserved. The new workflow fails closed until its migration is installed.
- Job Receive drafts restore entered reconciliation quantities and added items
  after a reload. Private received-item photos are checked against the actual job,
  store and business before being attached to received stock.

Verification in this checkpoint:

- `scripts/purchase-partition-tests.ts`: passed actual PGlite receipt/return SQL,
  remainder, one financial line, replay, origin isolation and failure rollback.
- `scripts/production-planning-tests.ts`: passed the existing SQL committer plus
  migrations 083/086, atomic grouped receipt, new master/stock replay and partial
  custody. Historical barcode/custody-copy semantics were retained after the
  retail regression exposed a conflicting stock-identity change.
- `npm run test:retail`: all five suites passed after preserving that contract.
- TypeScript passed; targeted ESLint reported no errors and three image warnings.
- In-app browser at 1280x720 and 320x740, isolated local fixtures only: detail to
  Receive, entering Used=2, adding one finished item, reload and reopen restored
  both. Dialog scroll width equalled the 320px viewport. No console errors/warnings.
- `NEXT_DIST_DIR=.next-parity-build npm run build`: passed compilation, lint/type
  validation and route generation. Existing image/hook/Supabase Edge warnings
  remain. No hosted deployment or migration was performed.

Visual mismatch ledger from reference/rendered inspection:

| Comparison | Current finding |
|---|---|
| App container | 390px cap and mobile-width containment are in place; prototype bezel intentionally excluded |
| Job detail footer | Receive was below the fold; moved outside the scrolling body and rechecked |
| Job detail header | Replaced oversized left-aligned title/text link with compact centered title and slip icon |
| Receive hierarchy | Summary, order identity, reconciliation grid and output controls are present; field spacing/button treatment still differ |
| Recorded purchase actions | All actions are connected, but prototype grouping differs from the current grid |
| Review editors | App still uses contextual editors for some fields where the prototype expands inline |
| Production plans | Saved-plan detail and instruction/media presentation still need the approved redesign/parity pass |

Remaining gates include full visual/state parity, new instruction audio/video
upload, colour/location-specific return groups, receipt-delta adjustments, complete
API/permission/migration-chain and multi-session concurrency verification. New
schema migrations have **not** been applied to the hosted database. This branch
must not be represented as finished exact parity or production-ready yet.

## Implemented paths

### Purchase

- Minimal home with invoice/supplier search, one combined bounded worklist across
  backend Draft/Received/Posted states, a recent-original Purchase Return chooser, and a single New purchase
  dock action. The action uses the existing direct camera entry, whose upload and
  manual alternatives remain in the capture flow. Device drafts are retained.
- Search calls the existing bounded, scoped worklist service. Local drafts are
  filtered consistently. The chooser requires an explicit original receipt; it
  does not assert that a barcode identifies an invoice.
- Editable **Received** quantity is visible on each review line, prefilled from
  the invoice. Held quantities remain progressively disclosed. Recorded lines
  show received/held/outstanding without rewriting invoiced quantities.
- Confirm Receipt is the physical confirmation control; Share is the primary
  recorded action. Existing durable source verification, matching, duplicate
  checks, posting/outbox, print recovery and permissions remain authoritative.
- Live-prototype fidelity pass: scoped Purchase light palette, measured system-font
  fallback, 390px maximum app content width (no fake phone bezel), compact header,
  four-icon navigation, open worklist rows, item review cards, invoice line amounts,
  inline received quantities, connected default receiving location and compact
  receipt dock. Tax components remain calculated by the existing invoice engine.
  Save draft moves into the review header. Missing per-line location/colour writes
  are not simulated with decorative controls.

This does **not** change the current version-3 serialized receipt contract. The
passing legacy receipt tests intentionally still expect historical UF identities.
The Purchase Return shortcut currently opens the original recorded purchase;
its unified quantity/amount-adjustment editor is not implemented by this change.

### Production

- Three operational sections: **Job Issues | Production Orders | Godown Transfer**.
  Job Receive remains an action/chooser under Job Issues. The home uses the
  existing job projection instead of the worker directory. Worker history remains
  readable through existing contextual navigation and services.
- Prototype segmented tabs, utility actions, compact karigar issue rows, grouped
  plan list, transfer landing/history and bottom creation docks. Planning and Job
  Issue creation use full-screen surfaces with native modal focus isolation rather
  than the previous bottom-sheet layout. The composer supports Save draft and
  Confirm Job Issue through the same recoverable command endpoint.
- Real planning records, separate from physical jobs. Multi-item independent
  plans save with stable IDs, revisions, tenant/store ownership and recoverable
  operation identities. Planning creates no stock, reservations or accounting.
- Existing persisted customer-work lines can be grouped into one plan per source
  visit, with exact line IDs/revisions and instruction/measurement snapshots.
  Ready-made lines without work tasks are excluded. This is compatibility with
  today's Sales visit schema, **not** a claim that a new native Sales Order schema
  or its entire approved contract has been implemented.
- A Job Issue composer selects the existing karigar master, source location and
  one or more actual PRDs. New karigar is a separate action using the existing
  worker command. Each PRD shows planned instructions and **Materials handed over**.
- Barcode camera/manual input reuses ProductCodeScannerDialog. Stock search uses
  the existing authorised stock API. A scan identifies a source, not a unit:
  Send starts at zero. Multiple matching receipt sources require a choice.
  Re-adding a source in the same PRD focuses its existing quantity input.
- Extra tracked material can be associated with one planned item or explicitly
  shared/unallocated. No typed item creates inventory. Different PRDs may use one
  source, but combined quantities cannot exceed availability.
- Drafts have no stock effect. Confirmed handovers use the existing
  `applyProduction` → `commit_production_workspace` engine, stock CAS, deterministic
  locks, custody, ledger, operation replay and audit. No second physical backend.
- New grouped same-item issues use existing partial receipts rather than the
  newer forced-single-receipt setting. Outputs retain group/item associations;
  one partial receipt does not finish untouched groups. Historical single-receipt
  jobs keep their old contract.
- The SQL wrapper protects issue-time PRD/instruction snapshots. Updating a plan
  cannot silently replace a confirmed snapshot. Replayed successful operations
  return the original response even if planning has subsequently changed.
- Existing print/share slips gain PRD sections separating materials handed over
  from expected/planned quantities and retaining instruction versions. Rendering
  and reprinting do not execute physical commands.
- Existing Sales image/PDF references are retained by asset ID and opened through
  a snapshot-authorised private endpoint. Authorization checks the actual plan or
  issued job, tenant, store and asset scope. Original financial prices are excluded
  from inherited work snapshots. New audio/video upload is not implemented.
- The transfer section uses the existing MoveEditor/command engine, with source
  search, destination, quantity and recent history. Current-store locations are
  enforced server-side for transfers and grouped handovers. Inline location
  creation and a dedicated transfer camera shortcut remain unfinished.

## Additive schema / API changes

- `082_production_planning.sql`: `production_orders` with versioned JSON item
  records, tenant/store index, one conversion per source visit, service-only RLS
  access, and `save_production_order`. Original request snapshots are retained in
  the existing operational idempotency table. No inventory table is introduced.
- `083_production_issue_order_snapshots.sql`: wraps the existing Production
  committer; validates and locks actual PRD snapshots before draft/issue writes,
  preserves confirmed snapshots and delegates physical effects to the original
  function. Historical ungrouped jobs are not backfilled with invented PRDs.
- `/api/production/orders`: authorised list, independent save and compatibility
  conversion. `/api/production/orders/media`: read-only private instruction bytes.
- Shared job types add optional order-group/item relationships. They remain
  absent from historical records. Existing line stock IDs, ledger and ownership
  metadata are not converted, merged or renumbered.

Apply migrations only after reviewing the remaining release gates. Rollback is a
forward-compatible UI/write disable, not dropping planning/history or deleting
confirmed handovers. Migration 083 retains the old implementation under a private
function name; do not rerun it manually outside the migration tracker.

## Verification evidence

Database tests used PGlite or fresh loopback-only PostgreSQL fixtures. Earlier
browser passes used regular Playwright while browser control was unavailable.
The subsequent prototype-fidelity pass uses the Codex in-app browser for all UI
interaction and a temporary localhost fixture proxy for fake API data. The local
server had Supabase credentials disabled and both local UI servers are now stopped. No production auth/session or hosted
merchant write is used. Earlier screenshot suites predate the visual correction;
their results are not evidence of final prototype fidelity.

Latest fidelity checks: local browser plan creation → two-order issue draft saved
independent quantities 3 and 4; source selection starts Send at zero. Fake invoice
review verified at 320px, with physical-receipt validation and contextual item edit
still working. Production checked at desktop width and 320px, including native
full-screen dialog focus isolation and transfer form opening without movement.
TypeScript, targeted ESLint, isolated planning SQL/effect tests and
the five retail regression suites passed during this pass. The updated aggregate
browser scripts have not been rerun after the final full-screen form changes.
Full visual/state parity is still incomplete, particularly camera, colour/location
partitioning, return/adjust and richer receipt/detail flows.

| Check | Actual result |
|---|---|
| `scripts/production-planning-tests.ts` | Passed: persisted planning/replay/store guards, one multi-item conversion, no planning stock effect; real existing SQL engine plus snapshot wrapper commits 7 of 10 once across two PRDs, replay creates no second slip, confirmed snapshot tampering rejected; partial receipt leaves other output untouched; ownership metadata retained; grouped slip has 7 total material units |
| Existing Production workspace tests, fresh isolated PostgreSQL | Passed: single transformation/finalization, partial receipts, mixed units, holds/rework, reconciliation, allocated payment, stock CAS/races, replay, recovery, permissions and cross-tenant denial |
| `npm run test:smart-capture` | Passed all five constituent suites |
| `npm run test:retail` | Passed naming, Purchase, Sales and Production suites; these verify the **unchanged legacy serialized contract**, not the future shared-variant cutover |
| Existing retail concurrency suite, new empty loopback database | Passed competing allocation, receipt/sale replay, revision race, customer-switch isolation and role denial |
| `npm run test:share` | Passed all six checks. First startup failed because the worktree Unix socket path exceeded macOS's 103-byte limit; fixed the fixture runner to use a short checkout-specific private temporary socket directory, then reran successfully |
| `npm run test:inventory` | Passed transfer/sale/receive/repurchase/return/restoration invariants |
| New responsive browser flow | Passed 320/360/390/430/1440: Purchase search/chooser, three Production sections, transfer form, independent plan → two-PRD material draft with Send 3+4; no page/console errors |
| Existing Purchase browser regression (updated approved labels) | Passed real review edit, physical confirmation, short/held quantity edits, one recorded request, label reopen/retry and unavailable matching recovery |
| Shared foundation browser regression | Passed five widths, four main tabs, state filters, planning sheet, More→Intelligence, palette and desktop width. Old worker-first assertions were replaced for the approved new home |
| TypeScript / targeted lint | TypeScript passed before final private-media addition; its subsequent byte-buffer type error was fixed and final rerun is recorded in the handoff. Targeted lint passed with one existing image warning in PurchaseReview |
| Production build | Passed compilation, type/lint checks and 259 pages before the final private-media addition; final rebuild recorded in the handoff. Existing repository hook/image and Supabase Edge warnings remain |
| Worker-directory standalone suite | Not passed: fixture initially lacked migration 034's Sales linkage; rerun with 034/065 and Production fixtures then lacked migration 035's reporting_timezone. These were isolated fixture prerequisites, not verified app failures; do not claim a pass |
| Full legacy Production e2e / full retail browser command | Not run as aggregate commands. Targeted real-route browser regressions above were run; the old worker-first e2e contract needs updating |

Screenshots (outside Git): `/private/tmp/threadflo-workflows-qa/` contains Purchase,
Production Orders and Transfer at all five widths and the multi-order issue at
390px. `/private/tmp/threadflo-workflows-purchase/` contains editable/short/recorded
Purchase and print recovery. `/private/tmp/threadflo-workflows-foundation/`
contains navigation, planning sheet and Intelligence evidence. Browser interaction
coverage does not prove physical phone-camera permission/hardware or hosted APIs.

## Required work before either brief can be called complete

1. **Purchase inventory cutover**: tenant-scoped shared-variant/barcode registry,
   quantity cohorts in the existing stock table, one original financial line with
   optional colour/size partitions and unspecified remainder. Integrate Sales FIFO
   and identity/price validation, label copies, returns, transfer/reversal and
   reporting before activating new writes. Do not turn off serial safeguards in
   isolation or silently migrate historical UF stock.
2. **Purchase receipt completion**: per-line locations/default/inline creation,
   delta-only later receipts against the same payable, preset selling-price scope
   decisions, fuller contextual tax/charge editors and receipt/adjustment history.
3. **Return / Adjust**: barcode-to-origin narrowing and explicit original selection,
   quantity/colour/location return groups with net received/available bounds,
   idempotent appropriate supplier financial effects, and amount-only audited
   corrections with no stock. The existing cancellation/reversal path is not a
   substitute for this unified workflow or a supplier statutory document.
4. **Production transformed JR outputs**: complete new WIP/finished output records,
   PRD associations/provenance, shared-output attribution, partial reissue,
   consumption/waste/unchanged returns in one scoped transaction, shared variant
   registration and customer-owned non-saleable guarantees through Sales. Retained
   ownership metadata alone is not sufficient proof of the whole requirement.
5. **Production multimedia and source conversion**: native SO/instruction-group
   integration, changed-after-issue warnings, new photo/video/voice/measurement
   uploads, comprehensive private-media API negative tests, pending-order paging,
   and linked customer reservations across multi-PRD handovers. Current source
   compatibility does not authorize bypassing existing reserved-stock guards.
6. **Operational polish**: inline locations, transfer camera scan, fuller recorded
   receipt histories, combined karigar slips, all contextual master navigation and
   comprehensive amount-scope/cost-allocation acceptance cases.
7. **Release verification**: all 18 Purchase and 24 Production acceptance cases,
   real multi-session new-workflow races, updated full browser/e2e suites,
   complete migration-chain test and full-stack authorised API→DB verification.

No readiness claim is based solely on prototype state, mocked browser responses,
preserved historical tests or a successful build.

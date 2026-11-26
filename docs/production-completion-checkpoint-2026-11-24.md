# Production continuation — tested integration checkpoint

This is Phase A of the owner’s **Complete Sales + Production together** task.
It continues PR23’s existing `codex/production-consolidated-figma` history from
`fe7cf6d6dcd611307e7bc79a4dcfda2c7269bc7c`. It is not a63-frame parity certificate.
The original dirty Vision worktree, Purchase21 and More are untouched.
No main merge, force-push, deployment or hosted database write occurred.

Tested functional commit: `0288b32` (full SHA recorded on PR23). Subsequent
evidence/documentation packaging does not change these operational bytes.
No manual/production deployment is requested; normal repository CI may run
when the authorized PR branches are pushed.

## Operational changes

- `/production`: consolidated Jobs, in-list receive selection/deselection and
  multiple-issue review; original source IDs remain authoritative.
- Job Issue uses the canonical task shell, compact worker/material selectors,
  bounded plan lookup, real scanner and original plan-item instructions. Save,
  physical handover, recorded result, slip and sharing are distinct operations.
- Production Orders show derived unfinished plans, not unplanned Sales demand.
  Contextual source selection supports multiple compatible SO lines and partial
  quantities, preserves original revisions and separates every allocation.
  Actual output across issues determines fulfilment; material-only closure does
  not fulfil a plan. Ambiguous/overproduced history needs review.
- Unissued independent stock plans support private photo/PDF/video/voice files.
  Browser-retained bytes and UUIDs survive uncertain uploads; exact retries do
  not create another asset. Source/issued snapshots are not rewritten.
- Transfers expose immediate movement, dispatch, verified serialized arrivals,
  partial/final arrival, private discrepancy photos/notes and source history.
  Reporting a discrepancy never receives, releases or writes off stock.
- Original transfer operations retain exact request bytes/hash, actor/business/
  entity scope and strict acknowledgements. A later denial or absent status read
  cannot erase an earlier uncertain command or unlock a replacement operation.
- `/production?records=1` opens the existing More destination with read-only
  Production Order, Job Issue/Receipt and completed-transfer records.
- Receipt files export original recorded quantities/destinations, not current
  cumulative balances. Printing/sharing cannot post another stock movement.
  The two previously owner-approved Manrope400/600 derivatives are reused.

## Shared components / source authority

`components/threadflo/design-system/component-map.ts` records canonical
`2435:4387` and superseded selection references. `ProductionTask` composes the
existing TaskHeader/Action V2 dock with scoped styles and native modal isolation.
`ProductionSearchScan` uses1026:209; `ProductionAddAction` uses1764:209’s36px
affordance inside44px tap area. No new Button role was invented. Shared Sheet and
ShareButton additions are optional; existing defaults remain unchanged.

All63 native contexts/screenshots were read. The current comparison packet is
under `docs/design-review/production-completion/`. Its matrix deliberately keeps
unaccepted visual states NOT VERIFIED or FAIL. Runtime screenshot existence,
fictional-HTTP UI assertions and real database proof are separate evidence.
The32px native status strip is illustrative, never an application header.

## Database changes — local only

Existing approved incremental receipt, line planning and transfer-completion
migrations are preserved. New server-only invoker read functions implement
literal search/paging, actual progress and redacted demand. Two restrictive
media policies protect staged plan/transfer evidence, with the same private
bucket and10MB bound. Only supported media container signatures are accepted.
No inference/provider call is introduced.

New migrations:

1. `20261125024447_production_transfer_search.sql`
2. `20261125032830_production_order_progress_reads.sql`
3. `20261125035549_production_private_plan_media.sql`
4. `20261125040344_production_transfer_private_evidence.sql`
5. `20261125041621_production_bounded_demand_reads.sql`

The complete112-file branch chain was rehearsed in a fresh explicitly named
loopback PostgreSQL17 database. Auth/storage are local platform scaffolding;
pgvector is represented by a real-array domain and is excluded from acceptance.
This is not a restored hosted Supabase/RLS rollout certification. PR37 remains
an independent owner-controlled security/release gate.

## Verified evidence

- Existing full Production regression and worker directory suites: PASS on
  the full local schema, including exact identities, custody, costs, concurrency,
  replay, stale revisions, permissions and customer-owned reservation retention.
- Actual SQL planning/receiving/transfer contracts: PASS. Existing inventory,
  accounting, operational-security and physical-barcode regressions: PASS.
- New pure/actual-SQL read tests: strict transfer acknowledgements, literal
  paged barcode/location search, output-derived progress and redacted demand.
- Actual local browser → Next API → PostgreSQL transfer: dispatch two permanent
  pieces, partial receipt, zero-effect discrepancy, final receipt, same barcodes/
  costs, exactly one live copy, actor attribution and authoritative replay.
- Actual local HTTP → PostgreSQL private-media tests: validated bytes, private
  downloads, exact-ID retry, cross-plan refusal, role denial, linked discrepancy
  attachments and no extra physical effect. These use fictional fixture files.
-390×844 real React browser scripts: home/receive selection, Issue P02–08,
  source planning/partial quantities/Cancel, transfers/unknown-reload recovery,
  read-only records, partial/material-only/finished/multiple receipts. HTTP is
  explicitly fictional in these UI suites, not database proof.
- Sharing suites: six original and nine V2 checks pass. Receipt PDF generated,
  rasterized with Poppler and inspected. TypeScript and targeted ESLint pass;
  existing image warnings remain. Optimized build passes.
- Global Production-branch lint still reports two unchanged errors in the
  non-operational Purchase handoff `support.js` (ReactDOM.render and `module`
  assignment). Purchase was not changed to make this cross-module check green.

The worker fallback test now hides the actual actor-scoped wrapper called by
the service; hiding only the older function did not exercise the current path.
The local sharing helper accepts an explicit existing PostgreSQL administrator;
its default remains unchanged and no database role was created for the test.

## Still open — READY FOR MERGE: NO

- Exact63-frame visual acceptance is not complete. Known differences include
  source-specific quantity controls versus visually merged compatible batches,
  linked/issued Edit and private-media states, legacy detail/exception screens,
  receipt supporting controls, and actual historical location totals rather
  than truthful transfer deltas. No values are fabricated to match samples.
- Linked PRD Edit / reconciliation after issued work needs the approved command
  and disposition semantics. Original JI/JR/SO snapshots remain immutable.
  Independent unissued stock media does not imply linked-edit approval.
- Full connected Sales continuation must be rerun after the controlled merge
  into PR29. The earlier Sales415-state baseline/ADV01–29 is not certified by
  this Production checkpoint.
- Hosted Auth/RLS, restored-data migration rehearsal, physical camera/printer/
  native-sharing codecs and merchant acceptance remain release checks.

The earlier27-point full-system parity audit remains a separate checklist.

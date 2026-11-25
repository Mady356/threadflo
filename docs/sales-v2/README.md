# Sales V2 implementation record

**Latest continuation,25 November:** [C01 for every linked Production Order
detail](production-c01-entry-2026-11-25.md), including actual Sales entry,
source-aware Back, loaded reload proof and preserved local stock/history/money.
O38/F33/F35's old detail presentations are explicitly superseded, not new PASSes.
Separate creation confirmations remain unchanged. The matrix's other states
retain inherited scoped evidence; this is not a fresh full-system acceptance.
Exact tested functional merge: `23a2c72e6d11ce0f1be4525be907c0ca0ee8154f`.
Both stacked PRs remain **READY FOR MERGE: NO**.

Status: **review candidate; explicit acceptance gates remain**. Read the latest
[completion delivery](completion-delivery-2026-11-24.md),
[per-state matrix](state-matrix.md) and [packaged comparison index](evidence/artifact-index.json).
The new owner-approved Manage Advance design supersedes the old ledger-only
instruction. The inventory is now425 references/415 merchant-facing states,
including29 new ADV frames; historical396-frame statuses remain traceable and
are not acceptance certificates. This branch contains actual operational routes,
not design-review mocks. No hosted migration or deployment has occurred.

The [earlier verification handoff](final-verification-2026-11-24.md) and sections
below retain checkpoint history. Their uncommitted status, earlier counts and
open advance/lot/return items are superseded only by the exact later evidence
named in the completion delivery. Full-system/device/merchant acceptance is not
inferred from local fixtures.

The current continuation includes reviewed Production receipt → exact stock →
both customer invoices/handover, private execution media, source comparison,
account-origin receipts, initial/recovery checkout warnings and approved
Manage Advance refunds/transfers. Exact tested source identity and publication
are recorded in the completion delivery and operational manifest. The older
`6680ad5` checkpoint and registry's39 curated `implemented-deviates`/347
unverified mappings are historical traceability classifications, **not current
executed coverage counts**. Use the exact matrix and current named evidence.
No hosted changes or deployment occurred.

### Latest explicit owner decisions

One matching invoice uses **Open invoice** primary and **Clear search** secondary.
An empty search uses Section7 T09's simple **No matching invoices** message,
not the conflicting N21/I39 bordered card. Canonical and superseded node IDs
are recorded in [source-authority.md](source-authority.md) and the component map.
The owner-declined Order-actions overflow remains absent.

### Current evidence entry points

- Local QA root: `/private/tmp/threadflo-sales-v2-qa`; individual packets state whether HTTP is mocked or actual local PostgreSQL/API. Original Figma references and unscaled comparisons remain separate.
- `production-bridge/reviewed-connected/connected-results.json`: real local two-SO batch, one JI, partial/final JR, both invoices and handovers; five exact pieces sold, zero produced stock remaining,15m raw remaining,₹5,250 actual receipts. Reviewed UUID/barcodes equal saved stock, not fake preview identities.
- `account-collections/results.json`: native N23–N28 partial/final actual-money paths, correct same-account return, actual receipt-to-invoice navigation, immutable original invoice/stock. `invoice-navigation/results.json` proves the owner-approved search decisions through More.
- `issued-return-credit-state-matrix.json`: exact source/node/interaction/hash/comparison mappings for its named states. This is not whole-app acceptance or a registry-status promotion.
- `owned-evidence-matrix.json`: current Order/correction/fulfilment/account evidence; final merged state coverage is kept distinct from individual capture counts and superseded designs.

The older sections below retain their checkpoint history. Their dated limitations are superseded only by later explicitly named evidence, not by a build passing.

## Authority and isolation

- Main fetched 2026-11-23: `8a84da0cf467e9940937805f78420a1aab0f3da0` (unchanged from audit baseline).
- Feature branch: `codex/sales-v2-consolidated`, isolated worktree `/private/tmp/threadflo-sales-v2`. The original dirty `experiment/vision-specialists` worktree is untouched.
- Unmerged dependency: Production PR [#23](https://github.com/Mady356/threadflo/pull/23), commit `fe7cf6d6dcd611307e7bc79a4dcfda2c7269bc7c`. Included by fast-forward, not represented as already on main. Purchase PR #21 is not included.
- Canonical [P00 entry](https://www.figma.com/proto/ecM1Kq4dgHe4s4uuesqtK7/?page-id=257%3A257&node-id=2556%3A13782&starting-point-node-id=2556%3A13782&scaling=scale-down). Native Figma inventory: `figma-registry.json`,396 reference states:386 merchant states and10 reviewer utilities excluded from app routes. Thirty-nine representative merchant states are `implemented-deviates`,347 remain unverified; no merchant state is marked fully verified. Reviewer exclusion checks are not visual approval. Unverified mappings are candidates, not proof of working implementations or executed tests.
- AGENTS.md, PRODUCT.md, DESIGN.md and relevant source/migrations were read. Their historical visual defaults do not supersede the explicit Manrope/Ajrakh task. Notion HQ was inaccessible; the owner then explicitly supplied the accessible Threadflo Brain Drive folder as its replacement. Relevant native Sales/shared/design/decision sources were read and reconciled in [source-authority.md](source-authority.md). No Brain document was edited or historical V1 state silently restored.
- Read-only hosted inspection: production `hedaspnaeqwekzdeuukd` had 090–104 plus 021 repair recorded; staging `zfxfdnwidxkwbznmnwoy` returned an empty migration history. Empty history is **not** proof of an empty schema. Both were reachable. No staging/production schema or data writes.

## Operational changes and sources

| Area | Actual routes/components | Authoritative source |
| --- | --- | --- |
| Sell/cart/retail/wholesale | `/sales`, SalesCatalogue, SalesCartSheet, SalesCheckout | Persisted SalesVisit, existing sales command and reviewed GST profiles |
| Demand/planning | `/sales/orders`, existing Production planning | sales_orders/revisions; production_plan_allocations junction |
| Reference/spec revisions | custom item sheet, scoped original-photo API | saved capture_assets originals; sales_order_reference_assets; immutable sales_order_production_impacts; original issued plan/work unchanged |
| Holds/partial delivery | `/sales/orders/fulfilment` | locked exact inventory_units; reservations; per-invoice SO-line allocations |
| Source actual article | same fulfilment route, `view=source` | actual Purchase receipt + line + physical stock, immutable source match; not a PRD or a duplicate inward |
| Advance receipt/application | fulfilment `view=advance`, checkout | source SO advances and immutable invoice allocations; actual receipt counted once |
| Return/credit/exchange | `/sales/sales-returns`, checkout | original sold line and physical identity; existing 090/103 return/QC/refund sources; credit allocations locked at issue |
| Amount correction/Collections | `/sales/corrections`, `/sales/history`, customer account | immutable ADJ source/tax snapshots; original SI unchanged; source-derived due and actual receipts |
| Issued invoice/payment history | `/sales/record-sale?visit=<id>`, IssuedInvoiceRecord | immutable issued amounts and receipt event IDs; received cash separate from advance/credit allocations; source balance_due, not a client-editable total |
| Customer garment service | `/sales/services`, More → Alteration services | separate customer custody aggregate, real SO demand, worker custody events, service-only SI and explicit handover; zero merchant inventory |

The canonical React map is `components/threadflo/design-system/component-map.ts`. Appearance belongs to approved.css; feature CSS owns layout and documented native inline controls. Legacy Sales overrides were removed where they conflicted, not stacked with another typography reset. The inset quantity surface is native node `2440:8129`, within the existing 44px IconButton target.

## Verification evidence (ongoing)

Local evidence root: `/private/tmp/threadflo-sales-v2-qa`. Fictional records only. Browser plugin was unavailable; regular Playwright with installed Chrome was used. External browser requests were blocked. These browser component fixtures do **not** assert actual accounting persistence.

- `scripts/sales-v2-planning-tests.ts`: PGlite and native PG planning/backfill/replay tests, 6+4, 2+3 batch, two-actor overplanning race. Production source documents/revisions retained.
- `scripts/sales-v2-finance-tests.ts`: native `finance-native-g.log`; Meera 32,000 − 100 − 12,000 − 8,000 − 11,900 = 0, actual receipts 31,900. Exclusive paid adjustment outcomes; two actors compete for one grant. Physical SC 1,050 + real UPI 900 settles 1,950. Exchange replacement conflict rolls original return back; retry creates no second invoice/payout; damaged original remains held. Successive tax snapshots are ordered by locked source revision.
- `scripts/sales-v2-fulfilment-tests.ts`: native `fulfilment-native-f.log`; together 3/5 blocked, explicit hold, partial 3 then 2, real PRD allocation/JR fixture lineage, extra unrelated invoice line, exact barcode conflict, 3,000 advance applied 2,000+1,000 without new cash. Source REF-LH12 → different actual product EX-LH48 through a physical Purchase inward/receipt, no duplicate Production job. Receipt-row bridge fixture is explicit, not claimed as Purchase UI E2E.
- `scripts/sales-v2-candidate-paging-tests.ts`: native `candidate-paging-native-j.log`; all six migrations installed in a fresh fixture, actual 205-piece Purchase receipt, deterministic 100/100/5 keyset pages, no duplicates, beyond-page barcode search, current reservation eligibility, literal bound input, scope/default-deny and no search stock movement. The actual received-item picker now uses debounced server-side search and retryable bounded pages. HTTP query/cursor validation is in `api-i.log`; paged failure/retry/no-results browser evidence is in `aftercare-paging.log`.
- `scripts/sales-v2-custody-tests.ts`: native `custody-native-f.log`; customer intake → worker → returned → reviewed 1,200 service SI/UPI → explicit handover. No merchant stock/barcode/Production job. Stage/replay guards, original photo retention and ordinary SO editing blocked for customer-owned garment demand.
- `scripts/sales-v2-reference-tests.ts`: native `references-native-h.log`; saved size/photos, instruction version, exact affected allocations and acknowledgement, no plan overwrite or unsafe quantity/customer/unit change, immutable photo evidence and public source overview.
- `scripts/sales-v2-security-tests.ts`: native `security-native-g.log`; all new RLS/table/RPC/default-deny/immutability privileges checked, no legacy service bypass, explicit public Sales DTO. Original operations-security suite also passes.
- `scripts/sales-v2-api-tests.ts`: `api-i.log`, actual Next HTTP → actor/entity/tax checks → native PG, fresh six-migration fixture. One SI/UPI after lost response/retry; changed payload and unauthenticated/cross-origin/cross-entity requests rejected; actual SO save, received-item search/cursor validation and custody replay.
- `scripts/sales-v2-live-browser-tests.cjs`: `live-browser-final.log`, actual browser → real Sales endpoints → PG, anonymous reviewed exact-piece invoice/UPI, response deliberately dropped after DB commit, authoritative same-SI recovery and exact-op replay. Bootstrap, optional photo-profile and optional external-ERP connection-status reads are fixtures; invoice/receipt/source balance/stock endpoints remain real. One invoice, one receipt, stock exhausted once. No ERP export is claimed.
- `scripts/sales-v2-browser-tests.cjs`: actual routes with fictional HTTP fixtures; Sell nonblocking +, one/same/mixed cart, exact-piece gate, missing-tax review fail-closed, two Sales tabs, together/partial, 320px.
- `scripts/sales-v2-aftercare-browser-tests.cjs`: source-reference/actual chooser, customer custody physical transitions, service-only actual money entry, native 391px review and read-only issued invoice, 390px/320px. Opening/share creates no write; handover needs separate confirmation. `aftercare/results.json` states its mocked-HTTP scope; native custody tests independently exercise real service issuance.
- `scripts/sales-v2-order-browser-tests.cjs`: native saved order, custom Make/Source, structured size, draft edits, explicit Production-impact review and named-customer guard. No invented order-actions header entry. `scripts/sales-v2-cart-tests.ts` preserves separate sizes, exact barcodes and SO allocations when visually grouping quantities.
- `scripts/sales-v2-invoice-browser-tests.cjs` and `sales-v2-invoice-display-tests.ts`: native issued retail/wholesale and payment history, actual split methods grouped by persisted event ID, no fabricated receipt number, advance/credit not called new cash, source-adjusted due, missing original amount stays unknown, Share/details/history/payment draft creates no write. Narrow unpaid/long-name state and preserved Return/Correct links tested. Details/action-entry/receipt-detail differences remain open.
- Existing `test:design-fidelity:browser` and `test:customer-accounts:browser` pass. Refund suite was deliberately updated from rejected V1 interactions to minimal V2, preserving/strengthening money, recovery, focus, native asset, QC and corrupt-storage assertions. Final result recorded in the test manifest.

No screenshot is a blanket parity approval. See `visual-review.md` for measured comparisons and known deviations. Full required command results and the final tested commit must be recorded before handoff.

## Historical remaining work at the earlier checkpoint

The following list is retained as history. The current report above supersedes only the exact state/workflow evidence it names; remaining release and authority gates are not silently closed.

- All 396 states are not visually/behaviorally verified. Several SO editing states, replacement selection/exchange result, issued documents/Collections and history/exception screens retain legacy layout. The approved Order actions destination exists; its entry remains unapproved after the owner's explicit refusal of a header overflow.
- Reference/size/version persistence and affected-plan acknowledgement are implemented/tested. Production-impact **resolution/reconciliation**, hosted original-photo integration and native two-SO physical JR → both customers' invoices through the full UI remain incomplete. Existing issued Job Issue snapshots are never rewritten.
- Price correction after a physical return and later returns after ADJ now use the owner's **only units kept** rule. Native SQL and actual local HTTP verify retained quantity/value/tax, corrected later returns, immutable SI and replay. Mixed partially paid return allocation, the full correction screen family and every financial settlement combination remain separate incomplete gates.
- Custody original-photo selection/retention uses the same scoped upload API, with mocked storage-protocol tests. Hosted upload integration, printable worker custody slip/reference, partial worker returns and full service review/document state-family approval need completion. The representative native service review/issued layouts are now implemented and captured, not certified full-family parity. Service SAC must be an existing approved classification; no default tax is invented.
- Cancelling demand retains advances/liabilities; dedicated unapplied-advance refund/transfer handling remains incomplete. The current continuation implements explicit partial holds for ready legacy lots without inventing individual pieces; partial custom Source/Make lot holds remain unsupported. Final current-snapshot regressions and production-scale query/load verification remain open. Received-item selection already has server search/keyset paging; the separate fulfilment stock projection still has a bounded200-row limit and does not yet page the full pool.
- Production first-issue/JR and Purchase approved-screen regression coverage is not full-system parity. Unmerged dependency review is required.
- `implementation:acceptance` fails honestly: legacy coverage ledger has 606 unverified, 22 missing and 2 partial states. Do not turn those statuses green by inference.
- The prior lint errors in `design_handoff_purchase_invoice/support.js` were fixed in `4c661db`; the latest recorded global lint snapshot has0 errors and140 remaining warnings, not zero issues. Earlier134-warning results belong to their named historical checkpoints. The earlier implementation-browser run failed at its pre-existing Purchase heading expectation; it did not reach Sales. That unrelated suite is not reported as passing here.
- Staging migration reconciliation and isolated tenant/role/performance checks are not a production authorization. Do not deploy or apply production migrations from this branch without approval.

See [acceptance.md](acceptance.md), [visual-review.md](visual-review.md), [migrations.md](migrations.md) and [test-results.md](test-results.md) for the review boundaries, screenshots, commands and next work. This is a draft implementation PR, not a completed/release-ready Sales V2 declaration.

### Review the Collections changes

More → Sales invoices → an outstanding invoice → Record payment. Enter only actual received funds; use Split payment if needed; Review then Confirm. Cancel changes nothing. A committed collection opens its immutable receipt, with historical before/after balance, real RC reference and protected PDF. From payment history, a newly numbered collection opens the same receipt; older method rows are not assigned invented numbers. Receipt Share offers preview, explicit Bridge print, PDF download and native share; no send or print starts from merely viewing the receipt. A lost response retains the original operation; Check saved result or reload finds the same RC. Test only in an isolated/authorised workspace—these buttons post real collections when connected.

At that historical Collections checkpoint, application code was `48e92b5` and eight new forward migrations were local-only. Browser/API receipt tests use actual Sales endpoints/native Postgres; their unrelated development bootstrap, optional photo-profile, naming-rule and ERP connection-status reads are explicitly isolated. Physical printer/native phone delivery, configured non-SI numbering, the A4 receipt font-weight/template and remaining Sales families are not accepted as complete. The earlier27-point full-app audit stays separate.

## Current continuation — after local checkpoint b5d8a27

The preceding paragraphs retain earlier evidence boundaries, not the current migration count. Forward files14–18 add private instruction media, optional advance references, kept-unit corrections, exact linked-plan reads and reviewed plan wording separate from original customer snapshots. All18 effects are installed in the fictional local API database J and a fresh native planning fixture; no hosted database or migration history changed. Details are in `migrations.md`.

The62-state Sell/checkout browser regression passed again (`source-full-worklist-checkout-browser.log`). New operational O25/O26/O27/O28/O30/O31 planning is mounted in `/production?section=orders`, not a design-review route: compatible selection/deselection, separate per-customer quantities/instructions, explicit creation, saved-draft reload, ambiguous-response recovery through a later403, and Create Job Issue navigation. Six390×844 captures and actual control tests passed (`demand-planning-browser-k6.log`). SQL/native checks separately prove source immutability, no stock/job side effects, partial allocations and replay. The item cards deliberately remain separate when customer specifications differ; identical-spec combined visual grouping and direct O09 assignment/date parity remain unfinished.

Private SO photo/voice/video/measurement originals now have verified upload and exact saved-source claims. Production-only readers need an exact immutable allocation for the requested plan/item; no broad Sales role is granted. Actual local HTTP checks exercise original bytes after a later SO revision. Hosted storage/device codec/worker custody views are still unverified. O05, O07 and planning comparison PNGs are unscaled in `/private/tmp/threadflo-sales-v2-qa/comparisons`; no whole-family parity is inferred from them.

## Uncommitted fulfilment continuation — after6680ad5

Forward files20–26 add source-only fulfilment/linked-invoice reads, explicit handover validation, atomic held-delivery choice, outstanding reservation balances, chronological advance history, reserved-checkout guards and spelling-only unit aliases. These files are local-only; no hosted schema, migration history, main branch or deployment has changed. See `migrations.md` and the current-snapshot section of `test-results.md` for the exact verification limits.

Operational components now separate the fulfilment overview, original-piece selection, F28/F29 known-rollback recovery, F30 timing/release decision, physical handover, I31 linked invoices and I32 advance ledger. Source quantities, negotiated/receipt prices, actual new cash, prior advance applications and physical custody remain distinct. Supplemental method/recipient/aggregate-quantity controls are documented differences, not approved new Figma states. Existing unverified registry mappings are not promoted merely because these components or tests exist.

That paragraph describes its earlier20–26-file snapshot. The updates below supersede its large-pool/type/history limitations where concrete new evidence is named, not the remaining business/device acceptance gates. The declined Order-actions entry remains unchanged. The separate630-state/27-point app audit remains open.

## Active aftercare/state continuation — local verification, not completion

- Forward27 adds snapshot-fenced SO exact-piece paging/search; native/API/browser tests reach genuine stock beyond the first200 rows. F29 rechecks the exact original stock identities before enabling continuation. A known rolled-back conflict can be acknowledged after a verified replacement; unknown commits retain the same original operation through later403 and reload.
- Forward28 preserves explicit actual-refund attestation while making external reference text optional. Forward29 stores immutable prospective SR/RF documents and exact original/replacement exchange linkage. Forward30 stores genuine prospective SC documents and exact grant-to-SI allocations, plus the historical balance from each immutable ADJ result. No historical invoice/receipt/SC number is fabricated or backfilled.
- Actual local HTTP proves damaged return/QC hold → one real SC1050 → target SI1950 with1050 credit and900 actual UPI → zero remaining credit. Exact retry adds no second document/payment, and a competing spent-credit attempt is rejected. Read-only account/source history changes no stock, cash or event. PGlite and fresh native PG independently verify the same source documents and RLS/immutable/default-deny boundaries. These are persistence tests, not screenshot approval.
- Native A34 correction, M29 return/source and X30 exchange frames now have operational-route captures and dedicated interactions. X's latest expanded run passes all30 native plus21 supplemental states; M form and SC settlement have36 captures, and M source has20. A's34 native plus12 supplemental run passed before the additive `balanceAfter` follow-up. Every state still carries its exact evidence limits; required statutory approval controls, real longer document references and the unresolved invoice-actions entry are not concealed to manufacture a match.
- SC checkout/account source UI uses actual SC/SR/SI references, keeps credits separate from newly received money, and never silently shrinks an existing tender when credit is selected. Starting a sale from an account retains a meaningful current draft through the existing save-first guard; only the scoped actual contact fields attach to a new empty sale. Native SC comparison/recovery verification is still running.
- Forward31 pins an optional scoped active worker as planning preference only, not Job Issue. Its original operation/replay and source snapshots stay immutable; old schemas fail closed rather than ignore the preference. Current directO09/batch and remaining service/records verification is ongoing.

The exact logs and commands are appended to `test-results.md`. None of this applies hosted migrations, pushes main, deploys the application, certifies the remaining states, or marks the separate whole-app audit complete.

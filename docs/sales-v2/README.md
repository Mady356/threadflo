# Sales V2 implementation record

Status: **in progress, not full-system or 396-state parity**. This branch contains operational implementations, not a replacement prototype. UI fixtures, native database tests and real HTTP tests are explicitly distinguished below. No hosted migration or deployment has been performed.

## Authority and isolation

- Main fetched 2026-11-23: `8a84da0cf467e9940937805f78420a1aab0f3da0` (unchanged from audit baseline).
- Feature branch: `codex/sales-v2-consolidated`, isolated worktree `/private/tmp/threadflo-sales-v2`. The original dirty `experiment/vision-specialists` worktree is untouched.
- Unmerged dependency: Production PR [#23](https://github.com/Mady356/threadflo/pull/23), commit `fe7cf6d6dcd611307e7bc79a4dcfda2c7269bc7c`. Included by fast-forward, not represented as already on main. Purchase PR #21 is not included.
- Canonical [P00 entry](https://www.figma.com/proto/ecM1Kq4dgHe4s4uuesqtK7/?page-id=257%3A257&node-id=2556%3A13782&starting-point-node-id=2556%3A13782&scaling=scale-down). Native Figma inventory: `figma-registry.json`, 396 reference states: 386 merchant states and 10 reviewer utilities excluded from app routes. Twenty-one representative merchant states are `implemented-deviates`, 365 remain unverified; no merchant state is marked fully verified. Reviewer exclusion checks are not visual approval. Unverified mappings are candidates, not proof of working implementations or executed tests.
- AGENTS.md, PRODUCT.md, DESIGN.md and relevant source/migrations were read. Their historical visual defaults do not supersede the explicit Manrope/Ajrakh task. Linked Notion HQ returned not-found and search returned no accessible requirements; no claim of current Notion verification.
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
- Existing `test:design-fidelity:browser` and `test:customer-accounts:browser` pass. Refund suite was deliberately updated from rejected V1 interactions to minimal V2, preserving/strengthening money, recovery, focus, native asset, QC and corrupt-storage assertions. Final result recorded in the test manifest.

No screenshot is a blanket parity approval. See `visual-review.md` for measured comparisons and known deviations. Full required command results and the final tested commit must be recorded before handoff.

## Remaining acceptance work — do not treat as completed

- All 396 states are not visually/behaviorally verified. Several SO editing states, replacement selection/exchange result, issued documents/Collections and history/exception screens retain legacy layout. The approved Order actions destination exists; its entry remains unapproved after the owner's explicit refusal of a header overflow.
- Reference/size/version persistence and affected-plan acknowledgement are implemented/tested. Production-impact **resolution/reconciliation**, hosted original-photo integration and native two-SO physical JR → both customers' invoices through the full UI remain incomplete. Existing issued Job Issue snapshots are never rewritten.
- Price correction after a physical return, or a later return after ADJ, is currently fail-closed for Accounts review. The user's rule is **only units kept**; this is not an unanswered product question. The full tax/refund interaction still needs implementation and tests.
- Custody original-photo selection/retention uses the same scoped upload API, with mocked storage-protocol tests. Hosted upload integration, printable worker custody slip/reference, partial worker returns and full service review/document state-family approval need completion. The representative native service review/issued layouts are now implemented and captured, not certified full-family parity. Service SAC must be an existing approved classification; no default tax is invented.
- Cancelling demand retains advances/liabilities; dedicated unapplied-advance refund/transfer handling and partial-lot reservation splitting need completion. Received-item selection now has server search/keyset paging; production-scale query/load verification remains open.
- Production first-issue/JR and Purchase approved-screen regression coverage is not full-system parity. Unmerged dependency review is required.
- `implementation:acceptance` fails honestly: legacy coverage ledger has 606 unverified, 22 missing and 2 partial states. Do not turn those statuses green by inference.
- Lint baseline includes two unrelated existing errors in `design_handoff_purchase_invoice/support.js`. The implementation browser suite currently fails at its pre-existing Purchase heading expectation; it does not reach Sales. No assertions are removed to hide this.
- Staging migration reconciliation and isolated tenant/role/performance checks are not a production authorization. Do not deploy or apply production migrations from this branch without approval.

See [acceptance.md](acceptance.md), [visual-review.md](visual-review.md), [migrations.md](migrations.md) and [test-results.md](test-results.md) for the review boundaries, screenshots, commands and next work. This is a draft implementation PR, not a completed/release-ready Sales V2 declaration.

# Threadflo More implementation and verification

This branch implements the supplied More redesign against the existing canonical services. It is ready for code review, with the verification limits below. It is **not certified production ready**: the repository-wide lint gate still fails in an unchanged generated handoff file, and hosted authenticated merchant, provider and printer checks remain **NOT VERIFIED**.

## Scope and baseline

- Branch: `codex/more-approved-redesign`.
- Implementation base: `5ebfd36dc9b2611a495b343c0227406c228b926f`, `codex/final-approved-redesign`. Targeting that branch keeps its existing 41 commits out of this review.
- Isolated checkout: `/private/tmp/threadflo-more-approved`. The user's original checkout and its uncommitted work were left alone.
- Design authority: [approved More section](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2567-5372), section `12 · MORE · Screen-by-screen review · no Intelligence`, 390 × 844. The supplied approved instructions supersede the older wireframes referenced by `AGENTS.md`.
- The Notion HQ linked by `AGENTS.md` could not be read with the connected workspace. Additional Notion requirements are **NOT VERIFIED**. The two supplied approval documents, pasted implementation request, inspected Figma frames and existing schema/services supplied the implementation contract.
- No hosted migrations, merchant writes, merge or deployment were performed. Test data is fictional. No test fixture is used as a production fallback.

The full PR file inventory is in [CHANGED_FILES.txt](CHANGED_FILES.txt); this strict follow-up’s exact changes are in [CORRECTION_CHANGED_FILES.txt](CORRECTION_CHANGED_FILES.txt).

## Routes and canonical services

| Route | Previous surface | Current component and behavior | Data and authorization |
| --- | --- | --- | --- |
| `/more` | Existing mixed More groups | `More`, `MoreConnections`: exactly four groups and twelve entries | Existing function permissions; real `/api/bridge/status` |
| `/sales/history?issued=1` | Sales home/history | `SalesInvoices`, issued projection on the existing route | Confirmed/returned `sale_entries`; exact original `/sales?visit=` or `/r/` record; Sales actor and branch access |
| `/more/purchases` | `PurchaseHome` records mode | Same component, read-only register with search and contextual source Back | Existing purchase worklist and voucher document services; no new posting path |
| `/more/production` | No dedicated More register | `ProductionRecords`, Orders / Issues & receipts / Transfers | Existing production orders/jobs/slips/receipts/transfers via scoped read RPC |
| `/more/production/source/[kind]/[id]` | Original operational workflows only | `ProductionSource`, exact read-only order/transfer snapshot | Existing `productionActor`, access checks and source tables |
| `/more/products`, `/more/products/[id]` | `ItemCatalog`, shared passport | Existing directory plus `MoreItemOverview` presentation of the same passport | Existing item-master, knowledge, protected media, tax and pricing services |
| Item pricing, stock, activity, labels | Shared passport panels | Inline sections; permanent barcode selection/preview | Canonical inventory-unit IDs; label printing uses existing `PrintLabelsButton`; never receives stock |
| `/more/customers`, `/more/customers/[id]`, account | Existing customer services | Existing customer directory/editor/account retained | Optional phone, duplicate review, revisions/replay and financial access retained |
| `/more/staff` | `Employees` | Same independent employee records; `EmployeeWorkHistory` | Manager access; only explicit persisted employee IDs, separate authenticated posting actor |
| `/more/karigars`, `/more/suppliers` | Legacy master directory | `Contacts`, same `external_parties` store | Existing master branch access plus type/function permissions; paged read API |
| `/more/parties/[id]` | `ContactMasterDetail` | `ContactDetails`; inline tax/purchases/work/charges | Same contact identity; supplier summary from `party-account`, worker history from exact slips/receipts and existing Production account |
| `/more/parties/[id]/account` | `PartyAccount` | Retained authoritative account component | Existing reconciled ledger, payments, returns and credits; no gross-purchase balance |
| `/more/locations`, legacy `/more/locations/[id]` | Godown directory and separate details | Unified `Godowns`, optional initial selection | Locations metadata plus `passport_stock_summary` projection; picker replaces stock in place |
| `/more/stock-movements` | Existing movement surface | `StockMovementHistory`, read-only filters, paging, actual source links | Canonical movement table with verified source joins; branch fences; actor redacted for non-managers |
| `/more/products/[id]/journey` | No approved timeline | `StockJourney`, variant-wide chronology and distinct production branches | Canonical movements, actual input consumption/output receipts, stock and custody; no inferred opening/future events |
| `/more/integrations`, `/more/integrations/[id]` | Large integrations screen | `Connections`, `ConnectionDetail`; inline 1–3, directory at 4+ | Existing Bridge overview/ERP status and management routes; actual company/status only |
| `/more/settings` | General settings menu | `MoreSettings`, exactly Business details and Codes & names | Existing authorization remains on destination/API |
| `/more/settings/business` | General business administration | `BusinessDetails`, inline Edit/Save/Cancel and legal accordion | Atomic profile RPC, owner/admin writes, manager reads, revision, durable operation receipt and audit |
| `/more/naming-logic` | `ItemNamingSettings` | `CodeRules`, three inline accordions and explicit version review | Existing `/api/item-naming`, group rules, CAS, operation receipts, aliases and exact multi-candidate lookup |

`MoreSurface` and scoped `more.css` supply the shared 82px task header, 44px Back target, compact lists, accordions, inputs and focus treatment. Purchase, Production and Sales retain their operational services. New default godown values are validated at bootstrap and used only while constructing future blank documents/jobs.

## Figma and runtime evidence

The correction inventories all **124** approved frames in [figma-frame-inventory.json](figma-frame-inventory.json). Every source PNG was read from the approved Figma file; no new prototype was created. The audit records **123 visual PASS / 1 visual FAIL** and **120 functional PASS / 4 functional FAIL** within the isolated scope. The four functional failures identify the deliberately retained existing-stock pricing restriction, not failing regression tests. The one visual failure is the annotated-photo composition described below. These are counts of reviewed states, not a similarity measurement. The new [visual review](VISUAL_REVIEW.md), [complete parity matrix](parity/MATRIX.md), and [interactive comparison gallery](parity/index.html) replace the earlier twenty-screen gallery. Each matrix row identifies the route, actual state, separate visual/functional verdict, remaining difference, resolution and evidence.

Browser captures use the rendered application with isolated, fictional HTTP records. They are not production merchant captures. The capture helper asserts the intended heading/content, waits for loading, fonts, images and finite animations, and records viewport, route and SHA-256. Source-record screens outside the approved section are functional extras with no fabricated Figma mapping. The worker directory and detail are separately asserted and have different hashes. The complete label sheet is captured after settling and its bounds are checked.

Figma contains a 32px illustrative OS strip; the web app does not reproduce it. The gallery can normalize this reference-only offset and retains original PNGs. All six requested widths are covered. A reduced-height focused-form check supplements, but does not certify, software keyboard behavior on real devices. No visual similarity percentage is claimed.

## Migrations and record preservation

Apply these migrations in order through the normal reviewed deployment process. All were applied successfully to the private full baseline schema. No hosted database was changed.

1. `20261124023934_more_approved_business_details.sql`: nullable default godown and explicit GST/state fields; workspace details revision; service-only audited operation receipts; atomic display/legal/default save with CAS and branch checks. No legacy GST or default backfill.
2. `20261124024215_more_read_models.sql`: service-only read projections for available location stock, movements, journey, production register, explicit employee history, variants, worker slips/receipts and issued sales. Unknown source links stay null; no posting logic or independent balance store.
3. `20261124030026_more_contact_audit.sql`: nullable canonical `external_parties.supplier_code` (baseline API expected it but the full baseline schema lacked it); audited contact saves, revision checks, idempotency and normalized-phone duplicate review. Existing metadata codes and unreviewed GST text are retained byte for byte. The atomic contact guard rejects changed unknown GST text and recovers an original request even after a later GST review. No legacy code/status backfill or automatic merge.
4. `20261124033122_more_future_price_guard.sql`: preserves the existing pricing functions and command receipts, while rejecting product-default edits that would alter pricing for existing legacy pieces. Wholesale default edits require no remaining available/reserved pieces. No piece prices, issued prices or stock records are rewritten.

Rollback requires returning the app to the prior compatible version before removing new projections. Keep operation/audit tables and recorded legal/contact changes for recovery. Restore the prior pricing function definitions only after explicit review of the legacy-piece risk. Nullable columns may be removed later after exporting any newly recorded values and checking dependencies. No automatic destructive down migration is included; business, stock and financial records must not be deleted.

The SQL fixture verifies stock remains unchanged after all reads and metadata writes. Existing workflow, inventory, Production conversion, financial and Bridge tests provide complementary evidence; they are not proof of every hosted merchant state.

## Test results

The strict correction's current raw logs use the `parity-` prefix in [checks](checks/); older `more-` logs belong to the preceding implementation. Terminal whitespace in checked-in log copies is normalized; diagnostic messages and results are unchanged. The [check manifest](CHECKS.json) identifies the correction results. The exact final browser assertions, captured states, fixture writes and unexpected-error list are recorded in [browser-results.json](browser-results.json). SQL tests use only owned loopback PostgreSQL fixtures or PGlite, never a hosted database. See [regression reassessment](REGRESSION_REASSESSMENT.md) for clean-base comparisons.

| Check | Result | Evidence / scope |
| --- | --- | --- |
| `npm run test:more` | PASS | GST tri-state/legacy text, CAS/replay, branch/actor fences, stock conservation and source identity |
| `npm run test:more:schema` | PASS | Full local schema + four migrations, real persistence, revision/replay, unsafe-price rejection |
| `npm run test:more:catalogue` | PASS | Persisted defaults versus stock prices, numeric fallback, exact variant history, branch exclusion, reads never mutate stock/barcodes/prices |
| `npm run test:more:browser` | PASS | Full rendered route/state audit and six-width checks |
| `npm run test:customer-accounts:browser` | PASS | Existing customer/account save/recovery, financial identity and responsive regression |
| `npm run test:workspace-navigation` | PASS | Scoped navigation/source links |
| `npm run test:workflow-corrections` | PASS | Reconciled ledger, independent employees, metadata-only locations, transfers and aliases |
| `npm run test:inventory` | PASS | Canonical inventory integrity |
| `npm run test:bridge` | PASS | 62 tests plus migration/bootstrap/shop/orchestration checks |
| `npm run test:purchase-source` | PASS | Exact original purchase/source records |
| `npm run test:production`, `test:production:planning` | PASS | Real SQL conversion, source identity, grouped issue/receipt and replay |
| `npm run test:production:workers` | PASS | Full-schema isolated fixture; types, counts/search/pagination, idle workers, roles, concurrent assignment/replay and customer reservations. Outage test now faults the actual actor-scoped RPC instead of the obsolete helper; assertions retained |
| `npm run test:sales:legacy`, `test:sales-refunds`, `test:sales:connected`, `test:retail` | PASS | Existing Sales/return/refund/retail/Purchase/Production regressions, SQL concurrency and immutable identifiers |
| `npm run test:sales:catalogue` | **FAIL — unchanged baseline** | Same assertion at line114 fails from clean base and correction. Expected `CAT-CH-01`; unchanged service prioritizes generated SKU `Blue Chanderi Saree-…`. No assertion weakened |
| TypeScript | PASS | `npx tsc --noEmit --pretty false` |
| Production build | PASS | `npm run build` |
| Full lint | **FAIL — unchanged baseline** | 2 errors / 135 warnings, matching clean base. Both errors remain in unchanged generated handoff support.js |
| Changed-file ESLint | PASS | Zero errors and 19 inherited image warnings; no new warnings |

Re-run locally with the same isolated fixtures:

```sh
PORT=3195 npm run dev:test
PLAYWRIGHT_BROWSERS_PATH=/absolute/path/to/browser-cache npm run test:more:browser
THREADFLO_PACKAGE_TEST_BASE=http://localhost:3195 npm run test:customer-accounts:browser
npm run test:more
THREADFLO_MORE_TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55435/threadflo_intelligence_redesign_test npm run test:more:schema
THREADFLO_PASSPORT_TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55435/threadflo_passport_test_more_parity npm run test:more:catalogue
```

Read the scripts' opt-in guards before preparing fixture databases. Browser plugin was unavailable; repository Playwright was used. Browser fixtures verify the UI, while server authorization and persistence are tested separately against canonical services.

## Discrepancies and release limits

- **NOT FULLY IMPLEMENTED — future-only pricing with existing stock.** Legacy inventory units can inherit a mutable product default. A default edit would therefore reprice old units unless every unit already has an immutable receipt price. The current model cannot guarantee this safely for all historical pieces. The existing-stock guard remains, and edits are tested only for eligible no-stock records. A separately reviewed receipt-price/model migration is required before relaxing it. Existing stock and invoice snapshots are unchanged.
- More retains a quiet Account `···` entry for logout, permissions, administration and audit access. Removing it would remove required capabilities. Four approved groups and twelve entries remain unchanged.
- Barcode rows use actual persisted identity/location and **In stock** status when per-identity reservation/hold availability is unavailable. The aggregate availability total is shown separately. A legacy aggregate identity is called a barcode identity rather than falsely claiming it represents one piece. No printing path creates identities, stock or barcodes; supplier aliases remain in the canonical system.
- **Visual FAIL — `2585:5522`:** the approved annotated-photo/crop composition is not reproduced. The fixture supplies genuine Cotton kurta media and known attributes, without the region/crop evidence shown for Figma’s sample dupatta. Known attributes and existing photo inspection remain supported. Matching those annotated regions requires actual region media; invented crops or an unrelated replacement garment would misrepresent the record.
- Genuine product media and only known attributes are shown. Figma's sample garment, illustrative crop annotations and sample counts are not fabricated. Source-less recorded corrections remain Corrections; separate production output and subsequent sale are not joined into invented provenance.
- The canonical worker phone is optional, matching existing records. Missing phone/GST/price/provenance stays unknown rather than becoming a required fabricated value or zero. Duplicate candidates expose only authorized recorded fields. Advanced duplicate acknowledgement and arbitrary code-rule parts remain secondary controls to preserve existing supported operations.
- Real customer financial buckets, supplier unapplied credit, legacy invoice boundaries and reconciliation notices remain when relevant. Hiding these would misstate the ledger. Confirmed empty contact states require successful empty reads; lookup failures never become a zero balance or empty history.
- Physical printing, live accounting providers, hosted authenticated merchant permissions, real-device software keyboards and unavailable Notion HQ requirements remain **NOT VERIFIED**. Isolated printing checks verify existing barcode IDs, printer selection, selected counts, Bridge queue acknowledgement and repeat-send deduplication.
- Code-rule revisions are business-wide in the canonical model; unchanged groups show the current shared revision rather than fabricated per-group version numbers.
- Repository-wide lint and Sales catalogue still have proven baseline failures. This PR may be reviewed with those clearly disclosed; it is not certified ready for merge or production deployment.

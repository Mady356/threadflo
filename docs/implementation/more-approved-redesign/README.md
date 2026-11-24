# Threadflo More implementation and verification

This branch implements the supplied More redesign against the existing canonical services. It is ready for code review, with the verification limits below. It is **not certified production ready**: the repository-wide lint gate still fails in an unchanged generated handoff file, and hosted authenticated merchant, provider and printer checks remain **NOT VERIFIED**.

## Scope and baseline

- Branch: `codex/more-approved-redesign`.
- Implementation base: `5ebfd36dc9b2611a495b343c0227406c228b926f`, `codex/final-approved-redesign`. Targeting that branch keeps its existing 41 commits out of this review.
- Isolated checkout: `/private/tmp/threadflo-more-approved`. The user's original checkout and its uncommitted work were left alone.
- Design authority: [approved More section](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/?node-id=2567-5372), section `12 · MORE · Screen-by-screen review · no Intelligence`, 390 × 844. The supplied approved instructions supersede the older wireframes referenced by `AGENTS.md`.
- The Notion HQ linked by `AGENTS.md` could not be read with the connected workspace. Additional Notion requirements are **NOT VERIFIED**. The two supplied approval documents, pasted implementation request, inspected Figma frames and existing schema/services supplied the implementation contract.
- No hosted migrations, merchant writes, merge or deployment were performed. Test data is fictional. No test fixture is used as a production fallback.

The full file inventory is in [CHANGED_FILES.txt](CHANGED_FILES.txt).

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

The [side-by-side visual review](VISUAL_REVIEW.md) pairs twenty reference and runtime screens. The [runtime screenshots](screenshots/) contain 53 captures from the expanded suite at 390 × 844, plus More at 320, 768 and 1280 widths. [Figma references](figma/) contain 20 source images returned by the Figma connector. These are evidence files, never flattened UI assets.

Figma includes 32px of illustrative device status chrome. The app does not manufacture an OS status bar; compare application content with that offset accounted for. Fixtures differ intentionally from example names, dates, quantities and images. Screenshots establish rendered structure and tested states, not hosted persistence or an automated pixel-equality result.

| Approved screen / Figma node | Runtime evidence | Coverage and remaining limits |
| --- | --- | --- |
| More `2567:5372`, expanded `2694:7938` | [`more-collapsed`](screenshots/more-collapsed.png), [`more-expanded`](screenshots/more-expanded.png) | Four groups/twelve rows asserted, shared bottom nav retained; Account preservation conflict below |
| Purchase records `2572:8959` | [`purchase-records`](screenshots/purchase-records.png), [`purchase-source`](screenshots/purchase-source.png) | Search and exact source navigation; no commit request |
| Production `2574:5427`, `2578:5450`, `2578:5458` | [`production-orders`](screenshots/production-orders.png), [`production-issues`](screenshots/production-issues.png), [`production-transfers`](screenshots/production-transfers.png), [`production-source`](screenshots/production-source.png) | Three tabs and exact source contracts |
| Sales issued history | [`sales-invoices`](screenshots/sales-invoices.png), [`sales-invoice-source`](screenshots/sales-invoice-source.png) | Confirmed invoice projection and original source; existing issued documents retained |
| Items `2580:5505`, details `2582:5514`, attributes `2585:5522` | [`items`](screenshots/items.png), [`item-details`](screenshots/item-details.png) | Real-media/known-attribute contract; photo and fixture attribute differences are not a pixel match; separate motif/border permutations NOT VERIFIED |
| Variant `2588:5538` | [`variant-details`](screenshots/variant-details.png) | Explicit linked IDs, colour/size and availability |
| Barcodes `2592:5546` | [`item-barcodes`](screenshots/item-barcodes.png), [`label-selection`](screenshots/label-selection.png) | Existing unit IDs, selection and preview; physical printer delivery NOT VERIFIED |
| Pricing/tax `2598:5617`, stock `2603:5729` | [`item-pricing-tax`](screenshots/item-pricing-tax.png), [`item-stock`](screenshots/item-stock.png) | Existing tax editor and stock/custody; protective default-price restriction below |
| Customers `2616:5869`, details `2619:5876`, account `2619:5919`, form `2623:5910` | [`customers`](screenshots/customers.png), [`customer-details`](screenshots/customer-details.png); [customer suite captures](customer-screenshots/) | Existing account suite verifies optional-phone create/edit, lost response, duplicate identity and source links; not every form/invalid-state pixel permutation |
| Employees `2629:6107`, details `2632:6107`, history `2635:6135`, form `2639:6162` | [`employees`](screenshots/employees.png), [`employee-details`](screenshots/employee-details.png), [`employee-history`](screenshots/employee-history.png) | Explicit employee versus actor IDs; existing editor retained; employee form visual parity NOT VERIFIED |
| Workers `2642:6365`, details `2645:6400`, history `2645:6413`, charges `2645:6423`, form `2649:6482` | [`workers`](screenshots/workers.png), [`worker-details`](screenshots/worker-details.png), [`worker-history`](screenshots/worker-history.png), [`worker-account`](screenshots/worker-account.png) | Exact issue/receipt source IDs and existing charge ledger; worker form-specific visual states NOT VERIFIED |
| Suppliers `2655:6811`, details `2658:6846`, account `2658:6867`, forms `2663:6976` / `2663:6988` | [`suppliers`](screenshots/suppliers.png), [`supplier-details`](screenshots/supplier-details.png), [`supplier-account`](screenshots/supplier-account.png), [`supplier-tax-unknown`](screenshots/supplier-tax-unknown.png), [`supplier-registered-unverified`](screenshots/supplier-registered-unverified.png), [`supplier-duplicate-review`](screenshots/supplier-duplicate-review.png) | Net balance, optional phone, tri-state GST, invalid Registered input and reviewed duplicate creation |
| Godowns `2673:7473`, picker `2677:7570` | [`godowns`](screenshots/godowns.png), [`godown-zero`](screenshots/godown-zero.png), [`godown-permission-denied`](screenshots/godown-permission-denied.png) | Inline native selector, selected stock, zero, forbidden and retry; platform-native popup differs from drawn Figma chooser |
| Movements `2682:7601`, filter `2682:7739` | [`movements`](screenshots/movements.png), [`movements-filtered`](screenshots/movements-filtered.png) | Real dates, signed quantities, location/search, missing provenance; native filter presentation |
| Stock journey `2605:5759` | [`journey`](screenshots/journey.png) | Four original units remain available; six converted output units are a separate branch; recorded correction is not falsely relabelled opening stock |
| Tally detail `2691:29094` | [`connection-detail`](screenshots/connection-detail.png), [`connections-0`](screenshots/connections-0.png), [`connections-3`](screenshots/connections-3.png), [`connections-four`](screenshots/connections-four.png) | Actual response status, 0/1/3/4+, directory Back, failure/retry; live provider pairing NOT VERIFIED |
| Settings `2698:7966` | [`settings`](screenshots/settings.png) | Two rows asserted |
| Business `2701:7989`, legal `2706:8156`, inline edit `2701:8002` | [`business-details`](screenshots/business-details.png), [`business-legal`](screenshots/business-legal.png), [`business-edit`](screenshots/business-edit.png) | Inline Cancel/no write, save, retained operation after lost response; real SQL CAS/scope/replay |
| Codes `2713:8717`, rules `2713:8727`, edit `2714:9016`, review `2713:8767`, lookup `2713:8797` | [`codes-overview`](screenshots/codes-overview.png), [`codes-edit`](screenshots/codes-edit.png), [`codes-review`](screenshots/codes-review.png), [`code-ambiguous`](screenshots/code-ambiguous.png) | Three accordions, no-change disabled, review/save and ambiguous exact candidates; existing concurrency/alias tests |

## Migrations and record preservation

Apply these migrations in order through the normal reviewed deployment process. All were applied successfully to the private full baseline schema. No hosted database was changed.

1. `20261124023934_more_approved_business_details.sql`: nullable default godown and explicit GST/state fields; workspace details revision; service-only audited operation receipts; atomic display/legal/default save with CAS and branch checks. No legacy GST or default backfill.
2. `20261124024215_more_read_models.sql`: service-only read projections for available location stock, movements, journey, production register, explicit employee history, variants, worker slips/receipts and issued sales. Unknown source links stay null; no posting logic or independent balance store.
3. `20261124030026_more_contact_audit.sql`: nullable canonical `external_parties.supplier_code` (baseline API expected it but the full baseline schema lacked it); audited contact saves, revision checks, idempotency and normalized-phone duplicate review. Existing metadata codes and unreviewed GST text are retained byte for byte. The atomic contact guard rejects changed unknown GST text and recovers an original request even after a later GST review. No legacy code/status backfill or automatic merge.
4. `20261124033122_more_future_price_guard.sql`: preserves the existing pricing functions and command receipts, while rejecting product-default edits that would alter pricing for existing legacy pieces. Wholesale default edits require no remaining available/reserved pieces. No piece prices, issued prices or stock records are rewritten.

Rollback requires returning the app to the prior compatible version before removing new projections. Keep operation/audit tables and recorded legal/contact changes for recovery. Restore the prior pricing function definitions only after explicit review of the legacy-piece risk. Nullable columns may be removed later after exporting any newly recorded values and checking dependencies. No automatic destructive down migration is included; business, stock and financial records must not be deleted.

The SQL fixture verifies stock remains unchanged after all reads and metadata writes. Existing workflow, inventory, Production conversion, financial and Bridge tests provide complementary evidence; they are not proof of every hosted merchant state.

## Test results

Raw logs are in [checks](checks/), and HTTP fixture writes/no browser errors are recorded in [browser-results.json](browser-results.json). Worklist POSTs in that log are existing read queries, not posting commands.

| Command / check | Result | Scope |
| --- | --- | --- |
| `npm run test:more` | PASS | GST legacy/tri-state, thresholds, profile CAS/replay/branch/audit, contacts/code identity/duplicates, reserved/held availability, exact movements, conversion branch, issued-only sales and worker sources; no stock mutation |
| `npm run test:more:schema` | PASS | Real local PostgreSQL 17, full baseline + four migrations, fictional **non-demo** authorized business and branches; persistence, CAS/replay, stock, branch denial and unsafe-price rejection/future-only price save |
| `npm run test:more:browser` | PASS | Actual rendered app with isolated HTTP fixtures; normal, zero, error, forbidden, retry, duplicate, invalid GST, save/cancel/recovery, source links and responsive overflow |
| `npm run test:customer-accounts:browser` | PASS | Existing customer/account regression suite; 360/390/412/1440 widths; optional phone, save/recovery, source Back, failed balance never shown as zero |
| Changed-file ESLint | PASS with warnings | 0 errors, 21 image/hook warnings; complete changed TypeScript/JavaScript set |
| `npx tsc --noEmit --pretty false` | PASS | Type check; production build also checks types |
| `npm run build` | PASS | Optimized build and route generation; pre-existing image/hook/Edge runtime warnings remain |
| `npm run lint` | **FAIL — unchanged baseline** | 2 errors / 135 warnings. Generated `design_handoff_purchase_invoice/support.js`: deprecated legacy React render fallback line 198; reserved local `module` variable line 1215. File is unchanged; no ignored rules or edited quality gates |
| `npm run test:workspace-navigation` | PASS | Scoped navigation and inline transfer identity/reservation checks |
| `npm run test:workflow-corrections` | PASS | Ledger payments/returns/unapplied credits, independent employees, metadata-only locations, transfers, versioned codes and aliases |
| `npm run test:inventory` | PASS | Existing inventory integrity regression suite |
| `npm run test:implementation-package` | PASS command, incomplete global map | SQL/implementation assertions pass; global report still has 606 mapped-unverified, 22 missing and 2 partial requirements. That mapping is not a More acceptance pass |
| `npm run test:bridge` | PASS | Existing 62 Bridge tests plus migration/bootstrap/shop/import orchestration checks |
| `npm run test:production` with private database URL | PASS | Existing actual local PostgreSQL Production service suite |
| `npm run test:final-redesign` / `test:production:planning` | PASS | Existing catalogue facets and real SQL atomic grouped issues/receipts/conversions/planning/replay |
| `npm run test:sales-refunds` | PASS | Partial/split refunds, credits, source identities, permissions and no duplicate stock effects |
| `npm run test:reviewed-gst`, `test:gst-compliance` | PASS | Tax classifications, effective thresholds, immutable issued/return tax, PDFs and label permission tests |
| New API unauthenticated HTTP checks | PASS | All seven new/expanded scoped read endpoints return 401 without authentication |
| `npm run test:production:workers` | NOT VERIFIED | Explicit isolated URL supplied on retry, but the small legacy Production fixture lacks `production_cost_lines.production_job_id`; suite stops before assertions. New worker read model tested separately against canonical fixtures |
| `npm run test:sales:catalogue` | **FAIL — identity expectation conflict** | Retried against a private full-schema Sales clone. Unchanged test line 114 expects legacy barcode `CAT-CH-01`, while the unchanged catalogue returns the generated SKU `Blue Chanderi Saree-…`. Source comparison confirms the baseline service puts SKU before barcode while its test expects barcode; bare-baseline execution and the remaining assertions are NOT VERIFIED. Reconcile this existing identity expectation before release. Final-redesign catalogue unit and refund/invoice tests pass |
| `npm run test:design-fidelity` | NOT RUN | No script with that name exists in this baseline. New screenshots/reference mapping provide scoped visual evidence; no automated pixel parity gate was invented |

Local rerun:

```sh
PORT=3195 npm run dev:test
MORE_TEST_BASE=http://localhost:3195 npm run test:more:browser
npm run test:more
THREADFLO_MORE_TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55435/threadflo_intelligence_redesign_test npm run test:more:schema
```

The schema suite deliberately refuses non-loopback hosts and any database name other than that explicit fixture. It requires a separately prepared full-schema private database. Browser plugin was unavailable, so repository Playwright was used. Browser fixtures do not claim server authorization or database coverage; those are tested separately.

## Discrepancies and release limits

- **Documented design conflict:** a small `···` Account header control preserves existing users/permissions/team/audit/approvals/documents and numbering/Bridge/help/logout access. There is no fifth More group or thirteenth primary row. The approved header does not draw this required preservation entry point.
- **Protective pricing restriction:** default changes are blocked while legacy pieces would inherit the changed rate. A richer future-receipt price scheduling workflow is **NOT IMPLEMENTED**. This restriction avoids silently repricing pieces or rewriting their price snapshots.
- **Visual parity limits:** native selects, retained account/tax/source editors, real-date/currency precision, long-record content and contextual integrity notices differ from illustrative Figma content. Separate form variants listed above and exhaustive per-state pixel equality are **NOT VERIFIED**. References and runtime captures are supplied for review; no blanket pixel-perfect claim is made.
- **Hosted authorization/provider/printer evidence:** authenticated hosted branch switches, every role permutation, live Tally/Zoho pairing/queues, physical printing and merchant migration rehearsal are **NOT VERIFIED**. Local unauthenticated HTTP and SQL scope denial checks passed.
- **Existing administrative/financial/document services remain accessible.** The simplified main menu does not delete old routes or backend services. Existing WhatsApp/document-settings routes are not promoted in More or Settings.
- **Release gates:** resolve or explicitly accept the unchanged generated-file lint failure, resolve the connected catalogue failure, complete the unavailable worker-directory regression and hosted staging checks, and review the visual differences before promotion. This PR is a draft for review; it must not be described as a completed production deployment.

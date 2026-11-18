# Consolidated implementation status

The 17 November 2026 package is the current product/design authority. Earlier green/Inter prototypes and untracked local design experiments do not override this package. Reference file: `ecM1Kq4dgHe4s4uuesqtK7`, consolidated page `2187:62`.

**Not complete. Do not release or describe this branch as full 630-state parity.** The coverage file is an inventory of implementation candidates, not 606 accepted states. `--require-complete` intentionally fails until functional and screenshot evidence is recorded.

## Working branch and isolation

- Branch: `codex/complete-implementation-package`, based on `435ead7`.
- Worktree: `/private/tmp/threadflo-implementation-package`.
- Original `experiment/jev-design-match` checkout, its modified package.json, and local design/vision experiments were not changed.
- No deployment, hosted migration, live invoice, accounting write, or model inference was performed.

## Implemented in this pass

| Area | Source / route | Change |
|---|---|---|
| Approved foundation | `components/threadflo/approved.css`, `ApprovedIcon.tsx`, `ModuleNavigation.tsx` | Local Manrope variable font + license, Ajrakh tokens, actual exported Figma navigation/search/scanner assets, 390px shell, four tabs, compact control roles. Reference-only simulated device chrome is intentionally omitted. |
| Purchase worklist | `PurchaseHome.tsx`, `/purchase` | All / Drafts / Recorded filters, contextual search/scan, approved header, Return goods and New purchase. Existing capture, outbox, drafts, and receipt identity remain in use. |
| More | `More.tsx`, `/more` | Four approved groups and real Records/Masters/Inventory/Connections destinations. Role-filtered masters remain gated. Intelligence, naming, and owner return approvals remain reachable in Settings. |
| Stock ledger | `StockMovementHistory.tsx`, `/more/stock-movements` | Read-only authorised operational movement records, not a stock-creating editor. |
| Customer selection | `SalesCustomer.tsx`, `CustomerSignIn.tsx`, `/api/sales/customers` | Name required, phone optional, explicit customer choice, identical names remain distinct, no customer OTP flow. Uncertain create retains the original operation identity. Existing historical verification records/services are not deleted. |
| Checkout validation | `lib/server/sales-workspace.ts` | Optional phone is validated consistently at execution; changed supplied phone still requires reselection. Business-user authentication and scope checks remain. |
| Production home | `ProductionWorkspace.tsx` | Jobs / Production Orders / Transfers labels, approved header/search, direct Receive, New Job Issue / Job Receive dock. Historical completed jobs remain reachable through More → Production records. |
| Closed Job Receive | `closed-receipt.ts`, `JobReceive.tsx`, `workspace.ts` | Given − Came back = Consumed per original source unit. New grouped issues persist the closed policy. Backend requires complete unique source reconciliation; unchanged Receive all clears outputs and cannot manufacture transformed output. Historical partial-receive contracts remain readable/unchanged. |
| Output identity/eligibility | `workspace.ts`, `OutputVariantPicker.tsx` | Closed finished outputs link an authorised existing variant with permanent code; received piece units get unique immutable barcodes independently of printing. WIP and customer-owned output cannot be sold. Explicit quality hold is unavailable for sale/reissue. Existing legacy receipt contracts remain supported. |
| Owner return policy | migration `090`, `/api/sales/return-disposition`, `/more/return-approvals` | User decision on 18 Nov: damaged/unsaleable returns need owner approval before availability. Enforced in SQL and API. Held release is audited, revision checked and idempotent; it changes availability, never quantity/barcode or stock movement. |
| Sales stock fence | migration `091`, shared saleable predicate | WIP/custody exclusions enforced both in read-side piece queries and the actual locked invoice confirmation. |
| Sales Order demand core | migration `092`, `/sales/orders`, `/api/sales/orders` | Separate saved demand with customer-master snapshots, ready/custom lines, Make/Source/Later, immutable instruction/revision history, whole-unit validation, explicit cancellation, entity/role checks and stable-operation replay. Browser reload retains an uncertain original save. It creates no reservation, stock movement, invoice or receipt. Advances, media, Production conversion and invoicing are **not integrated**. |
| Contact permission tie safety | `/api/sales/customer-permission` | A withdrawal wins a recorded-timestamp tie. Existing regression exposed nondeterministic equal-time ordering; the fixture now forces that tie explicitly rather than relying on clock speed. No new customer authentication flow was introduced. |

## Coverage

`Threadflo_Screen_Registry.json` and `Threadflo_Wireframe_Index.md` are preserved intact. `coverage.json` includes every one of 631 design frames, including 630 app states and one printable asset; the eight review guides are not app routes.

Generate and validate the inventory:

```sh
node scripts/implementation-coverage.mjs --write
node scripts/implementation-coverage.mjs --require-complete
```

Current classification: 606 mapped but unverified, two partial Sales Order core states, 22 Sales Order workflow states without complete integration, one printable asset. Other broad mappings also contain functional gaps; these counts are not the complete remaining work estimate.

## Actual checks

- `npx tsc --noEmit --incremental false --pretty false`: passed after the initial and second sets of changes; final build also performs type checking.
- `node --import tsx scripts/implementation-package-tests.ts`: passed. Original-unit reconciliation, invalid/fractional values, full-source/output fence, finished-piece identity, WIP/held unavailability, optional phone identity, owner-only release, stale revision, immutable barcode, no second restock and exact replay. Real SQL runs in isolated PGlite.
- `node --import tsx scripts/sales-order-tests.ts`: passed against real SQL in isolated PGlite. Authoritative customer snapshot, optional phone, exact replay after newer revisions, immutable earlier instructions, stale revision, forged quantity/status protection, role/store access and cancellation with **zero** inventory/reservation/invoice/receipt/accounting changes.
- `npm run test:retail`: all five suites passed.
- `node --import tsx scripts/production-planning-tests.ts`: passed, including existing SQL snapshot/CAS commit and legacy partial-receive regression.
- `node --import tsx scripts/purchase-partition-tests.ts`: passed.
- Pre-integration validation (old unpublished migration numbers): full `001`–`088` chain: installed successfully in disposable loopback PostgreSQL, with the existing local auth/storage/pgvector scaffolding. This is not hosted Supabase acceptance.
- Old unpublished `089` also installed successfully on that disposable full-chain PostgreSQL fixture. New `087` null/quality-hold guards were exercised in fresh isolated SQL fixtures. The local PostgreSQL process was stopped after checking; no hosted schema was changed.
- `NEXT_DIST_DIR=.next-package-build npm run build`: passed again including `/sales/orders` and its API; existing lint, Browserslist and Supabase Edge-runtime advisories remain. Subsequent null-condition guards were SQL-tested and type-checked.
- Targeted ESLint: zero errors; exported static SVG `<img>` emits the existing Next image-optimization advisory.
- Browser (Playwright; Browser plugin not available), credential-free localhost with mocked API fixtures, 390×844: Purchase filter interaction; all More groups and record-link identity; Production → direct Receive → Came back 3 → Consumed 17 → Receive all → Consumed 0 → Save draft; Sales → Choose customer without OTP → explicit selection of customer with no phone. No page exceptions or horizontal overflow in the tested More viewport.
- Added browser checks passed: owner held-return pagination, uncertain approval → reload → exact original replay; Sales Order customer selection → custom Source demand → interrupted save → reload → exact original save → explicit cancellation. Domain/database tests are separate from these mocked browser checks; this is not a live browser-to-Supabase acceptance run.
- Screenshots saved outside source at `/private/tmp/threadflo-package-qa/`. Reference and rendered images were inspected. **Visual acceptance is not passed for every changed screen**; see below.

Reproduce the mocked browser checks with a **credential-free** `PORT=3184 npm run dev:test` process, then `npm run test:implementation-browser`. Set `PLAYWRIGHT_BROWSERS_PATH` to the existing local browser installation if needed. The browser script refuses non-loopback servers, mocks all APIs, blocks external requests and writes artifacts to `/private/tmp/threadflo-package-qa` (overridable with `THREADFLO_PACKAGE_QA_DIR`). This is not a substitute for staging end-to-end acceptance. Job Receive starts with blank returned quantities; confirmation stays disabled until each source is explicitly reconciled or Receive all is chosen.

## Remaining implementation and acceptance gates

1. First-class Sales Order demand core is implemented, but the full workflow remains incomplete: advances, private media, eligible actual-stock matching, partial invoicing, source-specific advance allocations, and linked Production conversion. Existing Production's legacy confirmed-visit conversion is **not** the new saved-demand link and must not be presented as that integration. Saved-order UI is deliberately classed partial, not accepted parity.
2. Customer-owned alteration intake/service invoice/handover transitions and reference-to-actual-article history need complete independent flows.
3. Return, refund-payable settlement, store-credit redemption, exchange and amount-only correction branches need review and end-to-end evidence against the new package. Existing functionality is not proof of the new acceptance contract.
4. Production shared physical output attribution, material-value pools across mixed-unit outputs, WIP carried-value/reissue accounting, attachment revision/audio/video interruptions, and closed issue finalization need complete integration and race checks. This pass does not claim verified costing or all media states.
5. Transfer in-transit/arrival is not implemented by the existing immediate stock-move operation. Do not relabel an immediate move as an in-transit transfer.
6. Employee creation/app-access separation, inline master return context, supplier accounts, all master editors, minimal Item listing, complete original/generated document identity and printing/share adapters need state-specific audits and implementation.
7. The existing configurable tax code has not been certified against date-appropriate HSN/SAC/GST eligibility or the complete new charge/discount/place-of-supply contract. No classification/rate was inferred from a Figma example. This remains an explicit compliance gate.
8. Sales still contains earlier catalogue/cart layout. Purchase/Production details and many sheets retain earlier geometry/copy. All 630 states need evidence at reference size, responsive checks, keyboard/focus/back-context checks and asset-slot verification. A font/palette change is not visual parity.
9. New migrations `090`–`092` must be staged and tested in the real target schema before deployment. Hosted database, real-device camera/barcode/native share/printing, installed Windows Bridge transport and live accounting acceptance remain untested.

## Visual mismatch ledger

- Approved Manrope, exact exported bottom-nav assets, Ajrakh and four-tab active state are now in use; earlier hard-coded green/Inter overrides were removed/tokenized.
- More group order, row density and direct record destinations were aligned; original device-status sample is excluded from operational UI.
- Purchase filters/search/action priority were aligned; dynamic record values are real worklist data, not copied supplier fixtures. Remaining card spacing/copy/action-menu differences need another comparison pass.
- Production duplicate wordmark header, old tab names and one-button dock were removed. Receive uses the new arithmetic but details/cards/secondary copy still require exact consolidated-screen parity.
- Sales customer OTP entry was removed, but the surrounding Sales shell/catalogue has not yet been rebuilt to `2188:13386`.
- New Sales Order worklist/form use the native `2188:13512` / `2188:22749` header, 18px content insets, 50px neutral reference slots and exact exported 21px back asset. They remain partial: no advance row/Production transition yet, no private media, and per-line editors/revision controls still need all-state parity. Screenshots use actual fixture quantities/names, not copied Figma values.

Do not mark the package complete until these gates and the per-node coverage acceptance are resolved with actual evidence.

## Main integration (18 November 2026)

Latest main includes reviewed GST, shared-record visibility and Living Map migrations 087–089. This branch's unpublished migrations were renumbered to 090–092 to avoid collisions. Existing main protections are preserved during integration. Notion is not connected in this session; no newer Notion workflow decisions could be independently verified. The package remains explicitly incomplete.

Integrated `4fd5da2` without overwriting GST buyer metadata/review, private draft checks, store refresh, or the final grouped-receipt guard. The UI now sends `finalReceipt:true`; the domain retains main's single final receipt identity and server-side consumption calculation. The new owner-policy SQL was also tested after main's reviewed-GST migration.

Post-merge checks passed: TypeScript; implementation-package domain/SQL checks; all five retail suites; Production planning; receipt partitioning; reviewed GST (including migration 087/atomic issue/return); GST compliance; performance regressions; and the production build. The mocked browser suite passed on localhost at 390×844 plus 320/1280px responsive checks, with no page exceptions. Browser plugin was unavailable, so regular Playwright was used. Existing lint/image/Edge-runtime/Browserslist warnings remain. These checks are not hosted end-to-end acceptance, and the full-package acceptance gate remains intentionally incomplete. No hosted migrations were applied.

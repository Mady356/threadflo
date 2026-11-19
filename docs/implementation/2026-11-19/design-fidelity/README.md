# Canonical design fidelity — review checkpoint

Branch: `codex/enforce-design-fidelity`, based on main `92e45fb80ae5aeeb88ba11bee993c146b717b69c`. The original dirty `experiment/jev-design-match` worktree was not changed or staged. No deployment, live document, inventory movement, accounting entry or schema mutation is part of this branch.

Authority: the latest explicit Design Agent request and the actual Figma file `ecM1Kq4dgHe4s4uuesqtK7`. Settings `2268:229`, Filters `2268:237`, Workers `2188:12371`, and Action V2 `1736:234` take precedence over older screenshots. Notion HQ again returned unavailable/404; no additional HQ decision was independently verified. No design concept was generated: the approved design is the reference.

## Implemented changes

- Shared `Button`, `ActionLink`, `IconButton`, `NewAction`, `TaskHeader`, `DirectoryRecord`, `NavigationRow` and compact `Sheet` are mapped to canonical Figma nodes in [the component inventory](COMPONENT_INVENTORY.md). Primary/secondary/contextual/destructive/navigation controls retain native button/link semantics. Directory New actions are 90×44, not oversized icon buttons.
- Removed legacy `.tf-button`/`.tf-primary` appearance declarations across feature stylesheets rather than adding another override layer. `approved.css` owns their appearance; features retain layout only. Removed the obsolete anchored-filter CSS and duplicate Sales-card/people-row rules. Manrope and the Ajrakh palette are defined centrally, with old token names retained as compatibility aliases. The obsolete 65px navigation-height override is removed.
- Sales cards now tolerate missing/broken photos, long names, unavailable stock and unknown prices. Unavailable Add actions are disabled. Unknown prices are not shown as ₹0, including in Item details; `add()` also guards that path. A genuinely known zero price is not classified as missing. The existing item-details destination remains available for review. No stock source, variant identity, wholesale approval, pricing calculation or transaction service was replaced.
- Restored the bottom sheet: 390×484 summary at a 390×844 viewport, native exported icons, seven existing dynamic facets, internal facet Done/Back and explicit summary Show items. Closing/escape/backdrop discards staged choices; applied filters, cart and selling source persist. Numeric prices, OR/AND semantics and location/channel logic remain the existing domain functions. Modal focus is trapped even across facet transitions and busy states.
- Workers, Suppliers, Customers and Employees now share directory rows instead of independently styled copies. Workers/Suppliers retain search, return URLs, authorized editors and code/type filters. Employee retry now clears a recovered error banner. Items and Godowns use the same compact creation action.
- Settings displays Naming logic only. More retains authorization-gated administration, permissions, approvals and Bridge, plus Connections and logout. The obsolete Settings fallback is removed. Settings no longer fetches Bridge context merely to render Naming logic.
- Purchase home uses the shared task header and primary New purchase action. Jobs' Receive uses the outlined contextual action. Existing navigation, selection, batch review and idempotent receive logic are retained.

## Operational routes

| Route | Concrete implementation |
|---|---|
| `/sales` and `/sales/record-sale` | `sales/SalesCatalogue.tsx`, `CatalogueFilters.tsx`, existing `SalesWorkspace.tsx` |
| `/more/settings` | server route and `Admin.tsx` minimal Settings |
| `/more` | `More.tsx` retained destinations and permissions |
| `/more/karigars`, `/more/suppliers` | `MasterRecords.tsx`, shared directory components |
| `/more/customers`, `/more/staff` | `Customers.tsx`, `Employees.tsx`, shared directory components |
| `/more/products`, `/more/locations` | `ItemMasterV2.tsx`, `Godowns.tsx` header actions |
| `/purchase`, `/more/purchases` | `purchase-entry/PurchaseHome.tsx` shared actions/header |
| `/production` | `production/JobListCard.tsx` contextual Receive; shared button normalization |

Shared typography/action changes also reach other operational routes. That is not evidence that every such route has been visually accepted.

## Verification and reproducibility

Environment: macOS, installed Node/dependencies, Next.js 15.5.19, installed Google Chrome via Playwright, `npm run dev:test` on `localhost:3192`. The Browser plugin is unavailable, so regular Playwright was used. The test server explicitly blanks database credentials. Browser fixtures block external requests and use fictional records; they exercise actual operational routes, not design-review mocks. This is **mocked HTTP/browser integration**, not connected production acceptance.

```sh
npm run test:design-fidelity
npx tsc --noEmit
npm run build
CHROMIUM_PATH='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' FINAL_TEST_BASE=http://localhost:3192 FINAL_TEST_OUT=/private/tmp/threadflo-fidelity-qa/regression node scripts/final-redesign-browser-tests.cjs
CHROMIUM_PATH='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' node scripts/design-fidelity-browser-tests.cjs
DESIGN_AUDIT_OUT=/private/tmp/threadflo-fidelity-qa/css-inventory.json node scripts/design-fidelity-audit.cjs
node scripts/design-fidelity-comparisons.cjs
```

- Static audit: 37 CSS files, 533 TSX files; no operational Inter/Georgia declarations, unregistered shared action roles, shared action appearance outside its owner, or superseded anchored implementation. Inventory also records colours, spacing values, `!important`, component usage, native controls and inline visual declarations for continued triage. These counts are not a list of visual defects or proof of parity.
- `test:design-fidelity`: static guards and existing same-variant/OR/AND/channel/price/location/clear domain tests pass, plus actual PGlite Production SQL rollback/replay/source-isolation tests. No migrations were changed.
- Typecheck and production build pass. The build retains pre-existing Browserslist/webpack/Supabase Edge-runtime warnings. Scoped changed-TSX lint has no errors; native SVG/photo `<img>` warnings remain and were not suppressed.
- Repository-wide lint still reports **2 errors and 131 warnings**. Both errors are in the unchanged archived `design_handoff_purchase_invoice/support.js`: deprecated `ReactDOM.render` (line 198) and assignment to `module` (1215). They are not suppressed or reported as a clean lint run.
- [Browser state results](browser-states.json): directory populated/empty/loading/error/retry, correct New/editor/cancel behavior, code search, minimal Settings, retained admin destinations, long-name details, unavailable stock, missing/broken photos, missing-price review and disabled Add, pass toggles, filter staging/keyboard focus and dismissal.
- [Cross-module regression](browser-regression.json): Purchase unfinished-only/history/resume, Jobs zero/one/multiple selection and deselection, no selection/review writes, independent original units, lost-acknowledgement/refresh/same-request retry, seven Sales facets/sort/cart retention/Orders, 360/390/412/1440 and keyboard-height bounds, Godown create/detail/edit/list and stable identity/no stock effects.
- `test:sales:catalogue` connected suite was **not run successfully**: it requires an explicitly isolated PostgreSQL Sales fixture. It correctly refused the unconfigured environment. No hosted database was substituted.

The exact tested source commit is recorded in the PR; evidence/documentation may be a separate subsequent commit. See [visual comparisons](VISUAL_COMPARISONS.md), including intentional differences and unverified states.

## Remaining release gates — not full-system parity

1. Connected authentication/API/Supabase acceptance and Safari/iPhone testing remain. The remote catalogue's server-error/loading refresh states are not certified by this local-mode browser fixture; directory HTTP failure/retry is covered.
2. The separate [27-finding checklist](../../2026-11-18/CORRECTION_MATRIX.md) remains open. This branch does not implement the unfinished checkout/order/returns/composer workflows documented there, or certify all 630 prototype states.
3. The static inventory still contains 242 literal colours, 192 `!important` declarations, 475 spacing values and 19 inline visual declarations across the complete frontend, including archives/internal/marketing/print and feature-specific states. Those need state-specific reconciliation; this branch does not blindly remap semantic colours or call every native selection control an action-style defect.
4. Supplier/worker full forms and linked history, all Items/New/photo states, multi-variant cart/checkout and every Production WIP/hold/shared-output detail have not received fresh frame-by-frame acceptance. Their existing operational behavior is retained. No full-system visual-parity claim is made.

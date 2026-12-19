# Threadflo V3 design system — Phase 0–3 record

Branch `feature/v3-design-system` from `origin/main` `12b1b97d` (the verified production baseline).
Figma file `ecM1Kq4dgHe4s4uuesqtK7`, foundations `2974:371`.

## Current verification

The worktree now has isolated local Supabase, authenticated Purchase and Production captures, and a state-by-state register covering all 595 approved frames. The baseline findings below describe the earlier environment. [Current evidence and outstanding discrepancies](parity/README.md)

## Phase 0–3 status at the original checkpoint

Phase 1 is settled from real Figma values (read through the Figma MCP): one 74px home header, the module tab role, the More group label, search, Action V2, the compact contextual action, the selection circle and the task footers are tokens in `app/globals.css`, measured on the routes that render locally.
Phase 2 applies the shared system to every screen that renders locally: white V3 screens, one 76px task header, 52px search, the 20px gutter, flat More rows and the V3 catalogue price.
Purchase and connected Production screens are still **BLOCKED** locally because no operational backend is available (see Environment). Screen-specific restructuring (for example the Sales invoice index) is listed below, not done.

## Environment findings (pre-existing on main, not introduced here)

| Finding | Evidence | Effect |
| --- | --- | --- |
| ~~Figma is view-only and anonymous.~~ Resolved: the Figma MCP now reads the file. | `get_metadata` / `get_design_context` on `2974:371`, `554:152`, `2939:357`, `1736:209` and the module boards | Frame values below are read from Figma, not inferred. |
| `npm run dev:test` has no operational backend. | `/purchase` renders only "Operational backend is not configured. Retry". | Purchase and connected Production states cannot be rendered. |
| `npm run dev:comms` (local Postgres) fails while seeding. | `CommsError: Automatic messaging is disabled` at `scripts/communications-dev-seed.ts:25` | The only local database entry point is broken on main. |
| `npm run test:design-fidelity:browser` fails on main. | It expects the heading `Workers` on `/more/karigars`; the app now says `Job workers` and its contacts API returns 503 without a backend. | The existing browser suite cannot pass locally until it is updated or given a backend. |

## CSS precedence (operational shell)

`components/threadflo/Shell.tsx` imports, in order: `threadflo.css`, `navigation-feedback.css`, `retail/retail.css`, `foundation.css`, `prototype-fidelity.css`, `prototype-states.css`, `approved.css`, `corrections.css`, `final-redesign.css`. Module CSS (for example `sales/sales-v2.css` and the `production/*.css` files) loads afterwards through component imports.

Baseline static inventory: 83 CSS files, 256 literal colours, 1,420 font declarations, 200 `!important`.
Colour tokens in `app/globals.css` already matched V3; `retail.css` `--brand-*`, `--fg-*` and `--font-*` are aliases of `--tf-*`, not a second theme.

## Phase 1 changes

- `app/globals.css` now holds the only V3 type-role and geometry tokens: `--tf-type-module|task|section|item|body|action|support`, `--tf-space-14`, `--tf-space-5`, `--tf-gutter`, `--tf-touch`, `--tf-search-height`, `--tf-action-height` and `--tf-context-action-width`.
- About 40 restated literal module and task title fonts across 26 CSS files now reference `--tf-type-module` or `--tf-type-task`.
- Legacy 28px/400 titles were moved to the tokens in `threadflo.css`, `production.css`, `purchase-entry.css` and `retail.css`.
- The home-header title row is 44px and vertically centred (`approved.css`), so title and header action stay aligned without relying on line-height.
- "New sale" uses the action role (13px/500 instead of 12px/500).
- `scripts/design-fidelity-audit.cjs` fails on any literal module or task title font in operational CSS. It caught a missed `.tf-app h1` before passing.
- `scripts/v3-design-measure.cjs` renders module homes at 320, 360, 390, 430 and 1280px and records computed type, control size, off-palette colours and overflow.
- The Tailwind `font-body` and `font-display` (Inter) classes are unchanged. Their consumers are owner, legacy and customer surfaces only.

## Figma values settled in Phase 1 (read via the Figma MCP)

| Item | Figma node | Figma value | Token / owner |
| --- | --- | --- | --- |
| Home header | `554:156`; instances `2940:22551`, `2956:26636`, `2965:33123` | 74px on every module home; padding 15/16/12; title 22/600 | `--tf-home-header-height`; `approved.css` base rule, title `--tf-type-module` |
| Task header | `2974:460` | 76/81px reference | Unchanged (task headers are Phase 2) |
| Module tabs | `2956:26732` Sales, `2940:22556` Production | 44px, radius 9, 11px: 400 idle and 600 selected on primary fill | `--tf-type-tab`, `--tf-radius-tab`. 11px is the approved value, not an error. |
| More group label | `2965:33129` | 15/600, muted (the section role) | `--tf-type-section` in `approved.css`; the duplicate in `more.css` is removed |
| Search | `1026:209`, `2956:26646` | 52px, radius 12, 1px border, 44px scan action | `--tf-search-height`, `--tf-radius-input` |
| Primary and secondary action | `1736:210`, `1736:216` | 48px, radius 14, 13/500 | `--tf-action-height`, `--tf-radius-action` on `.tf-button` |
| Compact contextual action | `2947:369` | 200×44 secondary, right-aligned under search | `--tf-context-action-width` × `--tf-touch` |
| Selection | `2939:369` in row `2939:367` | 22px circle in a 24px slot; 1.5px primary ring, solid primary when selected | `--tf-selection-size`, `.tf-selection-circle` |
| Task footer | `2939:414` single, `2939:400` double | Card; padding 12/20; gap 8; 72 / 128px | `foundation.css` canonical rule on space and gutter tokens |

Duplicates removed rather than adding layers:
- Home-header height overrides: More 93px and 82px, Sales 94px, Production `pr-workspace` 97px, and the redundant Sales `sv-workspace` rule.
- Five restated module-title font rules. The title font now lives once, on the base header title.
- More group-label font and colour, previously restated.
- The Purchase/Production footer padding and gap overrides (`prototype-fidelity.css`, `purchase-home.css`).

The Production loading state now uses the shared `HomeHeader` instead of a 56px transparent `pr-header`. Its content carries the 20px gutter: the prototype shell zeroes section padding.
`component-map.ts` registers `HomeHeader`, `ModuleTabs`, `MoreGroupLabel`, `CompactHomeAction`, `SelectionCircle` and `TaskFooter` with their node IDs.

## Measured results (`v3-design-measure.cjs`, local test mode, 320 / 390 / 430 / 1280)

| Route | Home header before → after | Other measurements after | Horizontal overflow |
| --- | --- | --- | --- |
| `/production` (loading state; no backend) | 56px transparent `pr-header` → 74px shared header | Status, search and card at the 20px gutter (x=0 before); search 52px, radius 12 | 0 |
| `/sales` | 94 → 74px | Sell tab 171×44 at x=20, radius 9, 11px/600 on primary, 12px below the header (`2956:26732`); 14px inline margins below 360px are unchanged | 0 |
| `/more` | 93 → 74px | Group labels 11px/600 → 15px/600 muted | 0 |
| `/purchase` | not rendered (no backend) | — | — |

Controls mounted inside the running app with their real classes, at 390px:

| Control | Result |
| --- | --- |
| Single and two-action footers | 12px 20px padding, 8px gap. Height 73 and 129px: Figma's 72 and 128 plus the retained 1px top border. |
| Primary and secondary actions | 350×48, radius 14, `#8b9ec4` and `#e2e7ef` |
| Compact contextual action | 200×44, radius 14, `#e2e7ef` |
| Selection circle | 22×22, primary ring unselected, solid primary selected |

Screenshots compared with Figma frames `2940:22547`, `2956:26634` and `2965:33119`. The Figma frames include a 32px device-status bar, which the web app does not render. Headers, tabs and gutters line up.

## Phase 2: shared system applied to the renderable screens

| Item | Figma evidence | Before → after (measured at 390, local test mode) |
| --- | --- | --- |
| Screen background | Every V3 frame is white; paper appears only in the 32px preview status strip. Pixel histograms: `2940:22547`, `2956:26634`, `2965:33119`, `2965:33714`, `2940:22772`, `2931:22227`. The older approved frame `2435:4388` used `#f9f8fa`, so this is a V3 change. | Paper → white via `--tf-screen` on the shell, Sales (home and task containers) and Production. The desktop page outside the 390px column stays paper. Purchase containers and the flow pages still paint paper (not rendered locally). |
| More home rows | `2965:33127` (8px padding, 20px gutter, 8px group gap); row `2965:33105` (44px, 14/500, 16px chevron, full-width divider, no card) | Cards with 42px rows at 13/500 → flat 44px rows at 14/500. One owner in `approved.css`; group-only copies removed from `more.css`. The Account sheet keeps the generic `.more-home` list style. |
| Task header | `554:164`; directory `2965:34550`. V3 tallies: Sales 129×81 and 11×76; More 113×76 "Screen header"; directories 76 | `.tf-task-header`, `.more-task-header` and `.wf-task-header` share `--tf-task-header-height` (76px) and 16 / gutter / 14 / 16 padding. Removed 82px pins (directory, More, people, supplier account, exchange, custody, invoice safeguard, checkout recovery, Production records, Purchase records) and 74px pins (Sales fulfilment, order invoices, handover, piece task, cancellation, issued records and index). Product details keeps its genuine 74px V3 variant (`2956:27109`). Nine More task screens measure 82 → 76. |
| Header action | `2965:34550`: "+ New" 90×44 at x=280 | Right inset 16 → 20 (on the gutter). |
| Search | 74 of 79 V3 searches are 52px (`2967:40751`, `2967:41401`, `2965:33714`). 44px is only in the Item Master search states R33–R36, and 48px only in one alias-code search. | Directory density 48 → 52; item density 44 → 52; `.wf-people-search` 48 → 52; invoice index 44 → 52. Density classes remain but no longer change height. |
| Content gutter | 20px (`2974:458`) | Directory and More bodies 16/18 → 20 (`.more-body`, `.wf-master-body`, Items `.tf-body`, `.ms-surface`, invoice index). Every renderable directory search now sits at x=20, 350 wide. |
| Catalogue price | `2956:26714`: 12/400 muted | 12/500 ink → `--tf-type-support`, muted (known or unknown price). The out-of-stock chip is confirmed 10/500 (`2956:26712`), and its inset moves 8 → 9px. |

Verified with no horizontal overflow at 320px on /production, /sales, /more, /sales/history and nine More task screens. `v3-design-measure.cjs` reports no off-palette rendered colours and no touch targets under 44px on the three module homes at 320, 390, 430 and 1280.

Later additions, 28 Nov 2026:
- **Sales card reactions:** Figma restored the like/dislike reactions (`2956:26715`, `2956:26719`; all 72 frames in the Sales board are visible again, and nothing else in the board changed). The app already matched the 44px target, 32px chip and 17px icon; its 1px inset now matches too.
- **Item Master palette:** `components/passport/item-master.css` used a pre-V3 local palette (`#fafaf8` screen, `#e6e5df` lines, `#5c6f95` blue, `#747c91` muted). Those values, and their 22 literal copies, now resolve to V3 tokens. It was the only off-palette colour on the renderable routes.

Open items are listed under [Outstanding discrepancies](#outstanding-discrepancies).

## Screen-family classification

| Family | Figma | Status | Evidence / gap |
| --- | --- | --- | --- |
| Foundations: colour | 2974:371 | PASS (rendered routes) | Tokens match the board; screens are white per V3; no off-palette rendered colours on Production, Sales or More. Purchase and flow containers still paper (not rendered). |
| Foundations: type roles | 2974:371 | PASS (rendered routes) | Module title, section and tab roles are Figma-verified and tokenised. 11px tabs are the approved value (`2956:26732`, `2940:22556`). The Sales 10px/500 label is the approved out-of-stock chip (`2956:26712`). |
| Home header geometry | 554:152 | PASS (Production, Sales, More); BLOCKED (Purchase) | 74px at all four widths; one owner rule. Purchase uses the same `HomeHeader` but cannot render. |
| Shared components: search, Action V2, compact contextual, selection, footers | 2939:357, 1736:209 | PASS (mounted and on directories) / BLOCKED (in context) | Geometry measured on real classes. Search is 52px on every renderable directory. In-context screens (job receive, piece selection, task footers) need connected data. |
| Task header geometry | 554:164 | PASS (nine More task screens, Sales invoices); BLOCKED (Sales orders, Purchase, Production tasks) | 76px with 16/20/14/16 padding; one token for three header implementations. |
| Production home | 2940:22546 | PARTIAL | Loading state header and gutter fixed. The connected home (tabs, Job Receive, rows, footer) is blocked without a backend. |
| Sales home / catalogue | 2956:26633 | PASS | Header, tabs, white screen, card shell, image well, name, price and chip match `2956:26706` within 2px. Like/dislike reactions match the restored Figma (`2956:26715`, `2956:26719`; all 72 frames visible): 44px target, 32px chip, 17px icon, 1px inset. |
| More home | 2965:33118 | PASS | Header, labels, flat 44px rows, gutter and white screen match `2965:33119` within 2px at 320–1280. Minor: Connections toggle glyph. |
| More directories and records | 2965:33118 | PARTIAL | Header 76, search 52 and gutter 20 match. Row content needs backend data to compare. |
| Sales invoices index | 2965:33714 | PARTIAL | Header, search and gutter match. Markup follows the older `2548:13218` (needs a TSX change). |
| Purchase (all) | 2931:22226 | BLOCKED | No local operational backend. Footer and return-action widths are tokenised but not rendered. |
| Bridge (all) | 2973:98491 | BLOCKED / not started | Phase 6. Open draft PR #44 already redesigns Bridge desktop and must be coordinated. |

## Phase 3: remaining shared surfaces (28 Nov 2026)

| Item | Figma | Change |
| --- | --- | --- |
| Task-header pins, second sweep | `554:164` | A multi-line scan found 20 more feature rules restating task-header geometry (74, 75, 77, 80 or 81px; 15–18px padding; borders removed). Production: demand planning, fulfilment plan, job issue entry, amendments, issue, plan, plan record, transfer, consolidated task. Sales: advance management, amount correction, customer linked account, minimal return, order revision, cart task, correction, order editor, source order, credit account. These rules now keep only layout (`flex: none`) and use the shared header. Exceptions kept on purpose: Sales product details (V3 74px variant `2956:27109`) and the Purchase camera overlay (a 52px capture header, not a task header). `.final-task-header` uses the same token. |
| Sales invoices index | `2965:33714` | Status tabs are Action V2 instances (44px, radius 14, primary when selected, secondary-soft otherwise, 13/500, 8px gap). The count line uses the section role (`2939:397`). Rows are flat operational record rows (`2939:358`: 14/500 title, 13/500 value, 12/400 muted detail, divider instead of a card). |
| More "Connections" toggle | `2965:33105` | The text glyphs are replaced by Figma's exact 16px Down/Up assets (`public/approved/icons/compact-nav-{down,up}.svg`). The directory-mode link uses the shared row chevron. |
| Browser suites | — | Updated the expectations that encoded pre-V3 geometry: `/more/karigars` heading "Job workers"; invoice index (x 20, width 350, 52px search, rows ≥ 44px); task headers 74 → 76 (cancellation, handover, order, order-invoice quantities, collection, fulfilment overview), exchange 82 → 80 (with a context line), More home 93 → 74; collection content offset +2px. **These suites need a backend and were not run** (syntax-checked only). |

Verification for this phase:
- `npm run test:design-fidelity` passes (`evidence/test-design-fidelity.txt`) and `tsc --noEmit` is clean.
- ESLint shows 0 errors and 2 `no-img-element` warnings, matching the pattern `Row` already uses.
- All 32 captures in `evidence/homes` and `evidence/tasks` show no overflow, no off-palette colours, no targets under 44px, 74px home headers and 76px task headers.

Environment note: on 28 Nov 2026 at 00:15 the shared `node_modules` in the main checkout was emptied by something outside this session. This worktree now has its own `npm ci` install from the unchanged lockfile, and the main checkout was not touched.

## Evidence (`evidence/`)

Everything below was captured in local test mode (no database, fixture owner) with `scripts/v3-design-measure.cjs`. Re-run it against the `v3-design` preview on port 3192 to reproduce.

| Folder | Contents |
| --- | --- |
| `evidence/homes/` | Production, Sales and More homes at 320, 390, 430 and 1280. `measure.json` holds computed type, header, tab, group-label, search and status geometry, off-palette colours, small targets and overflow. |
| `evidence/tasks/` | Nine More task screens and the Sales invoice index at 320 and 390, with the same `measure.json` fields. |
| `evidence/figma/` | Figma renders used for comparison, named by node: `2940:22547`, `2956:26634` (with the restored reactions), `2965:33119`, `2965:34548`, `2965:33714`, `2940:22772`, `2931:22227`. They include the 32px preview status strip, which the app does not render. |
| `evidence/test-design-fidelity.txt` | `npm run test:design-fidelity` output for the committed tree. |

## Outstanding discrepancies

| Area | Figma | Gap | Why it is open |
| --- | --- | --- | --- |
| Sales invoices index | `2965:33714` | Tabs, count line and rows now use V3 roles. Still different: the header says "Invoices" with an eyebrow and 19px heading below it (V3 header: "Sales invoices"), and there is a footer dock ("Invoice records · Show outstanding") with an 18px inset that V3 does not show. | The footer action and these headings are asserted by three backend-only browser suites and carry the outstanding and recovery behaviour. Changing them needs those suites to run, or an owner decision to drop the dock. |
| Item Master tints | `2965:33118` section 02 | 17 literal soft tints and status greens remain in `item-master.css`. | Item Master screens need backend data to compare; only the error state renders locally. |
| Purchase (all screens) | `2931:22226` | Containers still paint paper; tokens are applied but nothing is rendered. | No local operational backend (`dev:comms` seed fails on main). |
| Connected Production, Sales orders, issued records | `2940:22546`, `2956:26633` | Header pins removed and tokens applied, but these screens have not been rendered or compared. | Need backend data. |
| Task footers in context | `2939:400`, `2939:414` | Measured only as mounted components: 73 and 129px, Figma's 72 and 128 plus the retained 1px top border. | Real footers appear only on data-backed task screens. |
| Bridge | `2973:98491` | Not started. | Draft PR #44 already redesigns Bridge desktop and must be coordinated first. |
| Browser suites | — | Expectations updated to V3 in Phase 3 but not run. | Every browser suite needs a backend (the contacts, sales and production APIs return 503 locally). |

## Shared component inventory (files using each)

`Button` 178, `Sheet` 86, `TaskHeader` 60, `Photo` 34, `Empty` 33, `Screen` 32, `PrimaryActionBar` 26, `SearchInput` 26, `Row` 23, `Field` 21, `Alert` 18, `ActionLink` 15, `IconButton` 11, `NavigationAction` 11, `Badge` 10, `EditableField` 9, `HomeHeader` 6, `NewAction` 5, `TertiaryAction` 5, `DirectoryRecord` 3, `SearchEntry` 2, `QuantityInput` 2, `InlineAddAction` 2, `RecordList` 1, `LocationPicker` 1, `NavigationRow` 1, `AppHeader` 1, `EditableActionField` 1.
`components/threadflo/design-system/component-map.ts` is the existing frame-to-component registry; extend it rather than starting a new one.

## Needed to continue

1. ~~Readable Figma access.~~ Done: the Figma MCP reads every frame used above.
2. A working local operational backend: repair the `dev:comms` seed, or provide another seeded local database, so Purchase and connected Production and Sales states render.
3. ~~Stale `/more/karigars` expectation~~: updated in Phase 3, along with the other pre-V3 geometry assertions (not yet run).
4. ~~More home rows and the Sales catalogue comparison~~: done in Phase 2.
5. ~~Sales card reactions~~: Figma restored them on 28 Nov 2026 and the app matches; this is no longer a difference from Figma.
6. ~~Connections chevron icon~~: done in Phase 3. Sales invoice index: the roles are done; the title, eyebrow and footer dock need the backend suites or an owner decision.
7. With a backend: render Purchase, connected Production and Sales order and issued screens, and finish the white-screen sweep on the Purchase and flow containers.

## Phase 4 (in progress, 28 Nov 2026)

Testing environment:
- **Production:** real local database through `dev:comms`, a private per-worktree Postgres cluster on 55432 with the app on 3193. Its seed now respects the automatic-messaging policy (`44e8909d`) instead of failing.
- **Purchase, Sales and More data:** a full local Supabase stack would need Docker plus the Supabase CLI (Docker daemon is off, disk is 96% full). These modules are rendered through the repository's fixture-HTTP browser suites.

Browser suites run against the worktree (`FINAL_TEST_BASE=http://localhost:3192`):
- **PASS:** invoice, invoice recovery (both modes), cancellation, collection, customer navigation, fulfilment overview, handover, order, order-invoice quantities.
- **Design fidelity:** passes Job workers, Suppliers, Customers, Employees, Godowns and Items. It fails at Settings on a pre-existing expectation, the pre-V3 `.tf-settings` link layout.
- **Exchange:** blocked; it needs Figma illustration fixtures under `/private/tmp/threadflo-sales-v2-qa/exchange/assets`, which aren't present.

Founder decisions implemented on the Sales invoice register:
- the title is "Sales invoices";
- section headings follow V3 (`2965:33714`, `33764`, `33805`, `33846`, `33887`);
- the Show outstanding footer is gone, and the Outstanding filter remains;
- Clear search is always available in the field;
- rows are V3 record rows;
- recovery panels, retry and paging are unchanged.

Shared-component fixes found by rendering:
- **NewAction:** V3 secondary, content-sized from 90px. "+ New item" on Items measures 117px.
- **People directories:** Customers, Employees, Job workers and Suppliers use V3 record rows, with no initials avatar.
- **Context lines:** removed 11 duplicate task-context rules that added 2–4px; the exchange header measured 84px and is now 80.
- **Production home:** 8px rhythm, white screen, and the shared 72px footer with a 48px action (measured on real data).

Open items:
- **Production Jobs rows:** V3 uses flat 61px record rows (`2940:22578`); the app shows 158px job cards with per-row Receive buttons. This needs a markup decision.
- **Worker codes:** V3 shows codes like KAR-021, but the data model has no worker-code field.
- **Bridge:** PR #44 targets `fix/deferred-refund-and-restart-recovery` (a finance fix plus a migration), so integrating it needs authorization. This branch touches no Bridge files.
- **595-state registry:** all 595 frames are counted (Purchase 113, Production 71, Sales 156, More 203, Bridge 52); the per-state registry is not built yet.

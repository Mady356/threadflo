# Threadflo V3 design system — Phase 0 and Phase 1 record

Branch `feature/v3-design-system` from `origin/main` `12b1b97d` (the verified production baseline).
Figma file `ecM1Kq4dgHe4s4uuesqtK7`, foundations `2974:371`.

## Status in one line

Phase 1 typography tokens are consolidated and measured on the routes that render locally.
Per-frame Figma parity is **BLOCKED**: this session can only view Figma anonymously, with no inspect and no readable frame detail.
Purchase and connected Production screens are **BLOCKED** locally because no operational backend is available (see Environment).

## Environment findings (pre-existing on main, not introduced here)

| Finding | Evidence | Effect |
| --- | --- | --- |
| Figma is view-only and anonymous in the browser pane. There is no Figma connector, no plugin API and no Dev Mode. | "Sign up to comment, edit, inspect" banner; `typeof figma === "undefined"` | Frame-level values (header heights, row geometry) cannot be read. Only the foundations board was legible, and it matches the brief's tokens. |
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

## Measured results (`v3-design-measure.cjs`, local test mode)

| Route | Module title before → after | Horizontal overflow | Off-palette rendered colours |
| --- | --- | --- | --- |
| `/production` | 28px/400 → 22px/600 | 0 at all widths | none |
| `/more` | 24px/600 → 22px/600 | 0 | none |
| `/sales` | 22px/600 (title now aligned with "New sale") | 0 | none |
| `/purchase` | not rendered (no backend) | — | — |

## Screen-family classification

| Family | Figma | Status | Evidence / gap |
| --- | --- | --- | --- |
| Foundations: colour | 2974:371 | PASS | Tokens match the brief; no off-palette rendered colours on Sales or More. |
| Foundations: type roles | 2974:371 | PARTIAL | Module and task titles are tokenised and measured. Off-scale text remains: Sales tabs 11px, a Sales 10px/500 label, and More group labels 11px/600. Figma-verified values could not be checked. |
| Home header geometry | 554:152 | PARTIAL | Five competing header heights remain (74, 82, 93, 94, 97px); the approved height needs readable Figma. |
| Production home | 2940:22546 | PARTIAL | Title fixed. The loading state has no 20px gutter (content sits at x=0). Connected states are blocked. |
| Sales home / catalogue | 2956:26633 | PARTIAL | Header aligned; tab and filter typography is unverified. |
| More home | 2965:33118 | PARTIAL | Title fixed. Group labels are 11px, outside the V3 scale, and need a Figma check. |
| Purchase (all) | 2931:22226 | BLOCKED | No local operational backend. |
| Bridge (all) | 2973:98491 | BLOCKED / not started | Phase 6. Open draft PR #44 already redesigns Bridge desktop and must be coordinated. |
| Shared components, controls, rows, footers | 2939:357, 1736:209 | NOT STARTED | Inventory below. |

## Shared component inventory (files using each)

`Button` 178, `Sheet` 86, `TaskHeader` 60, `Photo` 34, `Empty` 33, `Screen` 32, `PrimaryActionBar` 26, `SearchInput` 26, `Row` 23, `Field` 21, `Alert` 18, `ActionLink` 15, `IconButton` 11, `NavigationAction` 11, `Badge` 10, `EditableField` 9, `HomeHeader` 6, `NewAction` 5, `TertiaryAction` 5, `DirectoryRecord` 3, `SearchEntry` 2, `QuantityInput` 2, `InlineAddAction` 2, `RecordList` 1, `LocationPicker` 1, `NavigationRow` 1, `AppHeader` 1, `EditableActionField` 1.
`components/threadflo/design-system/component-map.ts` is the existing frame-to-component registry; extend it rather than starting a new one.

## Needed to continue

1. Readable Figma access: the Figma Dev Mode MCP or a read-only personal access token supplied by the owner. Without it, Phases 2–7 can only enforce the written token contract, not frame parity.
2. A working local operational backend: repair the `dev:comms` seed, or provide another seeded local database, so Purchase and connected Production and Sales states render.
3. Update the stale `/more/karigars` expectation in `design-fidelity-browser-tests.cjs`.

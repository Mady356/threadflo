# Canonical React ↔ Figma inventory

Executable registry: [`components/threadflo/design-system/component-map.ts`](../../../../components/threadflo/design-system/component-map.ts). Appearance owner for shared controls: `approved.css`; palette/Manrope owner: `app/globals.css`. Feature styles may arrange controls, not redefine their visual roles.

| React component / role | Canonical node | Contract |
|---|---|---|
| `Button` primary | `1736:234` / `1736:210` | 48px, 14px radius, Ajrakh fill, ink label, 13px Manrope medium; deliberate progression/commit |
| secondary | `1736:216` | Same geometry; Light Ajrakh fill |
| contextual | `1736:222` | 44px, 10px radius, Light Ajrakh and Ajrakh border |
| danger | `1736:228` | Approved warning/destructive fill/border, confirmation/recovery retained; not an invented red variant |
| navigation | `1764:239` | Transparent tertiary action, native navigation semantics; no transaction side effect |
| `ActionLink` | `1736:234` | Same roles, real `<a>` semantics |
| `NewAction` | `2188:12375` in `2188:12371` | 90×44, 14px radius, primary fill, `+ New` header placement |
| `IconButton` | `1736:271` | Native 20px assets, 44px target, 11px radius; add/remove/scan/close/filter/sort |
| `TaskHeader` | `554:166`; directory `2188:12371` | 44px Back, 18/28 semibold title, directory 82px; standard task 76px |
| `TaskHeader layout="order"` | `2188:23283` / `2188:23284` | Approved 74px task instance, 21px native Back asset, 44px target; does not change other headers |
| `SearchInput` | approved instances `2188:12371`, `2188:12314`, `2251:296` | Standard 52px, people directory 48px, Items 44px; controlled query/state retained |
| `SearchInput density="order"` | `2188:23211` | Approved 50px order item-picker search; query and real catalogue pagination preserved |
| `SelectionCheckbox` | `2188:23300` / `2188:23308` | Controlled native checkbox; 28px selected/unselected visual square inside a 44px target |
| `DirectoryRecord` | `2188:12347/12359/12371/12383` | Shared 88px rows, 48px initials, 14/21 title, 12/17 reference, exported chevron; allows growth for actual long data |
| `NavigationRow` | `370:245`; Settings instance `2268:229` | Bordered 64px row, title/detail hierarchy and native chevron |
| generic `Row` | `1736:272` | Native destination/action semantics, shared chevron; do not use generic row styles to restyle directory rows |
| compact `Sheet` / `CatalogueFilters` | `2268:237` | Bottom anchored, 20px top radii, staged draft; focus trapping/dismissal/recovery |
| `Sheet` finished-item review | `2188:23198` in `2188:23148` | Existing focus/escape/busy behavior with the approved 360px review layout; no stock effect before Use this item |
| facet options | `2230:788/815/842/873/900/923/943` | 48px options, existing dynamic data and OR/AND semantics; numeric price `2235:98` |
| Sales card | `2188:13401`, Sell frame `2251:296` | Existing save/pass/variant/quantity actions; latest real-data states extend the illustrative example using existing roles |
| Job selection | `2251:197/263` | Existing same-list checkbox selection, not a new Button variant; original source identities/review retained |

Ready/disabled/loading are states, not feature-owned variants. Disabled blocks the interaction. `loading` on Button sets `aria-busy` and disables duplicate submission. Compact creation and icon buttons are explicit approved instances, not ad-hoc size props. No new design role was introduced for missing photo, missing price or unavailable stock.

## Precedence / superseded references

- **Filters `2268:237` wins** over anchored `2251:396` and inline chooser/selected states `2252:5602`–`2252:7730`. Their old CSS and implementation were removed, not retained behind another appearance override.
- **Settings `2268:229` wins** over earlier multi-row Settings. Naming logic is the only Settings row; essential authorized administration moved to More's existing destinations.
- **Compact `+ New` `2188:12375` wins** over the former oversized Workers plus and former Godowns bottom Add godown action. Godowns' older example header says New/secondary; the latest cross-directory compact creation instruction intentionally standardizes it to `+ New`/primary.
- **Sales `2251:296` + latest real-data request win** over fixed-height example cards and assumptions that every item has a photo and price. Dynamic names, missing values, source stock and prices are never replaced with Figma sample data.
- **Action V2 `1736:234` wins** over old per-feature button fonts/colours/heights, including Purchase home's older 44px illustration. Shared primary is 48px.
- **Device status `588:190` is preview-only**. The 32px clock/status strip and outer phone-outline are not application content. Exports retain them visibly for honest comparison; the browser does not fabricate them.

## Audit scope

`scripts/design-fidelity-audit.cjs` inventories all `app/` and `components/` CSS/TSX, including native selection and navigation controls. It guards the shared action roles/owner and superseded filter implementation. It does not infer design approval from a regex, auto-delete feature selection styles, or equate every hardcoded semantic/print/chart colour with a defect. Run with `DESIGN_AUDIT_OUT` for the full per-file inventory.

# 390 × 844 visual comparisons

Each link opens the **original Figma export on the left** and **actual operational application on the right**. No images are cropped, scaled, overlaid or retouched. Full exports also live in `figma/` and browser captures in `screenshots/`. The 32px Figma device status strip and phone outline are preview-only; task content consequently begins 32px earlier in the web app. The standalone Filters frame has no such status strip. Runtime data is fictional, not copied into the app from the mockup.

| Screen | Comparison | Review and differences |
|---|---|---|
| Filters `2268:237` | [Side by side](comparisons/filters.png) | Summary anchors at y360, 484px tall; 48px rows, native icons, 20px gutters, 17/24 title, 48px Show items. Runtime retains dimmed actual Sales behind the sheet; the standalone Figma export leaves this blank. Dynamic selections can increase height and scroll; keyboard bounds tested. |
| Settings `2268:229` | [Side by side](comparisons/settings.png) | Only Naming logic; shared Back/title and 64px row. Header/content align after excluding preview-only chrome. Naming navigation tested. |
| Workers `2188:12371` | [Side by side](comparisons/workers.png) | Compact `+ New`, search, 48px initials, 88px rows and code/work-type hierarchy. New/cancel/code-search/empty/clear tested. |
| Customers `2188:12347` | [Side by side](comparisons/customers.png) | Same shared header/rows. Actual legacy-contact destination remains below the list to preserve discoverability of historical records; it is not present in the example frame. Populated/empty/loading/error/retry and New/cancel tested. |
| Employees `2188:12359` | [Side by side](comparisons/employees.png) | Same shared row geometry as Workers and Customers, not the previous independently spaced buttons. Fixture code differs from the example. Populated/empty/loading/error/retry and New/cancel tested; employee creation does not create login users. |
| Items `2188:12314` | [Side by side](comparisons/items.png) | Shared compact `+ New` intentionally standardizes the older `+ New item` instance. Actual directory, four fictional rows and New → correct existing form → Back tested. Missing photos and actual names differ from example assets; all item-detail/photo states remain unverified. |
| Godowns `2188:12598` | [Side by side](comparisons/godowns.png) | Latest compact creation instruction intentionally supersedes older secondary New appearance. Two fictional locations instead of one. Header/list/New/cancel plus existing create/detail/edit/reload identity/no-stock contract tested. |
| More `2188:12248` | [Side by side](comparisons/more.png) | Original record/master/location groups retained. Latest Settings simplification requires additional role-gated Administration/Tools/Account groups below them; More intentionally scrolls to keep existing destinations, permissions, approvals and logout. |
| Sales `2251:296` | [Side by side](comparisons/sales.png) | Missing photo and price are explicit, unavailable Add disabled, cards grow instead of clipping real content. Actual product photos replace illustrative mockups. Reactions/variant/quantity placement retained, zero-selection minus/count hidden. Header/navigation source retained. Taller cards and additional status text are intentional latest-instruction extensions, not a claim that different data produces identical pixels. |
| Long-name Sales card | [Actual scrolled state](screenshots/sales-long-name-390.png) | Two-line clamp with full accessible title and working detail destination. Pass on/off tested. |
| Unknown price review | [Actual state](screenshots/sales-price-review-390.png) | No false ₹0; Add to sale disabled and `add()` guard prevents the detail-path bypass. Existing detail/variant composition is not declared pixel-equivalent to every Figma chooser. |
| Purchase `2188:30573` | [Side by side](comparisons/purchase.png) | Shared task header and primary action. One fixture purchase, not two. Latest Action V2 primary uses 48px instead of old 44px example. Unfinished-only and separate recorded history behavior retained/tested. |
| Jobs `2188:34411` | [Side by side](comparisons/jobs.png) | Receive is canonical outlined contextual action. Existing extra source-balance/remaining-unit and due-date text retained, so card heights vary from examples; removing operational evidence for identical heights is not approved. Same-list selection/multi-receive/recovery regression passes. |

Additional populated, empty, loading and error captures for directories, missing/broken photos, empty Sales and filter states are in `screenshots/`. Every linked comparison was visually inspected after rendering, not accepted because a build passed.

## Explicitly unresolved

- Native-browser antialiasing and the preview-only Figma frame border differ; no pixel-identity claim is made.
- The remote catalogue's server error/loading-refresh state, connected authorization, physical mobile camera/scanner and Safari rendering need connected/device testing. Local catalogue states and mocked directory failures do not certify those.
- All downstream editor/checkout/return/Production-output variants, supplier full-form/history and Items photo/recovery screens are not freshly visually accepted by this checkpoint. Shared controls reach them, but that is not a substitute for screen-specific comparison.
- The separate 27-finding audit and 630-state registry remain open. This evidence covers these screens/states only.

# Working application / Figma comparisons

Reference viewport: 390×844. Figma's device clock/status strip is preview chrome; app screenshots deliberately exclude it and use the available browser viewport. Actual names, quantities, dates, prices and product photos are fixture-driven, not copied into operational logic.

| State | Before | Working application | Canonical Figma | Inspection result |
|---|---|---|---|---|
| Unfinished purchases | [Before](screenshots/before-purchase-390.png) | [After](screenshots/purchase-390.png) | [2188:30573](figma/2188-30573.png) | Task header, compact labelled search, 16px card radius, fixed New purchase; no Recorded/Draft section. Fixture has one unfinished invoice, reference has two. |
| Jobs selection, zero | [Old sheet](screenshots/before-receive-picker-390.png) | [None selected](screenshots/jobs-selection-none-390.png) | [2251:197](figma/2251-197.png) | Same Jobs list, compact selectable cards, correct Cancel and disabled fixed Continue; no duplicate selection list. |
| Jobs selection, both | — | [Both selected](screenshots/jobs-selection-both-390.png) | [2251:263](figma/2251-263.png) | Exported circle assets, worker/source identity, independent units and counted Continue; deselection tested separately. |
| Multi-issue editor | — | [Editor](screenshots/multi-receive-390.png) | [2252:10635](figma/2252-10635.png) | Per-issue cards, source viewer, proper destination, separate staged material editors and Review; no premature stock movement. |
| Multi-issue review | — | [Review](screenshots/multi-review-390.png) | [2252:10721](figma/2252-10721.png) | Correct task framing, separate source balances, original-issue links, fixed Confirm / Back. Ancillary date/context lines differ; not a claim of exact every-content-shape parity. |
| Sell | [Before](screenshots/before-sell-390.png) | [Sell](screenshots/sell-390.png) | [2251:296](figma/2251-296.png) | Shared Sales header, Sell/Orders, customer/Drafts, search/scan, compact controls and 245px catalogue cards. Real-data placeholder rather than hardcoded sample illustration. |
| Anchored filters | — | [Filter](screenshots/filters-390.png) | [2251:396](figma/2251-396.png) | Anchored over grid, does not reflow catalogue or cover cart. Intentional 44px targets make it taller than the 37px reference rows; internally scrollable. |
| Numeric price | — | [Price](screenshots/price-390.png) | [2252:5941](figma/2252-5941.png) | Same compact facet composition; numeric entry and explicit apply tested, missing prices excluded rather than zero-valued. |
| Customer Orders | — | [Orders](screenshots/orders-390.png) | [2251:496](figma/2251-496.png) | Same header/navigation/search and record rows; actual Order API, module nav inside viewport. Contextual New Sales Order retained to preserve creation workflow. |
| Godowns | [Before](screenshots/before-godowns-390.png) | [Godowns](screenshots/godowns-390.png) | [2188:12598](figma/2188-12598.png) | Back/title/header New, compact location rows and no body Add action. |
| Add godown | — | [Create](screenshots/add-godown-390.png) | [2188:18158](figma/2188-18158.png) | Shared task header, name/note fields and Save. Focus outline in actual screenshot is intentional keyboard accessibility. |

Additional acceptance captures: [correct saved purchase](screenshots/purchase-resumed-390.png), [historical purchase records](screenshots/purchase-records-390.png), [matching single issue](screenshots/receive-salim-390.png), [multi-issue recorded result](screenshots/multi-recorded-390.png), [Godown detail after edit](screenshots/godown-detail-390.png).

Compared by direct visual inspection of actual app screenshots and Figma exports, plus automated layout/bounds assertions. This is not an automated pixel-difference certification. All screenshots contain fictional QA fixtures. Full-system and all-state parity remain unverified; see the separate 27-finding matrix.

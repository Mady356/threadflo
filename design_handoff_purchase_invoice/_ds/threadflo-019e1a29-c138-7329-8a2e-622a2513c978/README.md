# Threadflo Design System

**Threadflo** is operations software for Indian fashion and retail businesses. It aims to be the one system a business runs on across the whole lifecycle of its goods:

**Purchase → Production → Inventory → Sale → Payment → Accounting**

These workflows are connected, not separate tools. A product is the same object everywhere it appears (in a purchase order, a production batch, a stock count, a sale, a return, a chart), with the same photo, variants and history.

### Who it's for
Owners, store staff, sales staff, inventory and production staff, purchasing and finance people, all in the same business. Most of them do their job on a **phone**. That's how business is done in India, so **Threadflo is mobile-first**. At launch it is a phone app only. Desktop and POS layouts come later and reuse this system.

### Product principles the design must serve
- **Photo-first.** The product photo is usually the fastest way to identify, log, find, move or analyse an item. Photos lead lists, pickers and search results.
- **Progressive information.** Ask only for what the task needs right now. Everything else can be added later, inferred, or prefilled.
- **Simple by default, deep when needed.** Complexity shows up through hierarchy, disclosure and context, not extra screens up front.
- **Analysis leads to action.** Every insight links to the action it suggests (reorder, mark down, start production).

The information architecture is being explored in `explorations/Information Architecture.html`.

---

## Content fundamentals

### Voice
Direct, plain, operator-grade. The reader is busy and often standing up. Give the answer first.

- **Specific over generic.** "12 Anarkali SKUs haven't sold in 5 weeks" beats "Some products are underperforming."
- **Number first.** "₹3.2L tied up in dead stock."
- **Verbs on actions.** "Reorder", "Receive", "Mark down". Never "Submit" or "OK".
- **Trade vocabulary.** Saree, lehenga, dupatta, kurta set, blouse piece; SKU, sell-through, MOQ, GST, Tally.
- **Short.** Mobile screens have no room for a second sentence you don't need.

### Casing and numbers
- Sentence case for buttons, labels, headings.
- UPPERCASE only for small eyebrow labels (11px, +0.06em).
- INR uses lakh/crore: `₹3.24L`, `₹2.4Cr`. Tabular figures everywhere.

### Pronouns
"You" for the user. "We" only for what the system did ("We matched 14 items to existing products"). Never "I".

### Don't
No emoji. No exclamation marks outside genuine success moments. No filler ("seamless", "powerful", "leverage").

---

## Visual foundations

### Colour: Ajrakh leads, indigo stays minimal
- **Ajrakh blue `#8B9EC4`** is the app's colour: primary buttons, active chips, selected states, charts.
- **Ajrakh 700 `#5C6F95`** is for links, icons on light surfaces, and pressed states.
- **Indigo `#1A1A2E`** is used sparingly: body text and the wordmark. No large indigo fills in the app.
- **Surfaces:** page `#FAFAF8`, card `#FFFFFF`, border `#E6E5DF`.
- **Text:** `#1A1A2E` primary, `#45495E` muted, `#6B6F84` subtle. All pass AA.

### Signals: three colours, one treatment
| Signal | Solid (border + dot) | Fill (tint-2) | Text |
|---|---|---|---|
| Healthy | `#3D7A5A` | `#D2E2D8` | `#28543C` |
| Watch | `#7A6418` | `#F4E6A8` | `#5C4A0F` |
| Urgent | `#A84444` | `#E9C5C5` | `#7A2D2D` |

Always **tint-2 fill + 1px solid border** in the solid colour. No other tint variants. Signals mean status only, never category.

**Deltas are not signals.** `+3.2 W/W` is grey. A tile or row turns a signal colour only when the system has flagged it. A flagged KPI tile turns red (background, border, number). No extra badge.

### Data-viz
- **One series = one colour (Ajrakh 500).** Seven bars of the same measure stay the same colour; the axis labels do the categorising.
- **Comparisons (2–4 series)** walk down the Ajrakh ramp: `#5C6F95` · `#8B9EC4` · `#C7D0E0` (+ `#A8B7D2`, `#E2E7EF` if needed). Darkest = now.
- **Status charts** use the signal colours.
- In practice you'll rarely need more than two colours in a chart.

### Type
- **Tiro Devanagari Hindi** for headings and the wordmark only. Three levels:
  - H1 28/1.15 (page title), H2 20/1.20 (section/card), H3 16/1.30 (sub-section)
- **Inter Medium (500)** for everything else. Body 15/1.55, small 13, caption 12, eyebrow 11 uppercase.
- KPI numbers: Inter 600, 26px, tabular.
- Keep space between headings: never stack two Tiro headings with nothing in between.

### Spacing: five steps
`xs 4` icon↔text · `sm 8` inside chips · `md 16` card padding, default gap · `lg 24` between cards · `xl 40` section break.

### Radii: three
`10px` controls (buttons, inputs, tags) · `16px` cards, tiles, sheets · `999px` status chips.

### Elevation: two
- **Resting:** cards on the page, hairline border + barely-there shadow.
- **Overlay:** bottom sheets, menus, dialogs.

### Mobile rules
- Minimum hit target **44px**. Primary actions sit in the thumb zone (bottom of screen).
- No hover-dependent behaviour. Pressed state = darker fill.
- Bottom sheets over modals. Lists over tables; a "table" on mobile is a list of rows with photo, name, one or two numbers and a status.
- Components in a set share one height and structure (KPI tiles, alerts, status chips of equal width).

### Imagery
The customer's own product photos are the imagery. Shown as-shot, square-cropped thumbnails, 10px radius. No stock photos, no illustrations.

### Motion
120ms feedback, 180ms default, 280ms sheets. Ease-out. No bounces.

---

## Iconography
Lucide, 1.5px stroke, `currentColor`. 20px in lists and nav, 16px inside buttons, 24px for tab bar. No emoji, no hand-drawn icons.

---

## Brand
- **Wordmark:** "threadflo" set in Tiro Devanagari Hindi, lowercase: "thread" in indigo, "flo" in Ajrakh. The wordmark is the logo; there is no separate symbol.
- **Monogram:** lowercase "t" on indigo, only for app icon/favicon.

---

## Components
React components in `components/` (load `_ds_bundle.js`):
- **Button**: primary (Ajrakh), secondary, ghost, danger; sm / md / lg (lg = 44px)
- **StatusBadge**: healthy, watch, urgent, neutral; equal width
- **FilterChip**: active in Ajrakh, removable
- **KPITile**: label, number, grey delta; `flagged` turns the tile red
- **Alert**: urgent or neutral, equal height, title / description / actions

## Files
```
README.md, SKILL.md
styles.css → colors_and_type.css   tokens + element defaults
fonts/                             Inter, Tiro Devanagari Hindi (+ OFL)
assets/                            wordmark, monogram, product-photo placeholder
components/                        exported React components
preview/                           Design System tab cards
explorations/                      IA exploration
ui_kits/mobile/                    phone screens: Today, Stock, Receive goods
```

## Caveats
- The mobile UI kit's bottom tabs (Today · Stock · camera · Sell · More) are a placeholder until the IA is settled.
- Some legacy tokens (`--radius-xs…xl`, `--shadow-0…4`, `--space-1…12`) remain in the CSS for compatibility. Use the semantic tokens (`--radius-control`, `--radius-card`, `--shadow-resting`, `--shadow-overlay`, `--space-xs…xl`).

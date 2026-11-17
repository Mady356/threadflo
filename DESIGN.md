---
name: threadflo
description: Phone-first operations app for Indian textile and fashion businesses
colors:
  ledger-paper: "#FAF8F4"
  card-white: "#FFFFFF"
  counter-sand: "#F5F3EE"
  hairline: "#E7E2D9"
  ledger-ink: "#292C28"
  pencil-grey: "#777970"
  forest-ink: "#17452F"
  forest-wash: "#EAF1EA"
  forest-wash-line: "#CBDBC9"
  check-ochre: "#8A6A28"
  check-wash: "#F6EFDF"
  problem-madder: "#8A4A42"
  problem-wash: "#F3E8E5"
typography:
  headline:
    fontFamily: "Inter, -apple-system, system-ui, sans-serif"
    fontSize: "21px"
    fontWeight: 650
    lineHeight: 1.25
    letterSpacing: "-0.5px"
  title:
    fontFamily: "Inter, -apple-system, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 600
    lineHeight: 1.3
  body:
    fontFamily: "Inter, -apple-system, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 450
    lineHeight: 1.45
  meta:
    fontFamily: "Inter, -apple-system, system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 450
    lineHeight: 1.4
  label:
    fontFamily: "Inter, -apple-system, system-ui, sans-serif"
    fontSize: "11px"
    fontWeight: 600
    lineHeight: 1.3
rounded:
  paper: "6px"
  control: "10px"
  input: "12px"
  card: "16px"
  chip: "999px"
spacing:
  "1": "4px"
  "2": "8px"
  "3": "12px"
  "4": "16px"
  "6": "24px"
components:
  button-primary:
    backgroundColor: "{colors.forest-ink}"
    textColor: "{colors.card-white}"
    rounded: "{rounded.control}"
    height: "44px"
    padding: "0 14px"
  button-secondary:
    backgroundColor: "{colors.card-white}"
    textColor: "{colors.ledger-ink}"
    rounded: "{rounded.control}"
    height: "44px"
    padding: "0 14px"
  button-soft:
    backgroundColor: "{colors.forest-wash}"
    textColor: "{colors.forest-ink}"
    rounded: "{rounded.control}"
    height: "33px"
    padding: "6px 9px"
  card:
    backgroundColor: "{colors.card-white}"
    rounded: "{rounded.card}"
    padding: "16px"
  list-row:
    backgroundColor: "{colors.card-white}"
    height: "64px"
    padding: "12px 16px"
  field-row:
    backgroundColor: "{colors.card-white}"
    textColor: "{colors.ledger-ink}"
    height: "52px"
    padding: "0 16px"
  badge-healthy:
    backgroundColor: "{colors.forest-wash}"
    textColor: "{colors.forest-ink}"
    rounded: "{rounded.chip}"
    padding: "3px 8px"
  badge-watch:
    backgroundColor: "{colors.check-wash}"
    textColor: "{colors.check-ochre}"
    rounded: "{rounded.chip}"
    padding: "3px 8px"
  badge-urgent:
    backgroundColor: "{colors.problem-wash}"
    textColor: "{colors.problem-madder}"
    rounded: "{rounded.chip}"
    padding: "3px 8px"
  search:
    backgroundColor: "{colors.card-white}"
    textColor: "{colors.ledger-ink}"
    rounded: "{rounded.control}"
    height: "44px"
    padding: "0 12px"
---

# Design System: threadflo

## Overview

**Creative North Star: "The Shop Ledger"**

threadflo looks like a well-kept account book on a shop counter: quiet paper, dark ink, ruled lines, and one green that means "this is confirmed". Every screen is a record or a way to make one, so the surface stays calm and the content (amounts, codes, quantities, photos of real goods) does the talking. Decoration has no job here.

Density is phone-first and generous enough for a thumb: 44px minimum targets, 52–64px rows, 16px gutters inside a 480px-max column. Hierarchy comes from weight and ink tone, not size jumps or colour. State is the only thing allowed colour: forest green for confirmed and selected, ochre for "check this", madder for a real problem.

Sources of truth: tokens in `app/globals.css` (`--tf-*`), the purchase/production prototype overrides in `components/threadflo/prototype-fidelity.css` (the values above, which are what the app renders), and component styles in `components/threadflo/threadflo.css`.

**Key Characteristics:**
- Warm off-white paper, white cards, hairline warm-grey rules.
- One accent, deep forest green, used for primary action, selection and "confirmed".
- Inter throughout, medium weights (450–720), tight headings.
- Flat: depth comes from paper vs card tone and 1px borders, not shadows.
- Ochre and madder are status colours only, always paired with a word.

## Colors

A warm, low-chroma ledger palette with a single forest-green voice and two muted status inks.

### Primary
- **Forest Ink** (#17452F): primary buttons, active tab, selected state, focus underline, "confirmed" text. The only colour that means "act" or "done".
- **Forest Wash** (#EAF1EA) with **Forest Wash Line** (#CBDBC9): soft secondary buttons, healthy badges, selected-row fill.

### Neutral
- **Ledger Paper** (#FAF8F4): page background.
- **Card White** (#FFFFFF): cards, lists, field groups, sheets, footers.
- **Counter Sand** (#F5F3EE): sunken surfaces, photo placeholders, pressed rows.
- **Hairline** (#E7E2D9): every border and divider.
- **Ledger Ink** (#292C28): body and value text.
- **Pencil Grey** (#777970): labels, meta lines, secondary text.

### Status
- **Check Ochre** (#8A6A28) on **Check Wash** (#F6EFDF): "watch" state; OCR fields to check, unresolved lines, balance due.
- **Problem Madder** (#8A4A42) on **Problem Wash** (#F3E8E5): blocking errors and real failures only.

### Named Rules
**The One Green Rule.** Forest green is the only accent. It marks the primary action and confirmed/selected state, never a category or decoration.

**The Status Needs A Word Rule.** Ochre and madder never appear alone; every status colour sits next to a label ("Check", "Balance due", "Failed").

## Typography

**Body Font:** Inter (with -apple-system, system-ui)
**Devanagari fallback:** Tiro Devanagari Hindi, in the `--tf-font` stack

**Character:** One neutral sans at medium weights. Hierarchy comes from weight and ink tone; sizes stay close together so dense records stay readable on a phone.

### Hierarchy
- **Headline** (650, 21px, 1.25, -0.5px): screen titles.
- **Title** (600, 15px, 1.3): row names, field values, section heads.
- **Body** (450, 15px, 1.45): inputs, paragraphs.
- **Meta** (450, 12px, 1.4): codes, HSN, timestamps, secondary lines in Pencil Grey.
- **Label** (600, 11px): tab labels, badges, table headers (table headers uppercase, 0.06em tracking).
- Money totals: 17px/600 in footers, 28px/600 on payment.

### Named Rules
**The Numbers Are The Hero Rule.** Amounts, quantities and codes get the heaviest weight on a row; labels stay grey and light.

## Layout

Single column, max 480px wide, centred on larger screens with a 1px Hairline frame. Body padding 4px 16px 16px with 16px gaps. Top bar min 52px; bottom tab bar 64–84px plus safe area; sticky white footer for totals and the primary action. Spacing on a 4px base (4, 8, 12, 16, 24). Lists are full-width cards of rows, not grids of tiles; product photos use a two-column square grid.

Internal desktop tools (for example the Living Map) reuse the same tokens at desktop width with denser rows, but never appear in merchant navigation.

## Elevation & Depth

Flat by default. Depth comes from the paper → card → sand tone steps and 1px Hairline borders. Shadows are rare and soft: cards at `0 1px 2px #1a1a2e0d`, the printed-document preview at `0 2px 10px #1a1a2e14`, bottom sheets at `0 -12px 32px #1a1a2e1f` over a `#1a1a2e52` scrim.

**The Ruled Page Rule.** Separate things with a hairline, not a shadow.

## Shapes

Gently rounded and consistent: 10px for controls, buttons, thumbnails and search; 12px for inputs; 16px for cards, lists, sheets and photo cards; 999px for badges, chips and pills; 6px for printed-paper previews. Borders are always 1px Hairline; focus is a 2px Forest Ink underline on in-place fields, or a 3px soft ring on search.

## Components

### Buttons
- **Shape:** 10px radius, 44px min height (45px in prototype footers).
- **Primary:** Forest Ink fill, white text, 12–14px/600–720.
- **Secondary:** white with Hairline border, Ledger Ink text.
- **Soft:** Forest Wash fill, Forest Wash Line border, Forest Ink text; compact 33px.
- **Feedback:** 120ms ease-out background change; pressed = darker fill. Disabled primary goes to Counter Sand.

### Cards, lists and rows
- White, 1px Hairline, 16px radius. Rows min 64px, 12×16 padding, 48px photo/icon tile (10px radius, Counter Sand), name 15/600, meta 12 Pencil Grey, chevron right.

### Field rows
- Label left (13px Pencil Grey), value right (15/600), editable in place with no border. Focus shows a 2px Forest Ink underline. An 8px confidence dot sits right: green = read with confidence, ochre = check. A flagged row gets Check Wash fill and a 3px inset ochre left bar.

### Badges
- Pill, 11px/600, 6px leading dot in currentColor, 1px border in the tone colour. Tones: neutral, healthy, watch, urgent.

### Navigation
- Bottom tab bar on Card White, Hairline top border, 24px icons, 11px/600 labels, active in Forest Ink. Search is a 44px white field with a magnifier, pinned at the top of tab screens.

### Bottom sheet
- White, 16px top radius, grab handle 36×4, scrim `#1a1a2e52`, opens in 280ms ease-out.

## Do's and Don'ts

### Do:
- **Do** keep every interactive target at least 44px.
- **Do** use Forest Ink only for the primary action and confirmed/selected state.
- **Do** show inferred values with their confidence dot and let people correct them in place.
- **Do** separate content with 1px Hairline rules on white cards over Ledger Paper.
- **Do** keep motion short: 120ms feedback, 180ms default, 280ms sheets, ease-out, no bounce.

### Don't:
- **Don't** introduce a second accent colour or colour-code categories.
- **Don't** use ochre or madder without a text label.
- **Don't** add KPI tiles, feeds or charts to the Purchase, Production or Sales tabs; they are form launchers.
- **Don't** use heavy shadows, gradients or blur to create depth.
- **Don't** show "threadflo" with a capital T.

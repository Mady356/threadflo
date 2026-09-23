# Handoff: Threadflo mobile app (shell, 7 operational forms, Intelligence, Masters)

Target repo: `Mady356/threadflo` (Next.js App Router, Supabase, Tailwind). Implement inside the existing app — reuse `lib/os-store.tsx`, `lib/operational-form-registry.ts`, `submitOperationalForm(...)`, `lib/invoice-ocr.ts`, and the services in `services/`. **Do not rebuild the backend.** This is a UI replacement.

## Overview
Threadflo is a photo-first, mobile-first operations app for Indian fashion businesses. This handoff replaces the current UI (sidebar, dashboards, `MasterWorkspace`, `MyWorkWorkspace`, `MobileWorkerOS`) with:
- A 5-tab shell: **Purchase · Production · Sales · Intelligence · More**, plus global search. The app opens on a welcome screen with **no tab selected**.
- Purchase / Production / Sales tabs are **form launchers only**: no KPIs, no feeds, no search inside them.
- Seven forms sharing one grammar: **Purchase entry, Purchase return, Job issue, Job receive, Godown transfer, Sale invoice, Sales return**.
- Records reopen **as the same form**, read-only, with Share / Print / Edit / Return.

## About the design files
The files in this bundle are **design references built in HTML**, not production code. Recreate them as React components in the Next.js app using its existing patterns. Open any `.dc.html` file directly in a browser (they load `support.js` and `_ds/`).

- `Threadflo Demo.dc.html`: **the behavioural source of truth.** A working demo where every form saves, records reopen, tax calculates, and search filters. Read its logic class (the `<script data-dc-script>` block) for exact field lists, defaults, calculations and state transitions.
- `Threadflo HiFi 1–5 *.dc.html`: **the visual source of truth.** 112 static screens at 390×844, including states the demo doesn't wire (onboarding, users/roles, sync conflict, admin).
- `Threadflo Screen Inventory.dc.html`: a checklist of every screen and state across 12 categories, each linked to its wireframe.
- `Threadflo Wireframes.dc.html`: the low-fi flows and the rationale behind each decision.

## Fidelity
**High-fidelity.** Colours, type, spacing, radii and components are final and come from the Threadflo design system (`_ds/.../colors_and_type.css`, `styles.css`). Match them exactly. Map them to Tailwind tokens in `tailwind.config.ts`.

## Implementation order (suggested PRs)
1. **Tokens + primitives.** Add DS tokens to Tailwind. Build `Field`, `FieldGroup`, `LineRow`, `BottomSheet`, `TabPills`, `Alert`, `StatusBadge`, `Button`, `PhotoThumb`, `Toast` and `BottomTabBar`, using the specs below.
2. **Shell + routing.** Routes `/` (welcome), `/purchase`, `/production`, `/sales`, `/intelligence`, `/more`, `/search`. Replace `AppShell` / `AppSidebar` / `BottomNav`. Gate forms by role using `function-access.ts`.
3. **Form engine.** One `<VoucherForm formKey>` component driven by a config object per form (tabs → fields → line fields). Copy the `F`, `FD`, `LD` and `SRC` maps from the demo logic into `lib/voucher-config.ts` and keep them in sync with `docs/form-parity-matrix.md`.
4. **Wire the seven forms** to the existing handlers: `createPurchaseEntryFromInvoice`, `createPurchaseReturnEntry`, `createJobIssueEntry`, `createJobReceiveEntry`, `createGodownTransferEntry`, `createSaleEntry`, `createSalesReturnEntry`.
5. **Invoice capture → autofill.** Camera/PDF → `/api/ocr` → `normalizeIndianInvoicePayload` → prefill the voucher, with a per-field confidence map. Show the evidence image (pattern 1g). New items get batch setup before confirmation.
6. **Record view, edit and history.** Reopen a record at `/r/[voucherId]` using the same `VoucherForm` with `mode="view"`. Edit logs every change and sends an amendment for Tally review (`lib/integrations/accounting`).
7. **Global search.** Use `lib/master-search.ts` / `searchService`. Group results into Products / Records / Parties. No quick actions on results.
8. **Masters + party pages, Intelligence, onboarding.** Follow the HiFi files 4 and 5.
9. **Offline queue.** Extend `public/sw.js`. Show the queue and conflict screens from HiFi 5 (screens 31–32).

## Screens / views
Phone frame: 390×844. Status bar 44px. Top bar min 52px, padding `0 12px 8px`. Scroll body padding `4px 16px 16px`, gap 16px. Sticky footer: white, top border `#E6E5DF`, padding `12px 16px 30px`, gap 10px. Tab bar: 84px, 5 columns, 24px icons, 11px/600 labels, active `#5C6F95`.

### Welcome (default landing)
Wordmark "thread" `#1A1A2E` + "flo" `#8B9EC4` in Tiro Devanagari Hindi 26px. Store chip top-right. Pinned search field. "Good morning, {name}" in Tiro 34px, the date in 15px `#45495E`, then "Pick a section below to start." No tab is highlighted. Tapping the wordmark on any tab returns here.

### Tab screens (Purchase / Production / Sales)
H1 (Tiro 28/1.15), pinned search, then grouped lists of forms. List card: white, 1px `#E6E5DF`, radius 16. Rows are min 64px with padding 12×16, a 48px icon tile (radius 10, `#E2E7EF`, or `#8B9EC4` with a white icon for the primary action), name 15/600 and meta 12 `#45495E`.
- Purchase: Photograph invoice (primary) · Upload PDF · Enter manually | Other: Purchase return
- Production: Job issue (primary) · Job receive ("{n} open") · Godown transfer
- Sales: Sale invoice (primary) · Sales return

### VoucherForm (all 7 forms)
- **Top bar:** close (×) for a draft, back (‹) for a view · title "{Form name} · {voucher no.}" in Tiro 20 · status badge.
- **Tab pills** (scroll horizontally): height 34, radius 999, border `#E6E5DF`, 13/600. Active: `#8B9EC4` fill, white text. A tab containing a flagged field or an unresolved item shows the watch state (`#F4E6A8` fill, `#7A6418` border, `#5C4A0F` text).
- **Field rows** (inside a white radius-16 card, 0×16 padding): min 52px, label 13 `#45495E` on the left, value 15/600 `#0E0E1C` right-aligned and editable in place. Inputs have no border and get a 2px bottom `#8B9EC4` when focused. A confidence dot (8px) sits at the right: healthy `#3D7A5A` = read with confidence, watch `#7A6418` = check. A flagged row gets a `#F4E6A8` fill plus a 3px inset left bar `#7A6418`.
- **Items tab:** "Add item" + "Scan barcode" buttons (secondary, height 44), then line rows showing photo, name, `code · HSN · GST%`, `qty unit × rate −disc%`, and the amount on the right. Tapping a row opens a **line bottom sheet** with every line field plus computed Taxable / Tax / Amount. A mini totals card below shows Total qty / Taxable / CGST+SGST or IGST.
- **Review tab:** summary cards (party, items, transport), each tappable back to its tab; the full totals table; blockers as urgent alerts; history (on records).
- **Footer:** "Net · CGST + SGST" or "Net · IGST" with the amount in 17/600. Then Back + primary ("Next: {tab}", or the confirm label on Review). View mode footer: Share · Print · Edit · Return/Receive.

### Tabs and fields per form
Field keys map to `NormalizedInvoiceOCR` and `PurchaseEntryLineInput` (see `docs/form-parity-matrix.md`). The authoritative list is the `F` object in the demo logic.
| Form | Tabs | Header fields | Line fields |
|---|---|---|---|
| Purchase entry | Header · Items · Charges · Transport · Other · Review | series, vchr (auto), bill_no, party, date, acc_date, godown, inv_ac, agent, pos (derived), reverse charge | qty, unit, rate, disc %, HSN, GST % |
| Purchase return | Header · Items · Charges · Transport · Review | series, vchr, orig (Against PE), party (ro), date, godown, inv_ac, reason, settlement | orig qty (ro), qty, rate, disc, HSN, GST |
| Job issue | Header · Items · Other · Review | series, vchr, date, party (karigar), stage, godown, job_ac, expected return, output design | qty, unit, job rate |
| Job receive | Header · Items · Charges · Review | series, vchr, orig (Against JI), party (ro), date, destination godown, job_ac, party challan, rate status | issued (ro), received earlier (ro), received now, damaged/short, rate, GST |
| Godown transfer | Header · Items · Transport · Review | series, vchr, date, from, to | qty, unit, rate |
| Sale invoice | Customer · Items · Charges · Payment · Transport · Review | series, vchr, date, sale type, party, mobile, godown, sales_ac, salesperson, pos | qty, unit, rate, disc, HSN, GST, note/alteration |
| Sales return | Header · Items · Review | series, vchr, orig (Against SI), party (ro), date, godown, inv_ac, outcome | sold (ro), return qty, rate, GST, condition |

Charges = freight, packing, other charges, bill discount, TCS % (sales) / TDS % (job receive). Transport = transporter, LR no., LR date, vehicle, e-way bill, parcels, weight. Other = supplier GSTIN, buyer GSTIN, remarks (job issue: given by, packed by, remarks). Payment = advance, UPI, cash, card, due date, balance (derived).

## Interactions and behaviour
- **Tax:** per line, `gross = qty × rate` (job receive uses received), `disc = gross × disc%`, `taxable = gross − disc`, `tax = taxable × gst%`. If the party's state ≠ the business state (27, Maharashtra), tax goes to IGST, otherwise it splits 50/50 into CGST and SGST. Reverse charge sets tax to 0 on the voucher and shows "Tax payable by you". Charges are added after tax. TCS is on the pre-round total, TDS on taxable. Net = round(pre); round-off = net − pre. Job issue and godown transfer are untaxed challans.
- **Place of supply** comes from the party's state and is shown read-only as "{State} · IGST" or "{State} · CGST + SGST".
- **Autofill:** every inferred field is visible and has a confidence level. Editing a watch-flagged field logs `{field}: {old} → {new}` as a correction, which is saved to history and to the business's learning signals.
- **Unknown invoice lines** show a "Set up" badge and a watch row fill. The setup sheet carries over the invoice text, qty, rate and HSN, takes a photo, infers attributes, and asks for fabric. The code follows the business's coding rule. Confirm stays blocked until all lines are set up.
- **Confirm blockers:** no party · no original (returns/receive) · no items with qty > 0 · unresolved setup lines · from = to (transfer) · missing party bill no. (purchase).
- **Against-record forms:** choosing the original loads its lines (returns default the first line's qty to 1; job receive defaults to receiving the remaining balance). Confirming a job receive adds to the job issue's received total, and the job closes when fully accounted for.
- **Record status badges:** Confirmed (healthy) · Balance due (watch, sale with balance > 0) · Pending (watch, purchase return with settlement pending) · Open / Closed (job issue) · Draft (neutral) · Check (watch, flagged fields) · Editing (watch).
- **Edit after confirm:** shows the alert "Every change is logged, and the Tally update waits for your review." Saving writes a history entry and an accounting amendment. Nothing is pushed to Tally until the user reviews it.
- **Share sheet:** image card / PDF / live link, then WhatsApp (prefilled party), Print, Save.
- **Motion:** 120ms feedback, 180ms default, 280ms sheets, ease-out, no bounce. Pressed state = darker fill.
- **Hit targets:** min 44px. Primary actions sit at the bottom.

## State
Per voucher: `{ formKey, mode: 'edit'|'view', isNew, tab, h: HeaderFields, lines: Line[], conf: Record<field,'h'|'w'|'u'>, corr: Correction[], source?: 'photo'|'pdf', history }`. Derived with `calc(doc)` → `{ lines with taxable/tax/amount, totals }` (port the demo function as-is). Persist through the existing `submitOperationalForm`. Voucher numbers use the `{PRE}/{0000}/26-27` series and continue from the Tally series set in onboarding.

## Design tokens
- Brand: Ajrakh `#8B9EC4` (primary, active) · Ajrakh 700 `#5C6F95` (links, icons, pressed) · Indigo `#1A1A2E` (text, wordmark only)
- Ramp: `#5C6F95` `#8B9EC4` `#A8B7D2` `#C7D0E0` `#E2E7EF`
- Surfaces: page `#FAFAF8` · card `#FFFFFF` · sunken `#F4F3EE` · border `#E6E5DF` · divider `#EFEEE8`
- Text: `#0E0E1C` strong · `#1A1A2E` · `#45495E` muted · `#6B6F84` subtle
- Signals (tint-2 fill + 1px solid border): healthy `#D2E2D8`/`#3D7A5A`/text `#28543C` · watch `#F4E6A8`/`#7A6418`/`#5C4A0F` · urgent `#E9C5C5`/`#A84444`/`#7A2D2D`
- Type: Tiro Devanagari Hindi for headings only (H1 28/1.15, H2 20/1.2, H3 16/1.3). Inter 500 for everything else: body 15/1.55, small 13, caption 12, eyebrow 11/600 uppercase with +0.06em letter-spacing. Numbers use tabular figures; KPI numbers are Inter 600 26.
- Spacing: 4 · 8 · 16 · 24 · 40. Radii: 10 controls · 16 cards and sheets · 999 chips. Shadows: resting `0 1px 2px rgba(26,26,46,.05)` + hairline; overlay `0 -12px 32px rgba(26,26,46,.12)`.
- Icons: Lucide, 1.5 stroke — 20 in lists, 16 in buttons, 24 in the tab bar.

## Assets
- `assets/products/p1–p16.jpg`: real product photos supplied by the client, square-cropped (sample catalog only).
- `_ds/…`: design system fonts (Inter, Tiro Devanagari Hindi), tokens, and React components (Button, StatusBadge, FilterChip, KPITile, Alert).
- Invoice evidence in the mocks is a drawn placeholder. Use the real uploaded image in the app.

## Known gaps (not designed yet)
Footer actions from the ERP reference (Copy, Find, Log, Sticker) · per-tab unsaved-changes indicator · multi-line persistence for returns/transfer (the store currently loops single-line handlers) · structured charge lines on `CreatePurchaseEntryInput` (see the parity matrix's known limitation).

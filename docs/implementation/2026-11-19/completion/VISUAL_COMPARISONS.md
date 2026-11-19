# Targeted Sales comparisons — not full-system acceptance

Figma file `ecM1Kq4dgHe4s4uuesqtK7`; session `7e5e4afc-31bb-4880-be50-22dcdfa68458`. The actual operational route is `/sales/orders?id=…`; matching and invoice quantity selection are local states of that route. Checkout opens `/sales?visit=…`. No design-review mock is used.

Each comparison preserves the original 390×844 Figma export on the left and the unmodified 390×844 browser capture on the right. The 32px Figma Device status strip is explicitly preview-only (`588:190`); the application does not fabricate a clock/status strip. Images are **not cropped, resized, offset or retouched** to hide differences. Footer positions are measured against the full viewport; the extra browser content area is intentional.

| Approved frame | Actual capture / comparison | Inspection and remaining differences |
|---|---|---|
| [Matched order `2188:23232`](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=2188-23232) | [Side by side](evidence/comparisons/matched-order.png) | Manrope, Ajrakh, native Back, reference/actual identities, item slots, eligibility and footer inspected. Actual source matching does not invent the example's Production receipt or job reference. Per the user's latest answer, **no overflow or Edit/Cancel entry has been added to the approved header**. Wider linked-work states remain partial. |
| [Existing-item picker `2188:23211`](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=2188-23211) | [Side by side](evidence/comparisons/item-picker.png) | 50px canonical search, existing-item cards and bottom context checked. Browser capture contains a real query and its filtered result; quantities are fictional fixture availability, not copied example values. Shared search uses its canonical magnifier rather than the tiny text glyph in this illustrative frame. Multi-godown and pagination controls exist but are not accepted by this single-location screenshot. |
| [Finished-item review `2188:23148`](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=2188-23148) | [Side by side](evidence/comparisons/match-review.png) | Corrected the sheet to its approved 360px layout, 48px actions and native close target. Background is inert; focus/recovery are retained. Capture is an independent sourced item, not the Figma example's Production receipt. A receipt provenance row is not fabricated; that connected Production variant remains open. |
| [Invoice quantities `2188:23281`](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=2188-23281) | [Side by side](evidence/comparisons/invoice-selection.png) | Canonical 28px checkbox/44px target, 77px rows, quantity entry, quoted amounts, staged state, footer and prior source identity checked. The fixture has Navy but no size; it must not display the sample's M. Quoted price is explicitly not a final invoice or tax acceptance. |
| [Partially invoiced order `2188:24921`](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=2188-24921) | [Side by side](evidence/comparisons/partial-invoice.png) | Issued invoice, remaining demand, quote and order status are separate, with the approved remaining-invoice action. Actual issued-record navigation tested. This fixture has no linked Production order, so the sample PRD row is absent. Production progress/linkage acceptance remains open. |

## Failure and alternate captures

- [Loading picker](evidence/runtime/order-item-picker-loading-390.png), [empty search](evidence/runtime/order-item-picker-empty-390.png), [unavailable inventory](evidence/runtime/order-item-picker-unavailable-390.png).
- [Fulfilment error/retry](evidence/runtime/order-error-390.png), [before matching](evidence/runtime/order-before-match-390.png), [saved checkout draft](evidence/runtime/order-checkout-draft-390.png).
- [Browser results, including expected injected console errors](evidence/browser-results.json).

These are recovery-state evidence, not newly approved designs or acceptance of every alternate Figma frame. No page exceptions occurred in the final run. Two connection-reset errors and one 503 are deliberate lost-acknowledgement/error fixtures and are retained in the results rather than suppressed.

## Acceptance remains open

No row in the 27-finding correction matrix or full state inventory is closed by these comparisons. Source-specific exception layouts (`2188:25780`, `2188:25880`, `2188:25914`), linked Make/receive progress, source advances, customization revisions/media and the new-order editor still need their complete workflows and comparisons. The user rejected the proposed overflow entry and will redesign that entry; the proposed generic actions sheet was removed. Existing editor/cancellation/revision handling is preserved at the technical `/sales/orders?id=…&editor=1` destination, **without adding a visible navigation entry**. Figma's full `2188:25572` screen and its redesigned entry remain unaccepted and are a release gap.

The local browser fixture has no hosted Supabase credentials. Local PostgreSQL API acceptance is recorded separately in [TEST_RESULTS.md](TEST_RESULTS.md). Real camera/scanner/share/printing, hosted authorization and Bridge/Tally acceptance are not inferred from these screenshots.

Reproduce captures with `scripts/sales-order-fulfilment-browser-tests.cjs`; assemble original pairs with `scripts/completion-visual-comparisons.mjs`. The exact tested commit is recorded in the PR after the source is committed and reverified.

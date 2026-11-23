# Native Figma comparison — review in progress

These are screenshots of actual operational React routes, not replacement mock pages. Reference exports are the native editable Figma frames in file `ecM1Kq4dgHe4s4uuesqtK7`. Browser shots use fictional fixtures at 390 × 844. Smaller 320 × 720 states are in the local QA root. **No merchant state is certified full visual/functional parity yet.**

Figma's first 32px are preview-only device chrome. They are absent from the app. Compare top-anchored content after subtracting those 32px; compare bottom-anchored sheets/actions by their distance from the viewport bottom. Different fictional names, reference lengths, photos and quantities are data differences, not permission to alter the visual grammar. Do not compare raw whole-image pixel percentages across those differences.

| Native Figma | Working app |
| --- | --- |
| Sell `2440:7389` ![Native Sell](evidence/figma-sell.png) | ![App Sell](evidence/app-sell.png) |
| Cart `2455:7165` ![Native Cart](evidence/figma-cart.png) | ![App Cart](evidence/app-cart.png) |
| Custom Make `2464:13831` ![Native Make](evidence/figma-custom-make.png) | ![App Make](evidence/app-custom-make.png) |
| Saved order `2464:14074` ![Native Order](evidence/figma-saved-order.png) | ![App Order](evidence/app-saved-order.png) |
| Customer-owned intake `2548:13510` ![Native intake](evidence/figma-custody-intake.png) | ![App intake](evidence/app-custody-intake.png) |
| Service checkout `2548:13614` ![Native service checkout](evidence/figma-service-checkout.png) | ![App service checkout](evidence/app-service-checkout.png) |
| Service review `2548:13640` ![Native service review](evidence/figma-service-review.png) | ![App service review](evidence/app-service-review.png) |
| Issued service invoice `2548:13683` ![Native issued service](evidence/figma-service-issued.png) | ![App issued service](evidence/app-service-issued.png) |

## Measured corrections and unresolved differences

- Sell: shared header is 94px; customer begins at app y156 (native y188 minus preview chrome), search y211 (native y243 minus 32), cards y327 (native y359 minus 32). Cards are approximately 169 × 245px, photo slot 149 × 137px. Add uses the approved 36px visual within a 44px hit target. Dynamic real/missing imagery differs. Full long-name/unavailable/loading/filter/scan state comparison remains open.
- Cart: corrected the 472px stretched sheet to the native 465px target (top y379 at 844px). Count is centered. The native neutral tertiary component now has its 36px visible border inside a 44px target, instead of a filled contextual button. Row is 108px, photo 64 × 66px; the named screenshot shows one piece while the reference shows two. Same-variant two-piece and mixed-item screenshots are separately tested. Subtotal/primary are within a few pixels; typography and all larger-basket state comparisons still require sign-off.
- Custom Make: native sheet is 594px, top y250. Explicit 24px editable textarea height removes the browser's default extra row height, which previously pushed fulfilment/price/save down by 30–50px. The primary now starts approximately y745 vs native y743. Remaining text baselines differ by roughly 2–8px; the editable name/price and background editor still need exact-state comparison. Source uses the same native control structure. Attachment upload protocol has isolated tests, **not** a live hosted-storage upload.
- Saved order: native 74px task header, 18px gutters, 76px reference block, 41px Items heading, 81px ready group, 92px custom row, 114px planning card and 123px single-primary footer. Plan counts/advance are authoritative, not inferred. Original 18px planning-card drift was corrected. Dynamic reference length and size labels differ. Tiny contextual chevrons, footer baselines and the remaining planning states still require review.
- Order actions `2464:15066` is implemented as `/sales/orders?id=<id>&actions=1`. **No new overflow/menu entry was invented:** the owner expressly declined one and reserved redesigning that entry. This is a real navigation/design blocker, not an approved complete workflow. Browser tests intentionally navigate directly to the approved destination and do not pretend an entry exists.
- Customer custody: native compact task/header, input fields, optional photo action, custody timeline and single footer. A discovered bottom-navigation overlap is fixed centrally in the app shell; tests hit-test and submit the intake primary. A new unsaved intake has no fabricated SO number. Exact worker-slip, all custody-result and financial exception states remain open.
- Service checkout: ordinary merchandise checkout is not reused visually. Header/body baselines are generally within 1–5px after the preview-only offset; full actual receipt shows only its native payment method, while partial/mixed receipts retain truthful amounts. Footer is approximately 2px from the reference.
- Service review: replaced merchandise's 652px sheet with the native 391px sheet (top y453), 180px source/payment summary, 17px heading and one Issue service invoice action. Preserves customer/manager approval, required service tax and actual-money validation. Bottom-anchored geometry matches; text baselines vary roughly 1–5px, and mixed/credit/long-name/error variants still need exact-state approval.
- Issued service: native 74px task header, 18px gutter, 86px record header, 45px Items title, 64px service line, 57px financial rows, 74px source block and 123px Share footer. Top content matches the native export after the 32px preview offset; footer is within 1–2px. Uses the shared approved 20px Back/chevron assets; the export's nested Back slot is 21px, a recorded minor difference. Share/view do not write or hand over. Navigation to garment custody requires a separate confirmed handover; the issued record does not expose merchant Return/Exchange. Additional financial/source states remain unverified.
- Return V2: browser tests cover default one-piece selection, review/cancel, explicit condition, credit/refund choice, deferred/actual payment and recovery. The rejected large V1 screen is not restored. Replacement selection/exchange results and several linked history screens still retain legacy presentation.
- More/invoices/Collections/corrections: functional source amounts are exercised in native SQL; that is **not visual acceptance** of their legacy layouts. These families, empty/error/success states and the remaining 365 merchant states must stay unverified until individually compared and exercised.

## Artifact locations and scope

- Full local root: `/private/tmp/threadflo-sales-v2-qa` (`new-flows`, `orders`, `aftercare`, `live-browser`, `regression-current`).
- `live-browser/`: actual browser → real Next Sales API → native PostgreSQL, deliberately lost committed response and same-invoice recovery. Only development bootstrap/optional photo-profile reads use fixtures.
- Other screenshots: actual UI with mocked fictional HTTP records. Database/API suites are separate; their persistence claims are not inferred from images.
- Existing refund and customer-account browser evidence is in `/private/tmp/threadflo-refund-qa` and `/private/tmp/threadflo-customer-account-qa`.
- Browser plugin was unavailable; the recorded fallback was Playwright with the already-installed Chrome. No external customer sites/cloud requests were permitted by those browser fixtures.

Continue the earlier broad parity audit separately. This Sales-specific registry does not turn the existing 630-state app-wide acceptance ledger green.

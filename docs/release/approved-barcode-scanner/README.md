# Approved barcode scanner

The implementation branches from the product integration branch `codex/threadflo-pilot-rc` at `621489132bd0aa7e1841e19a71ccb6779d9ecf2c`. The candidate branch is `codex/approved-barcode-scanner`. The reference is [16 · Barcode scanner · APPROVED](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=3022-2431).

| Approved states | Implementation | Evidence |
| --- | --- | --- |
| A00–A06, R01 · entry, camera and narrow phone | ProductCodeScannerDialog, useLabelCamera, decoder and scanner.css | [375 px](evidence/find-entry-375.png), [desktop](evidence/find-entry-1440.png). Camera permission and decoding have a dedicated Chromium harness. Physical iPhone checks are outstanding. |
| B01–B08 · find, open, suggestion and recovery | /scan, /api/scanner/resolve and /scan/item/[id] | [Explicit suggestion](evidence/explicit-suggestion-390.png), [lookup test results](evidence/lookup-results.json) |
| C01–C12 · Sales recognition, selection and add | SalesPieceScanner, SalesWorkspace and the existing draft writer in useSalesVisit | [Matched piece](evidence/sales-piece-match-390.png), [selected stock](evidence/sales-selected-piece-390.png), [draft results](evidence/sales-scanner-results.json) |
| D01–D07 · Production and recorded issues | ProductionWorkspace, ProductionRecords and /scan/item/[id] | [Item with multiple jobs](evidence/production-piece-linked-jobs-390.png), [lot without work](evidence/production-unlinked-lot-390.png), [job-slip and Back tests](evidence/lookup-results.json) |

The read-only resolver looks up exact recorded codes and supported aliases in the caller's permitted scope. It ignores case, preserves punctuation and leading zeroes, and reports distinct colliding identities as ambiguous. An authorized catalogue suggestion requires a second, explicit exact lookup. Production opens the item with its original piece or lot identity. Linked work is optional. A job slip opens its own authorized job.

Sales looks up stock under the active location and order, checks eligibility again on confirmation and uses the existing draft save operation. The fixture retained two distinct pieces of the same product and recorded two saves. Opening either lookup destination performed zero writes. These browser runs used controlled HTTP responses on the rendered application.

Contextual scanner callers in Purchase, Production issue/receipt/transfer, Sales returns, order handover and pickers retain their selection callbacks. General scanner entry points use item navigation. The invoice capture pipeline is separate.

The camera requests a muted inline video stream and uses native detection when supported or a lazily loaded ZXing decoder. The scanner releases capture on close and backgrounding and checks browser permissions when resuming. Primary references are the [ZXing JavaScript library](https://github.com/zxing-js/library) and [BarcodeDetector API](https://developer.mozilla.org/en-US/docs/Web/API/BarcodeDetector).

## Verification

| Environment and command | Result |
| --- | --- |
| TypeScript, `npx --no-install tsc --noEmit --incremental false` | Passed locally on the initial candidate. |
| Chromium, `node scripts/scanner-lookup-browser-tests.cjs` | Passed with HTTP fixtures at 375 × 812, 390 × 844 and desktop. |
| Chromium, `node scripts/scanner-sales-browser-tests.cjs` | Passed with HTTP fixtures, including explicit add, lot selection, duplicate guard and draft reload. |
| Fresh PostgreSQL replay, lint, production build, camera and invoice regression | Tracked by the approved scanner PR workflow. The final local PostgreSQL replay was interrupted by insufficient disk space. |
| Real iPhone Safari and installed PWA | Blocked. No device was available. Required on each surface: decode a printed label, deny/re-enable permission, background/resume and reopen. Record device model, iOS version and observed results. |

The evidence directory contains actual application renders with controlled inventory data. Device approval and release authorization remain outstanding.

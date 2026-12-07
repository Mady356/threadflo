# Approved barcode scanner

The implementation branches from the product integration branch `codex/threadflo-pilot-rc` at `621489132bd0aa7e1841e19a71ccb6779d9ecf2c`. The candidate branch is `codex/approved-barcode-scanner`. The reference is [16 · Barcode scanner · APPROVED](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=3022-2431).

| Approved states | Implementation | Evidence |
| --- | --- | --- |
| A00–A06, R01 · entry, camera and narrow phone | ProductCodeScannerDialog, useLabelCamera, decoder and scanner.css | [375 px](evidence/find-entry-375.png), [desktop](evidence/find-entry-1440.png). [Software-decoded label](evidence/camera-decoded-code128-375.png), [unavailable camera](evidence/camera-unsupported-375.png) and [lifecycle results](evidence/camera-results.txt). Physical iPhone checks are outstanding. |
| B01–B08 · find, open, suggestion and recovery | /scan, /api/scanner/resolve and /scan/item/[id] | [Explicit suggestion](evidence/explicit-suggestion-390.png), [lookup test results](evidence/lookup-results.json) |
| C01–C12 · Sales recognition, selection and add | SalesPieceScanner, SalesWorkspace and the existing draft writer in useSalesVisit | [Matched piece](evidence/sales-piece-match-390.png), [choose stock](evidence/sales-stock-selection-390.png), [selected stock](evidence/sales-selected-piece-390.png), [saved sale](evidence/sales-saved-destination-390.png), [draft results](evidence/sales-scanner-results.json) |
| D01–D07 · Production and recorded issues | ProductionWorkspace, ProductionRecords and /scan/item/[id] | [Item with multiple jobs](evidence/production-piece-linked-jobs-390.png), [lot without work](evidence/production-unlinked-lot-390.png), [job-slip and Back tests](evidence/lookup-results.json) |

The read-only resolver looks up exact recorded codes and supported aliases in the caller's permitted scope. It ignores case, preserves punctuation and leading zeroes, and reports distinct colliding identities as ambiguous. An authorized catalogue suggestion requires a second, explicit exact lookup. Production opens the item with its original piece or lot identity. Linked work is optional. A job slip opens its own authorized job.

Sales looks up stock under the active location and order, checks eligibility again on confirmation and uses the existing draft save operation. The fixture retained two distinct pieces of the same product and recorded two saves. Opening either lookup destination performed zero writes. These browser runs used controlled HTTP responses on the rendered application.

Contextual scanner callers in Purchase, Production issue/receipt/transfer, Sales returns, order handover and pickers retain their selection callbacks. General scanner entry points use item navigation. The invoice capture pipeline is separate.

The camera requests a muted inline video stream and uses native detection when supported or a lazily loaded ZXing decoder. The scanner releases capture on close and backgrounding and checks browser permissions when resuming. Primary references are the [ZXing JavaScript library](https://github.com/zxing-js/library) and [BarcodeDetector API](https://developer.mozilla.org/en-US/docs/Web/API/BarcodeDetector).

The [operational integration report](operational-integration.md) covers the release agent’s 19-file envelope, populated upgrade, lookup query plan and timings, printed-label workflow and new-session draft recovery.

## State coverage

| Frames | Behavior exercised |
| --- | --- |
| A00–A03, R01 | Empty manual input, Find, Sales and Production entries, and responsive layout. Chromium uses 375 × 812, 390 × 844 and a desktop viewport. Physical iOS keyboard behavior remains open. |
| A04–A06, C01, D01 | Shared camera startup, software decoding, denial, retry, missing capability, busy camera and foreground return. The camera harness supplies a video stream with printed Code 128 pixels. Sales and Production use the same camera component. |
| B01–B03, B07–B08, D02 | Lowercase item and full printed lot lookup, automatic destination, retained identity and Back. Opening and lookup are transient states. |
| B04–B06 | An explicit suggestion triggers a new exact lookup. Unknown input, a case collision and a connection failure have separate outcomes. |
| C02–C04, C08, C12 | Explicit add, duplicate button activation, duplicate label, saved count and continuous scanning. |
| C05–C07, C09–C11 | Known lot, physical stock selection, confirmation, lost save response, reconciliation and current sale. The saved draft identifies each stock row. |
| D03–D07 | An unlinked lot opens its item. An item with several jobs opens before optional history loads. Existing job screens handle linked work and exact job slips. |

## Verification

| Environment and command | Result |
| --- | --- |
| TypeScript, `npx --no-install tsc --noEmit --incremental false` | Passed locally and on the hosted application revision. |
| Chromium, `node scripts/scanner-lookup-browser-tests.cjs` | Passed with HTTP fixtures at 375 × 812, 390 × 844 and desktop. |
| Chromium, `node scripts/scanner-sales-browser-tests.cjs` | Passed with HTTP fixtures, including explicit add, lot selection, duplicate guard and draft reload. |
| Isolated PostgreSQL and authenticated HTTP, `SCANNER_TEST_HTTP=1 node --import tsx scripts/scanner-resolution-db-tests.mts` | Passed. Replayed 210 operational migrations. Verified lot/piece identity, suggestions, collisions, related jobs, restricted RPC grants, missing session and cross-business denial. |
| Chromium, `node --import tsx scripts/scanner-camera-browser-tests.cjs` | Passed all five modes. Chromium decoded Threadflo’s generated Code 128 pixels with the native detector disabled. Browser permissions and the camera feed were simulated. |
| Repository lint, production build, Smart Capture, retail and Production issue regressions | Passed on application revision `2fb22bc1`. Lint completed with warnings and zero errors. [Build, browser and regression results](https://github.com/Mady356/threadflo/actions/runs/47619557482). |
| Authenticated Chromium, `node scripts/integration/v3-item-directory.cjs "$status" "$output" scan` | Passed on a disposable runner with GoTrue, PostgREST and Storage. The owner posted a four-piece purchase. Cancelling left the draft empty. Confirming saved one original barcode, a repeated scan was rejected, and the saved line survived reload. All four stock records retained their original identities, quantities and statuses. [Authenticated piece review](evidence/authenticated-purchase-piece-390.png) and [hosted run](https://github.com/Mady356/threadflo/actions/runs/47619557482). |
| Physical iPhone Safari, iPhone installed PWA, Android Chrome and Android installed PWA | NOT_RUN on all four surfaces. Equipment or private HTTPS staging was unavailable. [Founder-assisted printed-label session](founder-device-session.md). |

The authenticated piece review shows the application at 390 × 844 using the barcode assigned when the fixture purchase was posted. The other browser screenshots use controlled HTTP responses or a controlled video stream. The repository’s [research integration acceptance suite](https://github.com/Mady356/threadflo/actions/runs/47619557448) also passed. The Vercel check reports an account block. Physical-device acceptance and release authorization remain outstanding.

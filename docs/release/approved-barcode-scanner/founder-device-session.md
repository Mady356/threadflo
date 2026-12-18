# Founder-assisted printed-label session

Equipment or private HTTPS staging was unavailable for this session.

| Physical surface | Verdict | Evidence |
| --- | --- | --- |
| iPhone Safari | NOT_RUN | Awaiting physical session |
| iPhone installed PWA | NOT_RUN | Awaiting physical session |
| Android Chrome | NOT_RUN | Awaiting physical session |
| Android installed PWA | NOT_RUN | Awaiting physical session |

## Set up once

1. Have the release operator confirm the private staging HTTPS origin, candidate SHA, isolated test business, branch and selling location. Record device model, OS/browser version, launch surface and local time per run. Sign in to the same synthetic business on each surface.
2. Post a synthetic purchase with two individually tracked pieces of the same item, size and colour. Open the recorded purchase, choose **Print labels**, inspect the two full barcodes and print them using the configured Bridge printer and supported paper. Keep both quiet margins. Photograph the physical labels alongside their dimensions. Record the purchase, initial stock IDs, quantities, location and job status.
3. Select an existing lot and its actual catalogue code, plus an issued job slip in the same branch. Record expected IDs. The audit fixture uses lot `FICBARA0001` and item `FIC-A-01`. Use those values only if they exist in staging. The PR screenshots refer to a disposable CI database.
4. On iPhone open the staging site in Safari and use Share → **Add to Home Screen** → **Open as Web App** when offered. On Android use Chrome → **Install app** or **Add to home screen → Install**. Launch each installed app from its own icon and confirm standalone display. [Apple installation guide](https://support.apple.com/guide/iphone/open-as-web-app-iphea86e5236/ios) · [Chrome installation guide](https://support.google.com/chrome/answer/9658361?co=GENIE.Platform%3DAndroid)

## Repeat on all four surfaces

Use a separate empty Sales visit for each surface. Record PASS, FAIL or NOT_RUN per step, the observed value, elapsed time and a screenshot or recording containing only synthetic data.

| Step | Founder action | Expected result |
| --- | --- | --- |
| First use and refusal | Set camera permission to Ask for the test origin. Open Find, tap **Enable camera**, deny the OS prompt and enter the item code manually. | The refusal-specific message appears. Manual entry opens the expected item. |
| Recovery | Allow camera access for the staging origin in website settings. Check the OS camera permission for the browser or installed app if needed. Return and tap **Try camera again**. | The rear camera starts. A physical label decodes. On iPhone check the Safari page menu or Settings → Apps → Safari → Camera. On Android check site information → Permissions → Camera and the OS app permission. |
| Find | Scan the first printed piece, return and scan the lot. Enter the unambiguous item code in lowercase. | Each opens the expected item. The original piece or lot ID is visible. |
| Production | In Production choose **Scan job slip**. Scan the piece, return, then scan the issued job slip. | The piece opens the product directly with its scanned ID. The slip opens its specific job. Stock and work status stay at their initial values. |
| Continuous Sales | Scan piece one and cancel. Reopen, rescan and tap **Add to sale**. Hold the label in view, remove it, and scan it again. Scan and add piece two. Scan the lot, choose stock and cancel. | Cancel leaves the visit empty. The first piece appears once, its repeat reports a duplicate, and the second piece has its own ID. The lot requires explicit selection. |
| Background and reopen | Background the app with the preview open, return, close and reopen the scanner twice. Repeat after briefly locking the phone. | Camera capture releases on close or background. Return gives one working preview or actionable retry. A known printed label decodes and manual entry remains usable. |
| Low light | Read both labels in normal light and then dim light. Record illumination conditions, distance, time to read and the actual code. Restore light and retry any failed read. | Successful reads match the printed identity. Failed reads leave the draft intact. Manual entry remains available. |
| Fresh session | Close the app, start a new sign-in, reopen the same visit and compare it to inventory and Production history. | Exactly two confirmed pieces persist. Stock quantities, locations, original barcodes and Production status match the baseline. |

Have a developer observe one successful physical read using Safari Web Inspector or Chrome remote inspection. Record whether the successful frame returned from native `detect(video)` or ZXing `reader.decode(video)`. If native detection is absent, a working camera and software decoder should still read the printed label. Record an unavailable decoder path as NOT_RUN and an unobserved path as unknown. Constructor presence alone cannot establish which path ran.

Attach the printed sample photo, receipt reference, exact candidate SHA, screen evidence, permission outcome, decoder path, resulting record or draft ID and before/after stock counts to each result. Keep credentials and session cookies out of evidence.

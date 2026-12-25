# Automatic invoice scanning — implementation and validation

## Purchase invoice camera: continuous document scanning (22 October 2026)

The main Purchase invoice camera (`PurchaseCamera`, invoice mode only) now uses the same detector as `LivePageScanner` through one headless hook, `lib/smart-capture/use-document-scanner.ts`. The hook owns the camera stream, 320px bounded detection every 300 ms, `StablePage` stability, automatic capture, still capture (`ImageCapture.takePhoto` with 10 s fallback to the full video frame) and re-detection on the acquired pixels. `LivePageScanner` renders the same hook, so there is one detection implementation. Item/garment photography (`GuidedProductCamera`, `ProductPhotoCapture`, the item-mode `PurchaseCamera`) is unchanged and never sees perspective logic.

Visible changes, all inside the existing camera layout: a thin outline on the detected page (mapped through `object-fit`, absent when nothing is detected), dynamic text in the existing caption line, `Done · N` in the previously empty right-hand control slot once a page is saved, and `Review pages (N)` / `Auto capture: On|Off` in the existing More menu (preference kept in `localStorage`). The review sheet reuses `Sheet` and the Supplier invoice viewer's controls.

Detector changes, each covered by `scripts/capture-v2-tests.ts`: every side must show a bright→dark edge (a shadowed corner previously yielded a clipped top-left corner at x≈0.46 on the synthetic fixture; it now abstains), pale-on-pale scenes report low contrast instead of edges, and a normalised luminance grid of the page interior (`pageSignature`) distinguishes a new sheet in an identical rectangle from the same sheet. `StablePage` re-arms on movement, absence or content change, and declines an auto capture whose content matches the last captured page (counted as `suppressed`; the manual shutter and explicit re-arm still capture). `PAGE_CHANGE = 0.18` is tuned on synthetic pages only (same page with jitter 0.02, different page with same template 0.33) and needs physical-device tuning.

Retention: each page is written to the existing purchase-photo outbox (IndexedDB) in one transaction before the camera counts it (`lib/threadflo/purchase-invoice-scan.ts`). A session row holds order, revision and history; page rows hold original files. Retakes keep the logical page id and add a version; superseded and removed captures stay local until Done. Scan rows are excluded from upload/restore loops until Done (`isInvoiceScanDraft`). Done finalizes atomically and idempotently: the session id becomes the ordinary invoice outbox row and reservation id, page files become `invoiceFiles` in active order, and `invoiceScanPages` carries corners and capture provenance. Reopening the same draft restores the session; nothing uploads before Done.

Correction reaches OCR: after originals upload and before the run is queued, `uploadPurchaseInvoice` verifies each cornered asset and calls the existing `/api/capture/assets/:id/perspective`. `queueCapture` snapshots the latest `document_scan` into the run manifest, and `invoiceSource` in the worker reads exactly that derivative, or the original when none was recorded. It never substitutes another derivative and logs `[invoice-worker] source` per page. One transient correction failure pauses for retry; a repeat or a rejected crop records `scan:null` and reads the original. Manual corners: local pages via the review sheet (`PageCorners` local mode), saved pages via Supplier invoice → Adjust corners, then the existing Read invoice again.

Not yet validated: physical iOS/Android cameras (still capture, autofocus, rotation, background/resume), hosted storage/derivative/OCR round trip, and any OCR accuracy effect of corrected pages. Local metrics are logged as `[invoice-scan]` on Done.

## Vercel invoice dispatch fix (1 October 2026)

Invoice enqueue and authenticated resume/retry POSTs now schedule the **specific invoice job** through Next.js `after()`. They use the existing `claim_capture_job` lease and checkpoint pipeline; GET polling remains read-only. No new migration or queue is introduced. A separately supervised invoice worker may coexist: the database lease still permits only one owner. Garment jobs are not dispatched in Vercel and still require their model worker.

The route allows 240 seconds; invoice execution aborts after 180 seconds (provider timeout remains 90 seconds). Verify the live Vercel project's effective duration supports this setting, preferably using Fluid Compute. `after()` is bounded by the hosting function lifetime, not an independent durable scheduler. If the function is terminated or tenant capacity is occupied, reopening the purchase sends a targeted resume POST; an unexpired lease is not stolen, terminal failures require explicit retry, and queued/expired jobs use the existing retry budget.

The purchase screen polls with a 15-second request timeout and stops its waiting UI after 210 seconds, retaining the source and offering retry, manual entry and Save & leave. Manual entry prevents late extraction from replacing corrections. Add photo opens the camera directly; Upload PDF and Enter manually are available at the top. The intermediate Source invoice sheet is no longer used by purchases.

### A read that dies midway (checked 25 December 2026)

The technology audit asked whether a bill read can stay "processing" for ever when the server dies mid-read. It cannot once someone looks at the purchase again, and no background worker or migration was needed:

- A dead read leaves its job `processing` with a 60-second lease that nobody renews (`lib/server/invoice-dispatch.ts`, heartbeat every 10 seconds). The lease, not a clock in the app, is the stale rule; it is far shorter than the route's `maxDuration` of 240 seconds.
- The purchase screen sends `{ action: "resume" }` on its first look and every 30 seconds while the read is queued or processing (`components/threadflo/purchase-entry/PurchaseEntry.tsx`). `dispatchInvoiceRun` leaves a live lease alone and hands an expired one to `claim_capture_job`, which in one locked step notes `worker_interrupted`, puts the same job back in the queue with a short wait, and after three tries marks it `failed` (`worker_interrupted: retry limit reached`). GET polling never starts or retries anything.
- One reader at a time: the claim takes the row with `for update skip locked` and a fresh claim token, so a second reader, a double press of Retry or a late answer from the dead reader is turned away. Retry and resume act on the same run, so no second job or draft is made.
- The screen stops waiting after 210 seconds and offers Retry saved invoice, Enter manually or Replace invoice.
- Changed on 25 December 2026: the screen used to show the job's short code (for example `worker_interrupted: retry limit reached`) as the reason. It now shows plain words from `lib/threadflo/invoice-read-message.ts`: "Reading stopped. Try again.", or after three tries "Reading stopped three times. Replace the invoice or enter it manually."
- Not covered: a read that dies while nobody has the purchase open stays `processing` in the database until it is next opened. There is still no unattended recovery.

Tests: `scripts/invoice-read-recovery.test.ts` runs the shipped claim function in an in-memory database (fast checks suite `bill-read-recovery`); `scripts/invoice-dispatch-tests.ts` is now in fast checks as `bill-read-dispatch`; `scripts/invoice-worker-tests.ts` remains the full database test.

The historical worker-only rollout instructions and test results below describe the earlier milestone, not hosted validation of this fix. New dispatch policy test: `node --import tsx scripts/invoice-dispatch-tests.ts`. Real lease regression: `scripts/invoice-worker-tests.ts` against an explicitly isolated local test database. Hosted OCR/provider/storage and physical-camera validation must be distinguished from mocked browser checks.

## Scope and current limits (30 September 2026)

Automatic capture is implemented using a replaceable, offline browser detector (`lib/smart-capture/scanner.ts`). It finds the bright sheet boundary on a contrasting surface; five stable samples trigger capture. It is **not** a general-purpose document model or Apple Notes parity. Low contrast, folds, busy/bright backgrounds and reflective paper may require manual shutter/corners. There is no invented glare diagnosis.

The scanner remains open between pages; Done returns to the same purchase and queues OCR. An explicit next-page control handles different invoices with similar geometry. Three missing-boundary samples re-arm detection; a brief missed detection does not. Upload failures retain a frame only in memory and block normal exit until retry/discard. Browser/process termination can still lose an unsaved frame. Original bytes are private, processed scans are versioned derivatives, and extraction is separate.

### Bounded engine decision

Compared the existing detector with [Scanbot Web introduction](https://docs.scanbot.io/web/document-scanner-sdk/introduction/), [initialization/licensing](https://docs.scanbot.io/web/document-scanner-sdk/detailed-setup-guide/initializing-the-sdk/) and [direct detection](https://docs.scanbot.io/web/document-scanner-sdk/scan-from-image/direct-document-detection-on-an-image/).

Scanbot documents web automatic capture, perspective correction and quality analysis, with modern Android browsers and iOS Safari support. Unlicensed sessions are limited to one minute; production needs a licence. No purchase, trial signup or terms acceptance was performed. Exact installed size, device performance, original-byte/coordinate export and deployment data handling were not experimentally verified, so no SDK integration is claimed.

Selected the existing controlled detector: no vendor credentials, network processing or additional runtime download. It samples at up to 320px every 300ms, lazy-loads the camera UI, uses genuine video/still pixels and re-detects on the acquired still. Still capture has a 10-second fallback; source resolution is never upscaled. Focus and torch are feature-detected. Detection runs on the UI thread at this bounded size; low-end device profiling and a dedicated detection worker remain follow-up work. Existing server perspective correction uses a recorded source mapping; no text reconstruction or aggressive enhancement is added.

## Durable execution / cutover

New migration: `032_durable_invoice_scanning.sql`. It depends on the existing 030 capture tables and 031 lease primitives. It adds current page-selection revisions and an invoice handler to **the same** `visual_pipeline_runs` queue, not another ownership mechanism. Garment worker claims remain garment-only. Invoice and garment lanes each permit two concurrent jobs per tenant, with the shared hourly claim budget retained. Each runner claims one job at a time.

Web routes only authorize/enqueue/read. The legacy `claim_capture_run` becomes a no-op at cutover, and request-scoped OCR execution has been removed. Drain old application instances before rollout; do not run the old web executor beside the new version. Existing unfinished legacy invoice runs should be explicitly re-read through the new queue after migration; do not mark them completed.

Run two separately supervised Node services from the repository root (Node 22, installed dependencies):

```sh
THREADFLO_WORKER_KIND=invoice node --env-file=.env.local --import tsx scripts/garment-worker.ts
THREADFLO_WORKER_KIND=garment node --env-file=.env.local --import tsx scripts/garment-worker.ts
```

Supply environment secrets through the service manager in hosted environments, not a committed env file. Both need the existing Supabase URL/service role and server authorization configuration. Invoice workers need the existing configured vision-provider credentials/model and native `sharp`; they do not invoke SAM/DINO. Garment workers retain their existing Python/model runtime requirements. Use systemd/container restart-on-failure (for example `Restart=always`, `RestartSec=5`), one process per lane initially, and a shutdown grace period longer than the longest active job. SIGTERM stops claiming after current work; forced termination is recovered after lease expiry. These are deployment instructions, **not a deployed service**.

Defaults: lease 60s, heartbeat 10s, worker deadline 600s, provider timeout 90s. A lease heartbeat does not extend the provider timeout or worker deadline. Extraction is checkpointed before mapping, and retries reuse compatible saved extraction. A provider response lost before checkpoint can repeat provider work/cost; there is no claimed provider-side idempotency. Business posting remains an explicit existing action.

Retakes, reorders and transformations invalidate stale output using saved selection revisions plus immutable source/derivative IDs. GET polling consumes no retry attempts. Evidence opens the actual source page (or full relevant PDF page), not fabricated bounding boxes. Transport re-read proposals only apply unchanged/non-manually-corrected transport fields. They never replace supplier choice or goods rows. Potential business duplicates are warned using supplier + reference + date/total; existing posting rules remain authoritative.

## Remote state: approval still required

The user reports having applied 031. Read-only REST probes of configured project **zfxfdnwidxkwbznmnwoy** found `visual_pipeline_runs.id`, but reported missing `lease_protocol`, `claim_token`, `lease_until`, `attempt_history` and `capture_run_id`. Lease RPCs were not listed in the exposed OpenAPI schema. This does not prove whether SQL was applied to a different target or whether schema exposure/cache differs. SQL function bodies and migration-history rows were unavailable through these probes. No remote migrations, uploads, tests or history changes were performed.

Before remote writes: confirm exact non-production project; inspect schema/function definitions and migration history read-only with SQL access; reconcile the discrepancy without blindly replaying 031. Then separately approve 032 plus an isolated test organisation, ordinary-user/other-tenant clients, and explicitly authorized invoice/saree fixtures. Never label the configured project staging based only on its presence in `.env.local`.

## Tests and honest boundaries

Local new empty database: `threadflo_scanner_20260930`, PostgreSQL 17 on loopback port 55439. Actual 031/032 functions applied against isolated minimal fixture tables; this is not a complete hosted Supabase/storage installation. No existing database was reset.

The task's isolated Next server and test PostgreSQL cluster were stopped after verification. Test data and logs were retained. Existing user application servers were not stopped. Restart the explicit cluster described in `GARMENT_WORKER.md` to reuse these fixtures; do not bootstrap this now-populated database again.

Passed local SQL/independent-process tests: simultaneous workers with one owner, renewal beyond lease, recovery after killed/expired worker, stale progress/result/error rejection, read-only polling, invoice extraction checkpoint reuse, source/transform revision fencing, separate lane capacity, cross-tenant enqueue denial, browser-role RPC denial and unchanged garment ownership regressions. Invoice provider/storage I/O was injected fixture data; this is not extraction accuracy or real signed-storage validation.

Passed synthetic browser camera test: genuine pixel-driven detection, automatic capture once, explicit re-arm, manual shutter, upload-failure local-only state and phone-width fit. Camera is a canvas media stream, upload is an intentionally failed mock. No real camera/autofocus/torch or hosted source persistence is established by it.

Run local tests:

```sh
node --import tsx scripts/capture-v2-tests.ts
node --import tsx scripts/voucher-calculation-tests.ts
# Use only a newly provisioned isolated database; bootstrap refuses a nonempty DB.
node --import tsx scripts/garment-local-db.ts --invoice
node --import tsx scripts/invoice-worker-tests.ts
node --import tsx scripts/garment-lease-tests.ts
# Set THREADFLO_GARMENT_DATABASE_URL to that loopback test DB for the three commands above.
THREADFLO_LOCAL_E2E=1 PLAYWRIGHT_SKIP_WEBSERVER=1 PLAYWRIGHT_BASE_URL=http://127.0.0.1:3019 PLAYWRIGHT_BROWSERS_PATH=./.playwright-browsers npx playwright test e2e/automatic-scanner.spec.ts e2e/capture-v2.spec.ts --project=chromium
```

The ₹122,252 calculation fixture remains unchanged and passes; it is not a live-provider claim. Sales search now reads the existing accepted profile projection, including colour/pattern/border/pallu text when selected. Unreviewed proposals do not enter it; Sales gets read permission, not profile-write permission. A real authorized saree review → hosted persistence → Sales demonstration is still pending the fixture and remote approval.

Fresh supplied-kurta run in this milestone: job `d6bfcf09-8a04-40cf-b0ed-a4c62ba92a36` in the isolated local database, one attempt, 225,615 ms total. Basic processing ~1,573 ms; combined SAM/DINO stage 12,256 ms (SAM initialization/inference 3,300/1,683.6 ms; DINO 535.1/115.2 ms, MPS). Semantic stage timed out after ~210,425 ms wall time and returned unavailable, preserving 140 raw regions/basic results in `needs_review`. Semantic initialization/inference timings were unavailable. This is **partial model output**, not full semantic success or an accuracy measurement. Build/browser work was running concurrently, so this is not a controlled comparison against the prior ~119-second run. No model was replaced or timeout inflated to conceal failure. End-of-semantic to durable completion was ~156 ms; the legacy visual fixture does not separately instrument all mapping/persistence costs.

Production build and typecheck pass. Repository-wide lint still reports two pre-existing errors in `design_handoff_purchase_invoice/support.js` (deprecated ReactDOM.render and reserved `module` assignment); changed scanner components have no lint errors. Existing application image/hook warnings remain. Mobile purchase reordering, explicit review/keep-current-entries and optional garment review browser regressions passed with mocked services.

`e2e/reviewed-sales-search.spec.ts` passed against the actual Sales component at 390px: an unaccepted synthetic colour did not match; accepting it via the canonical review service made the intended product match; clearing it removed the match after reload. Profile transport/persistence was mocked, so this is not a hosted saree demonstration. Screenshots are retained at `/private/tmp/scanner-auto-mobile.png`, `/private/tmp/capture-invoice-mobile.png`, `/private/tmp/capture-invoice-desktop.png` and `/private/tmp/reviewed-sales-search-mobile.png`.

## Physical-device and hosted acceptance procedure

1. On iOS Safari and Android Chrome over HTTPS, test denied/in-use camera, rear camera, manual capture, orientation changes, background/resume, track interruption and optional torch. Record model/browser versions.
2. Scan 3 pages continuously (including two with the same layout). Confirm overlay follows actual edges; no repeated stationary capture; all header/left/right/bottom content survives the crop. Test low contrast, skew, faded decimals, coloured text and handwriting. Keep imperfect pages for manual review.
3. Interrupt upload; verify local-only warning and retry/discard. After upload + durable enqueue, save/leave/reopen the same purchase. Confirm stored originals, derivatives and genuine extraction. Repeat from a second authenticated session and after a signed link expires.
4. Kill an active worker, wait past expiry, restart and verify one published result. Retake/reorder during work and prove old results cannot apply. Confirm other-tenant users cannot fetch source, evidence, job or profile. Use ordinary authenticated clients, not only service credentials.
5. Manually edit transport and goods while a transport re-read runs; apply proposals and confirm corrections/supplier/rows survive. Confirm no receipt/payment/accounting entry or garment acceptance happens automatically.
6. Review an authorized real saree, accept/edit colour/pattern/border/pallu suggestions, save and find it in Sales; reject/clear and prove those details no longer match after refresh. Record photo save, model loading, queue, inference, mapping and persistence times independently.

## Comparison harness (no measured real A/B/C results yet)

Use 10–15 authorized invoices when supplied. A=existing capture, B=actual supplied trusted scanner output, C=new scanner. Keep PDF trials separate. Do not synthesize B. Retain every run with identical extraction/model/schema/validation settings and reviewed ground truth.

`node --import tsx scripts/scanner-comparison.ts /absolute/path/trials.json` validates source checksums, equal per-document settings and unique runs, then reports means with measured counts. It does not call a provider, upload documents or invent measurements. Each trial has `documentId`, `variant`, `sourcePath`, `sourceSha256`, `groundTruthReviewed:true`, `extractionVersion`, `modelSettings`, `schemaVersion`, `validationVersion`, `runId`, and `metrics`. Metrics (nonnegative number or explicit null): `clippedContent`, `manualCornerAdjustments`, `retakes`, `falseCaptures`, `duplicateCaptures`, `fieldErrors`, `missingRows`, `duplicateRows`, `supplierSelectionErrors`, `correctlyUnresolved`, `inventedValues`, `correctionMs`, `uploadMs`, `queueMs`, `processingMs`, `totalMs`, `providerCalls`, `providerCost`. Counts require human review; missing measurements are not zero. No real authorized A/B/C set or physical device has been supplied for this milestone.

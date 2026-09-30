# Smart Capture v2 — implementation and verification

## Status and activation

Latest automatic invoice scanner and durable OCR path: see [AUTOMATIC_INVOICE_SCANNING.md](AUTOMATIC_INVOICE_SCANNING.md). That runbook supersedes the historical invoice executor/opt-in scanner notes below.

September 30 follow-up: garment ownership and automatic purchase-photo suggestions now use migration **031** and a separate supervised worker. See [GARMENT_WORKER.md](GARMENT_WORKER.md) for current activation, real local kurta proof and review behavior. The original verification history below describes the earlier v2 implementation, not hosted sign-off for the new path.

Implemented in the existing Next.js application; no deployment or live database migration was performed. Apply `supabase/migrations/030_smart_capture_v2.sql` after 029 in an authorized staging environment before testing real uploads. Existing basic entry and device/cloud draft workflows remain available when capture services are unavailable.

This is **not a production scanner-quality or model-accuracy sign-off**. Tests below use synthetic images/JSON, mocked browser API responses, an isolated PostgreSQL-compatible database, and a local browser. No paid SDK license was bought. No real supplier invoices or product photographs were sent to a model during this implementation.

## Connected workflows

- Purchase → Invoice: acquire original photos/PDF, private direct upload, stable page IDs and retake versions, reorder/remove selected pages without deleting originals, optional draggable-corner perspective correction/rotation and original comparison, durable extraction, explicit **Apply scanned fields for review** or **Keep my current entries**. It never receives inventory or posts accounts.
- Item setup: basic item remains saveable without a photo, run, or completed fashion fields. Existing basic-item persistence is unchanged; capture does not claim that an existing local Item Master operation became a new cloud transaction.
- Purchase item photo / existing product detail → optional clothing profile: category-specific image roles, preserved original views, quick semantic suggestions, source links, separate manual declarations/corrections (including explicit multi-fibre blends), explicit Accept / Reject / Clear. Adding another view of the same component/role replaces the current analysis selection but retains historical evidence.
- Optional associated-component and repeated-region controls assign server-owned IDs. Neither creates stock, establishes package inclusion, nor proves a region is visible. Component structure changes invalidate pending proposals safely.
- Existing product profiles bind to the exact authorized product and current branch. Pending Item Master/purchase-line profiles remain private, isolated draft identities. They are **not automatically promoted to a variant, lot, piece, shared design, manufacturer asset, or another visually similar product**.
- Item Master search includes only selected observations from authorized current-branch product profiles, with declared/observed basis shown for matches. It does not search unreviewed visual guesses as confirmed facts.
- Legacy progressive visual results no longer populate selected flat attributes or publish predictions automatically. Late results remain candidates; edited values are retained.

## Files and routes

| Area | Implementation |
| --- | --- |
| Original and derivative service | `lib/server/smart-capture.ts` |
| Durable workers / bounded queue | `lib/server/capture-runs.ts` |
| PDF validation | `lib/server/capture-pdf.ts` (bounded worker, structure only) |
| Perspective correction | `lib/server/capture-perspective.ts` |
| Capture, scanner and corner editor | `components/vision/SourceCapture.tsx`, `LivePageScanner.tsx`, `PageCorners.tsx` |
| Contextual clothing review | `ClothingEnrichment.tsx`, `ManualClothingDetail.tsx` |
| Browser upload / geometry | `lib/smart-capture/client.ts`, `scanner.ts` |
| Contracts / validators / projections | `lib/smart-capture/contracts/`, `generated/`, `validation.ts`, `profile.ts`, `views.ts` |
| Integration | `VoucherForm`, `ItemCapture`, `ItemMasterV2`, `PurchasePhotoReview` |

API surface:

- `POST /api/capture/assets`: authenticate, authorize target, reserve immutable source, issue path-scoped signed upload token. Browser sends the unmodified File directly to private object storage.
- `POST /api/capture/assets/:id`: verify acquired bytes, checksum, content MIME, size and dimensions; retain source even when later processing cannot succeed.
- `GET /api/capture/assets/:id?view=…`: authorize every original/derivative read; no public objects or arbitrary storage-key reads. Files above 4 MB use a 60-second scoped signed redirect to avoid function response limits; original redirects request download. `?metadata=1` returns authorized metadata for restoring corner edits.
- `POST /api/capture/assets/:id/perspective`: invoice-photo-only reversible warp with an actual normalized derivative-to-upright-source homography. Product photos are rejected.
- `POST /api/capture/runs`, `GET/POST /api/capture/runs/:id`: queue/read/retry from stored sources. GET is read-only. Product analysis is claimed by the separate lease-fenced garment worker; invoice processing retains its existing POST-triggered path. Product POST also supports cancellation without deleting the photo.
- `POST /api/capture/profiles`, `GET/POST /api/capture/profiles/:id`: exact-target creation, source attachment, manual observation and revision-checked explicit review. Clients cannot submit complete replacement profiles or reviewer identities.

## Schema mapping and security

Migration 030 creates service-only, RLS-enabled `capture_assets`, `capture_runs`, and `clothing_profiles`. Canonical JSON snapshots are stored as JSONB, not a table for every schema object. Source identity/paths/hash metadata are protected by a database trigger. Historical observations, reviews and assets must remain present in CAS profile updates.

The supplied v1 JSON Schemas and vocabulary are retained unchanged. TypeScript types are generated with `scripts/generate-capture-types.mjs`; runtime AJV validation uses the original schemas plus the semantic rules ported from the reference Python validator. There are 40 optional definitions, 19 visual-proposal-eligible definitions. No model authority over identity, package inclusion, prices, taxes, stock, fibre purity, measured dimensions, permission, or review actors.

Accepted values are a projection of review events. Supplier/manufacturer/label declarations retain their declared basis after acceptance. Supersedes and reanalysis do not deselect an earlier acceptance. Old ambiguous flat Fabric values are retained as legacy fields; no migration invents fibre/origin evidence for them.

Record/branch/business permissions are checked for sources, derivatives, runs and review. Pending drafts additionally require their creator. Same-origin checks protect browser mutations. Source files stay in `satvaseekr-evidence`, which migration 030 keeps private and raises to 25 MB per object. No new public storage policies are added.

Bounds: 25 MB/source; 50 MB/analysis; up to eight selected images or one PDF of 1–30 pages; 60 million source pixels; two active processing claims per tenant; three attempts/run; 30 new runs/hour (request guard); 60 claimed attempts/hour (atomic database guard); 200 upload reservations/1 GB per tenant per rolling day (atomic). PDF parsing runs in a five-second worker with a 128 MB old-generation bound and does not render or execute PDF scripts. Malformed/encrypted/over-complex files remain saved but cannot be analysed.

Derived coordinates are normalized to the full upright source. Upright frames retain dimensions; non-alpha frames use high-quality JPEG and alpha frames retain PNG. Analysis is bounded to a 2400px edge; thumbnails use an inside fit, not destructive square crops. No generative image editing, garment reshaping, paper enhancement or claimed colour calibration is used. The UI links full evidence when localization is unavailable.

## Scanner and model decision

Evaluated the current implementation against official [Scanbot web introduction](https://docs.scanbot.io/web/document-scanner-sdk/introduction/) and [image detection documentation](https://docs.scanbot.io/web/document-scanner-sdk/scan-from-image/direct-document-detection-on-an-image/), and the [OpenCV.js geometric-transformation API](https://docs.opencv.org/4.13.0/dd/d52/tutorial_js_geometric_transformations.html).

Scanbot offers a browser/WASM document scanner, document detection and original-image interfaces. Its documented no-license sessions are limited evaluation sessions, not authorization for an unrestricted production deployment. No license/credentials were supplied, so it is **not installed, enabled, or represented as working**. Reassess its current commercial terms, device matrix, source export and privacy behavior before a licensed integration.

The selected fallback is a replaceable `ScannerAdapter`: deterministic, local pixel analysis for a bright sheet against a contrasting background. It draws only detected boundaries. Experimental auto-capture is opt-in after stable detections; manual camera capture/upload always remain. This fallback deliberately abstains on uniform white frames and poor boundaries. It is not a general scanner SDK and has no measured mobile reliability claim. Draggable corners and a bilinear projective warp provide a working manual fallback. OpenCV is a feasible alternate adapter, not a dependency in this release.

Visual analysis uses the repository's existing Responses API adapter and configured `OPENAI_VISION_MODEL` / `OPENAI_OCR_MODEL` (existing fallback unchanged). Canonical `VISION_ANALYSIS_PROMPT.md` is used. A small transport DTO encodes typed values as JSON strings, followed by canonical and semantic validation; it does not replace the canonical schema. No expensive segmentation/similarity pipeline runs for this quick path. Provider token usage is recorded on capture runs; absent usage is null, not zero or an invented cost. Responses use `store:false`; this is not a claim about third-party contractual retention or training policy.

## Observed tests

- Supplied Python reference suite: **30 passed**.
- TypeScript canonical fixtures, model authority, source allowlists, accepted-vs-proposed separation, declared silk without invented percentage, retake history, normalized perspective mapping, uniform-white abstention, repeated stable-frame suppression, bounded real PDF parsing: passed.
- Migration 030 applied twice in PGlite: private table privileges, cross-tenant and stale-revision CAS rejection, immutable source protection, atomic worker claims and limits: passed.
- Existing invoice/provider suites: **35 + 9 passed** (provider requests mocked).
- Invoice discount/freight example: ₹121,400 − ₹6,070 + ₹1,100 + ₹5,821.50 + ₹0.50 = **₹122,252**; totals review and field mapping regression passed.
- Existing voucher-calculation, Intelligence and progressive-latency regressions: passed.
- TypeScript type-check and targeted lint: passed. Repository-wide lint still reports two pre-existing errors in `design_handoff_purchase_invoice/support.js`.
- Local Playwright: **6 passed** across capture and purchase draft recovery. Basic item without a photograph; retained/reordered pages; partial result does not complete early; explicit apply/keep decision; explicit clothing acceptance; phone-width checks; failed/slow cloud and device persistence recovery. API persistence/model responses are explicit fixtures, not proof of live Supabase or model performance.
- Isolated optimized Next.js production build: passed. Existing Supabase middleware Edge-runtime and project lint warnings remain. PDF parser dependencies and the canonical prompt were verified in the build's route tracing manifest.

Screenshots were written outside the repository to `/private/tmp/capture-invoice-mobile.png`, `/private/tmp/capture-invoice-desktop.png`, `/private/tmp/capture-clothing-mobile.png`, and `/private/tmp/capture-basic-item-mobile.png`.

Final browser rerun: six passed in 29.1 seconds on isolated local Chromium, 390 × 844 mobile and 1440 × 1000 desktop capture views. Earlier hot-reload runs had navigation timeouts; the final run used a fresh development server and a 20-second item-navigation allowance for cold route compilation. The Browser plugin/agent-browser binary was unavailable, so verification used the repository's Playwright setup. This does not replace real-device testing.

## Remaining release gates / disabled capabilities

1. Apply 030 and verify signed uploads, denied cross-user/cross-tenant requests, worker interruption/retry, provider extraction and private evidence downloads against authorized staging Supabase. These live checks have **not** been performed.
2. Physical iOS/Android autofocus, camera orientation, glare, low light, reflective textiles, slow uploads and browser compatibility are unverified. Synthetic browser tests do not establish device reliability.
3. No authorized representative image dataset was supplied. Start the pilot below before any scanner-quality or attribute-accuracy claim. Automatic acceptance remains disabled.
4. Cross-organization/manufacturer reuse, permission grants, automatic identity merges, variant/lot/piece promotion and copying to shared designs remain disabled. Existing known-product views are reused within their exact profile; historical images without proven provenance are not silently imported.
5. Organization-specific vocabulary editing/aliases are not enabled: all profiles pin the supplied v1 registry and unknown values require `other` plus original wording. Item Master search now consumes selected product profiles, but existing analytics and Intelligence are not yet consumers of that projection. Draft-profile promotion needs a trusted domain identity/linking operation, not a browser-side assertion.
6. Generic glare/blur confidence, dense dewarping, background masking and calibrated colour are not enabled. White pixels are no longer called glare. The user can continue manually when quality prevents extraction.

## Pilot protocol (not yet executed)

Use 30–50 authorized invoices, 50 sarees with relevant views, and a small other-category set. Assign record IDs, permission owner, acquisition device/browser, light/paper/fabric conditions, raw/processed asset IDs, independently checked gold values and split **before** testing. Keep every view of one garment in one split; keep near-duplicate invoice templates out of held-out comparisons.

Measure critical supplier/identifier/quantity/price/charge/tax correctness, missing and duplicated rows, abstention, per-attribute precision and coverage, retakes, operator correction time, stage latency, provider token usage and actual billed cost per completed record. Compare raw vs processed for each case rather than judging cleaner appearance. Report sample counts and uncertainty per field; do not turn schema validity into an accuracy score.

Release gates: zero unauthorized access, zero source replacement, zero silent stock/accounting posts, zero late accepted-value overwrites, no loss of draft on analysis failure, owner-approved field-specific precision/coverage thresholds, and successful supported-device tests. Until these gates are met, every extracted value remains reviewable and every visual proposal requires explicit acceptance.

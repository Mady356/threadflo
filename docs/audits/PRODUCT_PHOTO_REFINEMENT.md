# Product-photo refinement — 2 October 2026

## Design checkpoints

Rendered the supplied `Threadflo Product Photos Wireframes.dc.html` and read its bundled design system before implementation. The older illustration was not the specification. Confirmed the browser renders Tiro Devanagari Hindi, not Georgia. Shared UI uses Inter 500 / 15px / 1.55, Tiro headings, Ajrakh blue, a 390px phone canvas, 4:5 contained hero and 48px thumbnails.

Implemented states 1a–1f in the existing shared passport, not new app destinations. Kept app navigation and existing product identity. Detail, colour, evidence review, image viewer, capture and optional status reuse existing product/profile permissions.

Intentional refinements from the HTML:

- No generic Review footer. Purchase and Sales have contextual return labels; Sales returns to variant/quantity selection rather than silently adding an item. Ask Threadflo opens an unsent question with the exact product identity.
- Availability and karigar custody remain separate. Unknown availability is not presented as zero. Product history is a small secondary link.
- Review uses the suggestion's actual evidence asset and stored bounding box; absent geometry is explicitly labelled as a whole-source view. Saved values, suggestions, rejection and confirmed clearing remain distinct.
- Colour family and sampled photo shade are separate fields. Sampling requires a chosen photo area, with a warning to avoid background/skin and no claim of calibrated fabric colour. Original images never change.
- Capture has a large preview and optional role/main choice. Add retains same-role photos; Replace targets an exact asset. Main-photo selection is explicit. Historical assets and evidence remain stored.
- Save returns to the task after local persistence; cloud attachment and analysis continue with compact, truthful status. Failed uploads retain the local original. Retrying an analysis enqueue failure does not upload or attach again. Status-fetch retries only poll; they do not consume analysis retries.
- Root controls stay in document flow so they cannot cover long content; sheets retain their own action footer. Viewer supports zoom, pan, swipe, keyboard navigation and display-only rotation.

## Code map

- `components/passport/SharedPassport.tsx`, `passport.css`, `PassportButton.tsx`: shared states, evidence, colour review, contextual return.
- `ProductImageViewer.tsx`, `PhotoShadePicker.tsx`, `ProductPhotoCapture.tsx`: viewer, actual pixel sampling and durable capture/status.
- `lib/passport/photo-upload.ts`, `lib/threadflo/purchase-photo-outbox.ts`: resumable local photo workflow.
- `lib/smart-capture/views.ts`, schema/generated types/validation: explicit active-photo selection and main-photo identity, backward-compatible with older profiles.
- Capture profile APIs: authorized revision-checked photo attachment and main-photo selection; catalogue thumbnail projection.
- Item Master and Sales: shared main-photo projection. Purchase: contextual passport return. Intelligence: authorized product-question prefill, not automatic sending or a new product-analysis backend.

## Verification

Passed:

- TypeScript `tsc --noEmit`.
- Production build (199 pages); existing Supabase Edge-runtime warning remains.
- Focused lint: no errors; private/local image elements retain Next image advisories.
- `product-photo-experience-tests.ts`: same-role Add, exact Replace, main selection, retained observations/evidence, invalid identity rejection and scoped shade review.
- `product-photo-recovery-tests.ts`: enqueue failure retains original, retry does not reupload/reattach, reopening completed work does not enqueue again.
- `passport-tests.ts`: review/clear/reject separation, atomic colour batches, identity retention, stale revision rejection and stock bucket checks.
- `test:capture-v2`: canonical contracts, migration isolation/concurrency tests and generated-type consistency.
- Real isolated local passport API: simultaneous reviewers yield one CAS winner, stale/mismatched operations rejected, forbidden Sales writes rejected, wrong profile/product/document evidence rejected, SKU/subject unchanged.
- Browser six-state checks with local kurta fixture and mocked upload/analysis writes: viewer controls, correct evidence identity, relevant Clear visibility, no Collar neckline option, sampled shade, failed-save recovery and background status. Widths 320/390/1440 and increased text had no horizontal overflow. No page errors.

Full repository lint is not clean: two pre-existing errors in `design_handoff_purchase_invoice/support.js` (deprecated ReactDOM.render and assigning `module`), plus existing warnings. Those reference files were not modified.

Sales connected integration tests refused to run without their explicitly named isolated database; Production integration tests were not run. Existing databases were not reset or repurposed.

## Limits and pending validation

- No push, deployment, remote migrations or hosted upload/write tests were performed. This change needs no new SQL migration; photo selection is optional profile JSON.
- Hosted storage/worker execution, physical mobile camera/pinch behavior and complete Purchase/Sales draft-continuity flows still require end-to-end validation.
- Screenshots use the real authorized kurta photograph with synthetic catalogue facts and roles. They are UI evidence, not model-accuracy evidence. The local shell's existing “Staging database” label does not mean a remote staging database was used.
- Wide saree, folded garment, close-up and shop-background validation awaits authorized fixtures. Requested these from the user; did not fabricate them.
- Existing analysis supports at most eight selected sources and its existing byte limit. Larger galleries can retain photos, but analysis may need fewer sources; its failure is visible rather than silently dropping images.
- Ask Threadflo currently receives exact identity through a prefilled, user-confirmed question; this does not promise new server-side product RAG capabilities.

## Screenshot evidence

Local browser artifacts: `/private/tmp/product-1a.png` through `/private/tmp/product-1f.png`; failure state `/private/tmp/product-1f-failure.png`; responsive checks `/private/tmp/product-responsive-320.png`, `/private/tmp/product-responsive-1440.png`, `/private/tmp/product-large-text.png`. Reference render: `/private/tmp/product-reference.png`.

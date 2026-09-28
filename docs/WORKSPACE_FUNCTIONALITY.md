# Workspace functionality audit — 2026-09-28

Scope: the current Purchase, Production, Sales, Intelligence and More tabs, their shared forms, directories, and navigation. Existing uncommitted work was preserved. No production records or database migrations were changed.

## Changes

- Preserve barcode query parameters in search; show a missing-record state instead of an endless loading message.
- Initialize drafts after operational hydration, prevent late remote drafts from replacing edited or completed forms, reject malformed stored drafts, and prevent changes to confirmed documents.
- Preserve invoice camera/upload selection, add new items directly from manual purchase entry, validate numeric inputs and dates, and recheck selected-location stock before saving.
- Use the selected selling/source/return location in the operational adapters and local stock mutations. Match the selected customer by ID; do not merge unrelated customers with empty phone numbers.
- Keep both stock updates when a multi-item transfer/return runs sequentially. Reject missing original records instead of silently substituting the first record.
- Resolve job receipt line identities from their originating job and count earlier receipts when calculating the remaining quantity.
- Correct the return-condition control's item index when earlier rows have zero quantity. Quantities not received remain pending; the unsupported “Short” input no longer suggests it posts a loss.
- Give unknown/out-of-stock barcode scans feedback, prevent repeated Intelligence submissions, and show progress while a question is being answered.
- Keep modal focus stable while typing. Initialize item/contact editors from loaded data; expose contact creation. Item name, colour and selling-price edits update linked local product/stock views.
- Replace unavailable import links with CSV validation, preview and import for items, suppliers and customers. Reject duplicates and malformed rows; catalogue import does not post opening stock. Existing CSV/JSON exports remain available.
- Repair Item codes navigation, expose Settings and permission-controlled administration links, and clarify automatic document numbering.
- Allow an isolated Next build directory and exclude third-party/design-handoff/generated source from application lint.

## Verification

`npm run test:workspace` covers CSV parsing, invalid voucher values, all seven submission adapters and partial-receipt identity mapping.

`e2e/workspace-functionality.spec.ts` exercises the current tabs/directories, barcode deep links, missing records, CSV import and reload, contact editing, purchase and supplier return, sale and customer return, multi-item transfer, partial job receipt, reports, and downloads. It explicitly requires `THREADFLO_LOCAL_E2E=1` and an isolated local server with Supabase disabled. Each browser context has separate local data; visual-service requests are stubbed as unavailable.

Example isolated server:

```sh
NEXT_DIST_DIR=.next-functional NEXT_PUBLIC_SUPABASE_URL= NEXT_PUBLIC_SUPABASE_ANON_KEY= NEXT_PUBLIC_OPERATIONAL_BACKEND=local NEXT_PUBLIC_SATVASEEKR_APP_ENV=development npm run dev -- -p 3017
```

Run browser checks:

```sh
THREADFLO_LOCAL_E2E=1 PLAYWRIGHT_SKIP_WEBSERVER=1 PLAYWRIGHT_BASE_URL=http://localhost:3017 npm run test:e2e -- e2e/workspace-functionality.spec.ts --project=chromium
```

TypeScript, the production build, inventory/security/accounting/owner regression checks and application lint were also checked. Lint retains existing image and React-hook warnings.

## Remaining scope and production limitations

This is not certification that every historical route or external integration is complete.

- Legacy routes deliberately marked unavailable in `lib/threadflo/routes.ts` remain unavailable, including several accounting, approval, alteration and production tracking screens.
- Live Supabase cross-session persistence, master/permission writes, RLS, configured authentication and migrations were not exercised by these local browser checks. Local master saves/imports use the existing store; their success does not establish server persistence.
- OCR, visual jobs, uploads, Tally, WhatsApp, Zoho and hardware printing require their configured services and separate integration verification. No credentials were changed or external messages sent.
- Damaged/rejected stock disposition still needs end-to-end reconciliation: the existing database return procedure restores stock as `in_stock`, and the local receipt stock helper consumes received quantities separately from rejected quantities. The corrected condition selector and payload preserve the choice, but do not complete this inventory policy.
- Multi-line backend job operations use individual server commits. Whole-document atomicity and recovery across those commits are separate backend work.

## Latency improvements — 2026-09-28

- Operational hydration shares an in-flight request, applies its result after React effect replay, and timestamps successful hydration rather than the request start. Failed loads time out and forms expose a retry action. This does not cache authentication or bypass authorization.
- Parent-scoped child-table queries run in batches of four, stopping at the existing snapshot limit. Voucher/search document reconstruction is memoized between local input changes.
- Invoice upload and OCR start together. The original uploaded source remains attached when OCR fails. Network deadlines prevent an unresponsive service from leaving the form busy forever.
- Successful OCR results are deduplicated and cached for ten minutes in the server process, up to 40 entries. Keys include the verified business/user, content hash, document kind and configured models. Failed results are not cached; remote URLs and unverified sessions bypass this cache. A restarted or different server instance has a cold cache.
- Classical image structure is published as a processing preview; semantic analysis overlaps geometry/SAM/DINO processing. Only finished, durably saved jobs are reported as complete. Both purchase review and the vision lab display intermediate results.
- Purchase polling runs concurrently across pending photos without overlapping polling cycles, cancels on cleanup, locates the current line after the response, and skips unchanged revisions. Final suggestions improve untouched preview fields without overwriting owner edits.

Measured on this workspace's two bundled fixtures using `scripts/benchmark-preview.ts`: classical previews took **1,033 ms** for `kurta_front.png` and **1,181 ms** for `garment_patchwork.jpg`. These are local computation measurements, excluding upload/network time and deeper model processing—not a production latency guarantee. Newly processed OCR/AI results are not instantaneous. Reused results avoid inference; previews allow review to start earlier. Python model initialization remains a cost on new analyses.

`npm run test:latency` covers bounded concurrency, duplicate suppression, cache isolation/expiry/eviction/failure retry, and preservation of edited suggestions. Visual persistence checks cover previews remaining `processing` until completion. Browser scenarios additionally verify preview visibility during processing and OCR beginning before upload completes while preserving the source on failure. No paid live OCR request or hosted-model benchmark was used for these checks.

For deployed performance, run the production build (`npm run build`, then `npm run start`) rather than the development compiler (`npm run dev`); cold route compilation is part of development navigation time.

Final local verification: production build and TypeScript pass; application lint has no errors (existing warnings remain); inventory and operational security regressions pass; all ten browser scenarios pass across the main run and targeted rerun. The preview and OCR browser scenarios use mocked service responses to verify orchestration, not model accuracy or live provider speed.

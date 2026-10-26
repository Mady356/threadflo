# Production: worker-first directory

Implements the supplied `Threadflo_Production_Compact_Worker_Rows_Design_Package.zip` v1.1 against the existing Production workspace. Prototype names, photos, balances, dates and demonstration state are not application data.

## Release and compatibility

Apply **080_production_worker_directory.sql** in the same Supabase project as the app. It adds read projections, an explicit Sales assignment command and optimistic worker edits. It does not backfill jobs, rewrite identifiers, move stock, record payments or print. Existing worker records, jobs, codes and barcodes retain their identities.

The server falls back to the existing job overview when the new projection function is absent (PGRST202/42883). The new directory becomes available after 080 and the PostgREST schema refresh included in the migration. More → Job Workers resolves to the same Production directory. No second worker master is created.

## Frame mapping

| Package frames | Application surface |
| --- | --- |
| 01, 15, 16, 19, 20 | `/production`: compact worker rows; work-type filters; combined worker/job/item search; loading, empty and no-match states |
| 02, 08, 14 | `/production?worker=…&entity=…`: Active/Completed jobs, worker details, durable contact/capability edits and account totals |
| 03, 04 | Send work starts one draft with its worker and chosen capability; existing source, exact-stock selection, output conversion, instructions, references and rate controls remain |
| 05, 12 | Existing `/production?job=…&entity=…` detail, including the original Sales allocation link |
| 06, 07, 18 | Exact-job receipt and inspection sheets; partial returns, held stock, rework and customer reservations remain authoritative |
| 09 | Add worker sheet, multiple saved capabilities on the same external-party identity |
| 10, 11 | Conditional Assign worker row → existing Sales request → worker → linked draft. Issue is a separate command |
| 13 | Existing job PDF, native share and Bridge print transport; opening a slip does not issue again |
| 17 | Existing uncertain-operation check/retry with the original operation ID and payload |

Serialized one-piece inventory uses returned/held checkboxes and exact barcode scanning. A repeated scan sets the same selection rather than increasing its quantity. Legacy pooled stock, measured materials and transformation jobs keep their established quantity/material controls; the UI does not invent per-piece identities for them. New same-item garment drafts support partial receipts; transformation finalization remains available. Existing jobs retain their saved receipt policy.

Worker accounts aggregate the existing charge/payable rules across the authorised branch, rounded per job to currency precision. Unknown/unagreed charges stay explicitly unknown. Completion and payment remain separate. Work types are neutral categories, not status colours. Due dates use the branch reporting timezone; unconfigured branches use UTC rather than a fixed India calendar.

## Reliability and access

- Worker counts aggregate all authorised branch jobs in PostgreSQL; the directory and job lists are paginated. Idle workers remain visible. Multiple capabilities do not duplicate workers.
- Exact job references bypass a directory type filter, while ordinary searches combine with it. Scans still resolve through authorised API reads.
- Assignment locks the original sale, line and reserved stock, then links one draft. Replays/concurrent assignments return that job. No custody change occurs until issue.
- Worker edits check the saved update timestamp; stale edits fail. Archived identities remain available through history and cannot be sent new work.
- Read and write permissions are separate; explicit ledger denials apply to home and job-detail reads. New mutation RPCs are service-role only.
- Late home responses cannot erase active job custody. Late detail responses cannot close a newer receipt sheet. Scanner loading preserves the active form and inspection selection.

## Verification

Local validation uses an opt-in loopback PostgreSQL database whose name begins `threadflo_production_isolated_`. Never point the fixture scripts at a hosted database. Install the full migration chain with the existing `scripts/intelligence-local-db.ts` scaffolding in a fresh allowed Intelligence test database, then rename that **local** database for the Production harness. Platform auth/storage/vector objects in that harness are scaffolding, not hosted-provider acceptance.

Run `npm run test:production`, `npm run test:production:workers`, and `node --import tsx scripts/production-worker-browser-seed.ts` with `THREADFLO_PRODUCTION_TEST_DATABASE_URL` set to that database. The browser seed uses stable fixture identities and retains an existing seed instead of recreating it.

Run `npm run test:production:e2e` against that isolated server using `PLAYWRIGHT_SKIP_WEBSERVER=1`, `PLAYWRIGHT_BASE_URL`, `THREADFLO_PRODUCTION_TEST_TOKEN` and the installed `PLAYWRIGHT_BROWSERS_PATH`. Bind Next to exactly `127.0.0.1`; configure the Bridge host separately so middleware does not treat the app as the Bridge surface. Disable hosted Supabase credentials for this local server.

Verified worker filters, name/job search, separate drafts for one worker, account access, Sales assignment, exact barcode receipt selection, holds, partial receipts, transformation reconciliation, offline save, lost-response recovery, immutable codes/barcodes, concurrent replay, read/write denials, stale master edits and archive history. Viewports: 360, 390, 430 and 1440 pixels. Browser plugin was unavailable; verification used Playwright Chromium. No live business transactions were created.

## Visual comparison and boundaries

Compared the supplied `screens/01_workers.png` and `screens/02_worker.png` to native 390×844 browser screenshots, plus narrower/wider layouts. Checked the flat 72px minimum rows, sibling 44px Send work target, 28px serif heading, Inter controls, retail colours, 16px gutters, scrolling work-type pills, worker tabs, job cards and contextual action dock. Removed legacy CSS overrides that changed typography/button treatment. Copy follows the supplied action vocabulary; saved names, dates and counts replace the fictional sample values.

Intentional differences: existing app Help/branch selector and web navigation remain; operating-system status-bar artwork is not app UI. Missing real product photos use the existing image placeholder, never the package's fictional garment images. Legacy pooled/measured receipts retain numeric controls. Saved drafts open a paginated chooser; each page contains at most twenty entries without losing access to older drafts.

Hosted acceptance of the new directory awaits 080. Physical camera permissions/decoding, mobile soft keyboards, printers and bank/provider execution were not established by the local browser harness. This UI change does not certify Bridge or payroll/payment compliance.

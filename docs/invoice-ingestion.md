# Reserved, single-ingress invoice ingestion

## Scope and deployment

Implemented against main `0acce42`. This is an additive ingestion change, not a purchase workflow redesign. Apply `supabase/migrations/050_invoice_ingestion.sql` **before** deploying the new client/server. No remote migration, production upload, or provider benchmark was performed during implementation.

Run the existing supervised worker with `THREADFLO_WORKER_KIND=invoice` and the expected-project safety configuration. It now recovers pending ingestion reservations, including uploads whose final browser acknowledgement was lost. `after()` remains an acceleration only; without the supervised worker, unattended recovery is not guaranteed. Invoice workers do not require the garment Python runtime. Keep the existing worker lease migrations installed.

## Previous pipeline

Legacy InvoicePurchase: capture → multipart upload through the app → durable vision document → browser POST `/extract` → request-based OCR → review.

PurchaseEntry already used direct private storage: per-page reservation → upload → browser POST capture/start → verify → durable leased OCR → review.

## Implemented pipeline

Capture → retain originals in IndexedDB → atomic reservation of document, extraction, session and ordered assets → deliver extraction ID and begin read-only polling → upload each original directly to private storage once → small finalization acknowledgement → server verifies every source and automatically enqueues the existing leased invoice worker → canonical result checkpoint → normalization → human review.

If the browser disappears after bytes arrive, the supervised worker checks the reserved object paths and performs the same idempotent finalization. The browser never sends invoice bytes to a second OCR endpoint and never POSTs `/extract` for new ingestion. Finalization remains one small control request for low-latency handoff, not a second file transfer. Polling never starts OCR.

The provider still needs the **complete verified source**. This does not claim simultaneous byte-stream OCR, nor guarantee that OCR starts before storage finishes. It removes the legacy app-server file proxy and request-lifetime OCR execution, batches page reservations, establishes durable recovery before bytes, and removes a distinct client extraction-start operation. The modern one-page path does not gain a fewer-control-request guarantee.

## Independent states and failure behavior

`invoice_ingestions.upload_status` tracks reserved/uploading/ready/failed separately from the extraction. Client transport failures also retain an explicit failed outbox record; if the browser cannot contact the server, server upload status may remain uploading until recovery/finalization. No false durability is inferred from a local preview.

| Situation | Behavior |
| --- | --- |
| Bytes not yet verified | Extraction waits for source; originals remain in the local outbox. |
| Verification fails | Persistence is failed, OCR is not queued, retry retains the same identity. |
| Upload and OCR succeed | Transition to existing review and photo workflow; no automatic posting. |
| Upload succeeds, OCR fails | Original remains ready. Retry reading uses the leased job; manual entry remains available. |
| Finalization response lost | Replay recovers the same source/run; completed page checkpoints prevent retransfer. |
| Browser closes after transfer | Supervised recovery verifies and queues the reservation without a browser. |
| Browser closes before transfer completes | Reopen on the same device to resume retained originals. Web background upload while closed is not promised. |
| Extraction complete, reload | Durable extraction mirror and stored session references recover the result. |
| Secondary processing fails | Original durability is not downgraded. Existing OCR checkpoint avoids unnecessary provider repetition. |

The current complete-source design cannot produce successful OCR before its original is verified. Server posting guards nevertheless reject a required non-durable ingestion/document reference. Item-photo background saving is unchanged. Financial mutations, human confirmation and accounting behavior remain separate.

## Security and idempotency

Reservation is one transaction with an advisory identity lock. Replay requires identical tenant, operator, target and ordered descriptors. The service-only table/RPC are not accessible to anonymous/authenticated database roles. App endpoints enforce authentication, branch/target authorization and ownership. No client storage URL is accepted. Existing quotas, private paths, signed sessions, byte-size checks, MIME sniffing, PDF inspection, source hashes, selection revisions, lease claims and fenced publications are reused.

The ingestion ID deterministically identifies the document, extraction and capture run. Source ordering is frozen before bytes; queueing requires every page. Existing pre-cutover outbox checkpoints still finish via their previous path. Explicit Read Again uses the existing retry mechanism, not reservation replay.

## Measurement and bandwidth

No production before/after latency numbers are available. Mock timings are deliberately not presented as performance gains.

| Metric | Before | After |
| --- | --- | --- |
| Capture → provider start | Not measured | Instrumented; live measurement pending |
| Capture → review | Not measured | Instrumented; live measurement pending |
| Browser full-file transfers, one original | 1 by old source inspection | 1 observed in instrumented client test, including lost-finalization retry |
| Legacy one-page control requests excluding file transfer/polling | 1 extraction-start by source inspection | 2: reserve + finalize |
| Modern N-page controls excluding file transfer/polling | N reservations + 1 start by source inspection | 1 batch reservation + 1 finalize |

The lost-ack test observes 4 small controls (reserve/finalize twice), but only 1 original transfer. Resumable uploads use multiple chunks; failed transmissions may require retry. Those are not duplicate uploads to OCR.

Client logs `[invoice-ingestion-client]` correlate reservation, upload start/complete, extraction queue, provider-start observation and review-ready with elapsed time from local capture. Provider-start observation includes polling delay; the worker's persisted `extracting.at`, `extraction_saved.at`, `validating.at` and `suggestions_ready.at` give exact worker phase boundaries. Ingestion status exposes reserved/source-ready/queued timestamps and provider stages. Server performance spans distinguish source verification from queueing. Legacy review emits a correlated review timestamp. Combine ID-correlated client and server records for real benchmarks; account for device clock skew rather than subtracting unrelated clocks.

## Verification

- `node --import tsx scripts/invoice-ingestion-tests.ts`: isolated PGlite executes migration SQL; checks identity replay, ownership rejection, ordered immutable manifest, pending-source mirror gate, source survival after OCR failure, stored result and service-only RPC. Injected upload IO checks early identity, one transfer across lost ACK, retained originals and no duplicate completed work. Posting-route wiring checks are source assertions, **not** a full financial API integration test.
- `node --import tsx scripts/purchase-invoice-upload-tests.ts`: retained pages, retry order, bounded concurrency and completed-run recovery.
- `node --import tsx scripts/invoice-dispatch-tests.ts`: bounded invoice dispatch, lease/tenant guards, terminal-state protection and readonly polling.
- `scripts/invoice-ingestion-ui.cjs`: installed Chrome, mobile 390×844 and desktop 1280×900, all API writes mocked. Retained upload retry → finalize → reading → automatic item-photo prompt → review. No browser errors or separate start/extract request. Screenshots are local `/private/tmp/ingestion-reading-mobile.png` and `/private/tmp/ingestion-review-desktop.png`.
- TypeScript and production build passed (build reports existing lint warnings). Production OCR latency, live storage events, actual browser shutdown recovery against a deployed supervised worker, and full manual/Saved Draft financial end-to-end regression still require an approved staging environment. No claim that these were remotely verified.

## Important files

Migration 050; `lib/server/invoice-ingestion.ts`; `lib/server/invoice-source-guard.ts`; reserve/ingestion routes; `lib/threadflo/purchase-invoice-upload.ts`; `lib/vision/ingestion-client.ts`; both InvoicePurchase and PurchaseEntry; retained draft/outbox types; legacy vision storage/job/status adapters; financial posting guards; `scripts/garment-worker.ts`; ingestion regression tests.

## Remaining opportunities

Progressive page-by-page OCR is future work. Ordered descriptors/assets and independent state machines provide the foundation, but this implementation intentionally publishes no partial invoice. Recovery scans currently inspect pending reservations every 30 seconds; a trusted storage-finalized event could eliminate this fallback delay. Benchmark real devices and a staging provider before claiming a latency reduction or altering image quality/verification safety.

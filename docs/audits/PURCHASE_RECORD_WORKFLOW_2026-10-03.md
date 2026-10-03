# Purchase record workflow — implementation and validation

Branch: `codex/purchase-record-workflow`, based on `b453ec8`.
No push, deployment, remote migration, or production data write performed.

## Implemented

- Purchase home now shows source thumbnails/document placeholders, supplier, invoice number, date, count, available total, and separate transaction/OCR state. Local and server representations merge by draft identity, not invoice number. Draft/received/posted filters have distinct loading/error/empty states.
- Invoice tab shows the retained source, PDF page controls, zoom, display rotation and download. Draft actions separate replacing a source from requesting another extraction. A replacement extraction requires explicit acceptance before replacing current values; prior values/source references are retained.
- Purchase items reuse product photos, show compact analysis status, and allow removal from this draft independently of Item Master. Removing a line keeps the source total so discrepancies remain visible. Analysis is not a posting prerequisite.
- Linked Item Master entries open the shared passport directly instead of a legacy intermediate detail. Suggested status uses current scoped proposals, not rejected/superseded observations. Queue status reports worker absence.
- Audited draft discard retains evidence and product data. Database guards reject stale saves, receipts, asset/profile attachment and invoice-job publication after discard. Removed-line tombstones reject reintroduction; private line jobs lose their worker claim. Shared product jobs are not cancelled.
- Product catalogue lifecycle checks distinguish unused discard, historical archive and blocked active stock/allocations/jobs. Records/photos are retained; archived products are excluded from the modified catalogue/matching paths. New stock restores catalogue visibility; archived products cannot receive a new purchase line without catalogue review.

## Confirmed causes

The purchase landing page read local draft links without a joined server worklist or useful identity. Linked Item Master products still used an intermediate legacy detail. Restoring an extracted draft could leave the initial camera flow open. Discard lacked an audited lifecycle fence. Counting raw observations could label rejected or old proposals as useful output. These active paths were changed; no conclusion is made about the screenshot customer's private records.

## Additive migrations (not applied remotely)

1. `042_purchase_draft_discard.sql`: private discard/removed-line records, source/job/write guards and discard RPC.
2. `043_product_catalog_lifecycle.sql`: private catalogue audit, eligibility/archive RPC, stock visibility and archived purchase guard.

Apply only after separate approval and full-schema non-production validation. Catalogue checks use short table locks to serialize eligibility with stock/job writes; contention under production load has not been measured.

## Validation performed

- TypeScript passed; production build passed (existing lint warnings, no build errors). Targeted lint passed with two image-element warnings.
- Voucher GST calculations, operational security, inventory integrity, in-memory accounting, Capture v2/schema/migration tests passed.
- New isolated PGlite tests passed: discard replay, late save/receipt/asset/profile/invoice-job rejection, removed-line rejection, older purchase effects, unauthorized role/business rejection, unused/history/stock/job/customer-allocation eligibility, archived purchase rejection and returned-stock visibility.
- Two independent local PostgreSQL connections proved a racing save waits for discard and is then rejected. This used a newly created minimal fixture database, not an existing customer database or the full deployed schema.
- Browser checks passed at 390×844, 320×844 and desktop width 1440. Eight UI states, local/server deduplication, PDF rendering, confirmation copy and line removal were exercised. Purchase and lifecycle API responses were mocked; the local passport was read-only. Browser automation used Playwright because the frontend browser plugin was unavailable.
- Connected Sales integration was not run: its script requires a specifically provisioned isolated Sales database. No fallback to the configured remote database was attempted.

## Fresh model execution — partial, not complete

The real `fixtures/visual-decomposition/kurta_front.png` was submitted as a fresh run, not reused cache, to the independent local worker. Run `ffbc109e-5d45-45d9-934f-c062f51e371d` finished `needs_review`, one attempt, 187502 ms. SAM and DINO ran on MPS; semantic processing timed out after 180 seconds (`model_timeout`, Qwen2VL unavailable). Intermediate regions were retained, but no fresh semantic proposals were produced. This does **not** prove successful end-to-end semantic suggestions in the purchase UI. Independent hosted inference remains unverified; the available runtime is the developer Mac. No new model/provider was installed.

## Remaining acceptance gaps

- Full-schema migration and hosted worker/end-to-end validation require an approved environment. Do not deploy on the strength of mocked browser checks.
- Screenshot document is a generated PDF test fixture, not a fresh OCR acceptance invoice. The existing local passport fixture has synthetic catalogue/review values that do not describe the kurta photograph. These screenshots prove layout/navigation only, not extraction or garment accuracy. Replace with a consistent authorized fixture for final visual acceptance.
- Standalone legacy Item Master rows without a canonical product ID still use their existing editor; the server-checked removal action is implemented for canonical products only.
- The destructive confirmations have keyboard handling, but mobile virtual-keyboard and screen-reader acceptance remains unverified. Multi-page source controls need browser acceptance with a real multi-page fixture.
- Catalogue history detection covers current operational tables; broader legacy dependencies and full-schema concurrency need further validation before enabling removal in production.

## Browser evidence (local session files)

Reference: `/Users/maadhavangupta/Downloads/Threadflo Purchase Workflow UI Wireframe.png`.

1. [Purchase home](/private/tmp/purchase-wireframe-1.png)
2. [Invoice preview](/private/tmp/purchase-wireframe-2.png)
3. [Items](/private/tmp/purchase-wireframe-3.png)
4. [Shared product view — synthetic existing fixture](/private/tmp/purchase-wireframe-4.png)
5. [Invoice actions](/private/tmp/purchase-wireframe-5.png)
6. [Draft confirmation](/private/tmp/purchase-wireframe-6.png)
7. [Line confirmation](/private/tmp/purchase-wireframe-7.png)
8. [Catalogue confirmation — mocked eligibility](/private/tmp/purchase-wireframe-8.png)

Screenshots precede the final confirmation-button specificity and keyboard refinements. They are not production screenshots.

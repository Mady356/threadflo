# First-open performance and invoice review

## October 4 performance implementation

- Purchase home uses 25-record SQL summary pages instead of the full operational snapshot and hundreds of full invoice documents. Local drafts remain visible; posted/deleted local IDs are reconciled independently of pagination.
- **Apply migration 049 before deploying the new Purchase home.** Its RPC is service-role-only and the API rechecks branch access. Missing migration produces an explicit error without erasing device drafts. No remote migrations were applied during development.
- **Migration 048** returns actual committed stock rows in Production's idempotent response. New responses patch the client immediately; old responses retain the safe detail-refresh fallback.
- Intelligence GET requests reuse entity/grant reads only within that request, with bounded concurrent thread checks. Later requests and mutations reauthorize independently.
- Catalogue cards render in batches of 40. Stock, image and version lookups use indexes tied to immutable arrays. Initial store mappings run once per mount. Voucher item capture is lazy-loaded.
- Private thumbnails resize to 480 pixels when no derivative exists. Authorization precedes every browser revalidation. Originals are unchanged. UI fonts use full-character-set WOFF2; PDF generation retains TTF files.
- Share preparation no longer waits 600 ms and reuses public font bytes. Sparse photos are keyed to invoice lines. Locally retained originals can be shared before cloud upload finishes.
- OCR prepares two pages concurrently while preserving order and validation.

Validation: production build, TypeScript checks, latency and Intelligence regression suites, isolated PGlite migration tests, and mocked mobile browser tests for 25+5 purchase pagination and Share & Post during a stalled upload. This does not establish hosted latency or production query plans.

Remaining architecture: legacy operational screens still use the broad snapshot and legacy mutations await its refresh. Removing these waits requires targeted canonical responses and stale-state safeguards per operation. Catalogue rendering is bounded, but catalogue data/profile search still loads the client dataset; it is not yet server-paginated search.

## Local first-open delay

The workspace was running `next dev` on port 3002. Development compiles a route on its first visit; later visits reuse that compiled route. Prefetching cannot eliminate the development compiler's first-use cost.

Use the new production preview for everyday use and realistic timing:

```sh
npm run preview -- --port 3003
```

Open http://localhost:3003 after the initial build completes. This builds into `.next-preview`, keeping development output separate. The build runs once at startup rather than when each form first opens. Re-run after code changes. Production mode requires configured authentication; it intentionally does not accept the development-only login cookie. Existing servers are not stopped or reconfigured by this command.

Main navigation and form links now request full route prefetching in production. In development, the primary screens and transaction forms compile sequentially in the background after login and after the first screen becomes idle, so later clicks do not pay the compiler cost. A route-loading boundary gives immediate feedback during remaining network waits. The auth listener skips only a duplicate initial-session event for the session just loaded, avoiding a second `/api/auth/me` lookup while still handling account changes and sign-out.

## Invoice extraction

The provider already requested more than supplier and date. The review now preserves and shows:

- Supplier name, GSTIN, phone, address and state.
- Invoice number/date, due date, currency and payment terms.
- Every item's description, supplier code, HSN, quantity, unit, rate, discount, GST/CGST/SGST/IGST, tax amount, total and source page.
- Document subtotal, discount, tax, rounding, total and quality warnings.

Original extracted values stay separate from edited voucher values. Missing values display “Not read”. Item edit buttons open the existing editor; confirmed records hide those actions. Entering through OCR automatically leaves the source-selection screen. Supplier creation retains the extracted phone/address. Observed CGST/SGST/IGST rates and fixed item discounts are mapped into the editable item's GST and discount percentages.

The provider response uses shorter keys for repeated line-item fields and expands them back into the unchanged invoice contract before use. Strict validation and all item fields remain. High image detail and the output capacity are retained to avoid trading away small text or truncating long invoices. Successful OCR caches are versioned for the updated review payload.

For an OpenAI project and model that support Fast mode, set `OPENAI_OCR_SERVICE_TIER=fast` in the server environment. The request remains on the normal tier when this variable is absent. Fast mode is opt-in because it carries a per-token premium; verify the response tier and cost in the provider dashboard before enabling it broadly.

OpenAI's latency guidance recommends reducing generated structured-output syntax: https://developers.openai.com/api/docs/guides/latency-optimization . This change reduces serialization overhead; it does not establish a measured live inference speedup or improved accuracy. Production requests still depend on image quality, invoice length, provider latency and authentication/network time. A smaller output-token ceiling would risk incomplete invoices and is not used as a speed shortcut.

Validation uses a synthetic invoice fixture and mocked provider responses. No customer invoice or paid provider request was submitted. Real-document accuracy and cold hosted-service latency remain to be measured.

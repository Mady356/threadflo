# Retail verification evidence

Candidate branch: `codex/retail-purchase-sales`, based on main `35d2db4`. Remote main was fetched again during final review and remained at that baseline. All new transactions are fictional, isolated fixtures. The original dirty checkout was preserved.

## Automated checks

| Check | Evidence | What this proves / does not prove |
| --- | --- | --- |
| `npm run test:retail` | PASS | Actual migration functions in PGlite: optional photo/colour receiving, 11 distinct immutable pieces, replenish reuse, explicit ambiguous/stale design handling, actual short/held quantities with unchanged payable, replay and legacy-lot compatibility; exact Sales allocation and colour commit; filtering 150 held rows before the piece-picker page limit; held return identity; permission/correction/verification/consent guards; new physical piece through the existing Production effect and SQL move. |
| `npm run test:retail:concurrency` with explicit empty loopback database | PASS, PostgreSQL 17 | Simultaneous receipt retries create one purchase; one winner for a competing exact barcode; concurrent replay creates one sale operation; competing visit revisions produce a conflict; customer switching cannot reuse the previous visit; privileged reads/functions are denied to authenticated role. Uses a task-created database, never production. |
| `npm run test:retail:browser` | PASS | Actual Next application routes for Sales, Purchase and Item Master with isolated API fixtures: inventory-first, exact piece/colour, reload recovery, camera-editor name preservation, optional/off-by-default consent, unavailable provider state, staff lookup distinction, guest attachment and customer switching, lost confirmation response, recorded purchase, original label-job reuse, explicit barcode correction. These mocks are UI contracts, not proof of live database/provider integration. |
| `SMART_CAPTURE_TEST_URL=http://localhost:3113 node scripts/smart-capture-browser-tests.cjs` with the installed local Chromium cache | PASS | Reused camera permission fallback, decode failure, retake, retained-original retry/hashes, detail separation, offline recovery, stream cleanup, real new Purchase component and line recovery. New retail capture requires explicit review before retention. Fake media tracks/files exist only in the test. Physical cameras are not certified here. |
| Connected Sales service suite | PASS on isolated PostgreSQL | Counter sale, wholesale/deposit/payment, manual alteration and historical linked Production collection, original-value held refund, exchange/credit cases, concurrent last-piece sale, partial handover, competing return, tenant/location revocation and payload-bound replay. |
| Catalogue service suite | PASS on isolated PostgreSQL | Bounded paging, current-store availability, price/GST parity with confirmation, filters/scans and business/role isolation. |
| Existing Production service suite | PASS on isolated PostgreSQL | Transformation/receipt/valuation, held acceptance, rework, mixed units, reservations, partial receipts, concurrency, replay, payments and revoked/cross-tenant access. |
| Existing purchase-colour and valuation suites | PASS | Older colour/label identities and repeat receipts remain supported; valuation finalization does not create stock again. |
| Calculation, purchase source/draft/journey/return and photo suites | PASS | Existing arithmetic, recovery and source contracts; capture/photo sequence, original-file recovery, optional-photo experience and progress rules. |
| `npm run test:bridge` | PASS | 62/62 core Bridge tests plus migration, bootstrap, identity and shop-import SQL/orchestration checks. No real printer or Tally voucher was dispatched. |
| TypeScript and production build | PASS | Full type checking and optimized Next build. Existing image/hook and Supabase Edge-runtime warnings remain. |
| Lint | Changed-file check passes; repository-wide lint has baseline errors | Two existing errors in unchanged `design_handoff_purchase_invoice/support.js`: deprecated `ReactDOM.render` and assignment to `module`. They were not hidden or fixed as unrelated redesign work. |

The PostgreSQL fixture bootstrap uses the actual relevant predecessor functions/migrations with isolated platform/table scaffolding. It does not reproduce hosted Supabase authentication, Storage/RLS infrastructure or every deployment setting; approved staging acceptance remains necessary.

## Visual review and fidelity ledger

Supplied reference PNGs were inspected directly, including P09/P11, S01/S14, M01 and S21. Actual application screenshots were inspected with `view_image`, not judged only from DOM or test output. The connected Browser plugin was unavailable; regular Playwright with local Chromium was used. The design package's existing accepted frames supplied the concept; no alternate visual system or generated assets were introduced.

Artifacts are outside Git at `/private/tmp/threadflo-retail-qa/`:

- `sales-inventory-390.png`, `sales-piece-colour-390.png`, `sales-cart-390.png`, `sales-payment-390.png`, `customer-provider-unavailable.png`.
- `cart-360x844.png`, `cart-412x844.png`, `cart-1440x1000.png`, `cart-390x490.png`.
- `purchase-home-390.png`, `purchase-review-390.png`, `purchase-short-390.png`, `purchase-recorded-390.png`, `purchase-labels-390.png`, recorded 360/412/1440 variants.
- `item-master-390.png`, `item-piece-correction-390.png`, plus machine-readable browser result files.

| Comparison | Final result / correction |
| --- | --- |
| Semantic palette | Exact supplied token file is checked into the scoped retail implementation. Browser asserts primary action background `rgb(139,158,196)` and dark text `rgb(26,26,46)`. Removed inherited bright-blue Sales button override. |
| Fonts and hierarchy | Reuses authorised local fonts, Tiro headings and Inter controls, tabular Indian currency. The existing mobile shell remains; no review studio, desktop POS columns or new font distribution. |
| Phone catalogue | S01's inventory-first composition, 16px gutters, two product columns, optional customer row, search/scan, filter, hearts and bottom Cart dock retained. Data/images are fictional fixtures, not copies of prototype records. |
| Cart and payment | S14/S17 use the existing durable visit. The same cart survives sheets/reload. Payment scrolls separately from a visible confirmation dock; 390×490 keyboard-height and phone/desktop widths fit. Existing financial consequences remain explicit. |
| Purchase review / recorded | P09/P11 remain one compact record with supplier, invoice lines, amounts and Share/Print labels. No new success screen or Item Master redirect. Duplicate Recorded/supplier header copy removed; contextual accounting/payment/assistant actions remain in Invoice actions. |
| Item Master | M01 keeps existing product/gallery/attributes/tabs. Full-width hero and horizontal thumbnails corrected after screenshot review; colour names/plus use the shared bordered controls. No quantity/pending card on Overview; custody and explicit corrections remain under Stock. |
| Navigation and focus | Five tabs retained, More highlighted on canonical product pages, scoped focus token and reduced motion. Browser checks page overflow at 360/390/412 and desktop. Existing sheet focus/escape behaviour is reused; camera return preserves typed colour and cart context. |
| Recovery copy | Queued/submitted output is distinguished from physical completion. Provider-unavailable, unsynced, revision and uncertain-output states are truthful; no fake percentage, OTP or success timer. |

## Copy differences from the reference

- Fictional supplier/customer/product names, quantities and prices vary by test; none is an application seed added by this change.
- `Goods physically received` and conditional `Short or held delivery` implement the required physical/accounting distinction. They are not another receiving wizard or colour-count task.
- An accounting-pending receipt says `Received · accounting review needed`; it is not labelled Posted.
- Customer verification says it is unavailable without configuration. The prototype's example codes are absent. Authorised staff lookup is labelled separately.
- Existing catalogue-edit permissions are respected. A Sales-only operator can select choices but needs a catalogue editor for a new one; the UI does not imply extra privileges.
- Necessary payment, permission, print-output and recovery consequences remain visible. General marketing/provider payment success and physical output are never inferred.

## Not live-validated

Remote migrations 076–078, real customer OTP delivery, hosted multi-device sessions/Storage, physical mobile cameras/OCR, real printer output/scannability, and the redesigned path on Azure/Tally were not exercised. No live records were created or resent. See [RELEASE.md](RELEASE.md) for the environment-specific acceptance and rollback procedure.

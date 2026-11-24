# Actual Auth/JWT Sales acceptance — 23 November 2026

**PASS on the task-owned local Supabase stack.** This independently exercises real Supabase Auth password sessions/JWTs, PostgREST-backed Next routes and browser SSR cookies. It is separate from native development-actor tests and does not establish hosted staging/production acceptance, real camera hardware or real-garment accuracy.

Exact tested commit after blind-review provider isolation: `f74ca518e211cda7eda11daf746c22b4e43afd01`. Runner SHA-256: `92978ce3ea550e50f34bee6b4c500f45bb55f4ba786634e35902570cf700ac28`. Final run `34a3c16e` began `2026-11-24T07:38:52.837Z` and completed `2026-11-24T07:39:21.617Z`. [Full evidence](evidence/authenticated-sales-acceptance.json) and [stdout log](evidence/authenticated-sales-acceptance.log) retain the result and synthetic operation identities. The acceptance runner was unchanged; this rerun verifies the ordinary Sales journey after the provider guard excluded blind-review and auth routes. No Sales permission guard was changed. The earlier passing `58fe93b` run is preserved byte-for-byte as [before-isolation JSON](evidence/authenticated-sales-before-blind-isolation.json) and [log](evidence/authenticated-sales-before-blind-isolation.log).

```bash
CHROMIUM_PATH='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' \
node --env-file=.env.auth-acceptance.local scripts/sales-authenticated-acceptance.cjs
```

Environment: actual Supabase `http://127.0.0.1:55561`, PostgreSQL17 `127.0.0.1:55562/postgres`, Next `http://localhost:3209`, Chrome through the existing Playwright dependency, mobile390×844 and desktop1280×900. Browser plugin was unavailable. The ignored env selected both server `SATVASEEKR_OPERATIONAL_BACKEND=supabase` and client `NEXT_PUBLIC_OPERATIONAL_BACKEND=supabase`; the runner refuses missing public backend or development actor-adapter settings. Credentials/passwords/JWTs were not printed or committed.

The script provisioned two fresh fictional businesses and nine real Auth users with authoritative profiles. Groups were demo-marked to prevent external ERP processing; Auth/JWT and stock commands remained real. All reads/writes used this task-owned local stack, never hosted production/staging or merchant rows. It did not reset the stack, apply migrations, start a server or remove other fixtures. Scoped checks permit independent Vision fixtures without treating their authorized activity as a Sales mutation.

## Flow and permission results

The flow under test was actual browser login → real workspace bootstrap → Sales order fulfilment → unique barcode beyond the first200 ready pieces → correct second order line → stale reserve refusal → refreshed reserve → partial delivery → real catalogue/tax checkout → UPI invoice → committed-response loss → original-result recovery → exact original-operation replay.

| Check | Result | Evidence |
|---|---|---|
| Real Auth provisioning, password sign-in/getUser, authoritative profiles | PASS | Nine distinct real identities; Sales JWT saved order; initial bounded page excluded the chosen one of205 physical pieces |
| Role/business/branch authorization | PASS | Owner/admin/manager/Sales/Sales without item-master permission lookup200; Purchase/Inventory/explicitly denied manager/cross-business owner403; signed-out401. The denied roles' reservation POSTs were also refused |
| Scoped read-only lookup and exact line selection | PASS | Wrong first-line colour returned not_eligible; correct second-line barcode returned exact piece; unknown and foreign branch/business barcodes returned not_found; no cost_price; scoped stock/reservation/audit row hashes unchanged |
| Actual browser login and workspace | PASS | Real /login form; source=supabase and expected Sales actor; SSR auth-token cookies; no development cookie/storage; actual /api/auth/me and /api/workspace/bootstrap |
| Stale reserve | PASS | Intervening synthetic pieceRevision update caused409 exact-piece refusal, with every checked scoped public-table hash unchanged by the rejected command |
| Reserve and checkout | PASS | Exactly the chosen stock/second line held; real catalogue and reviewed tax path; UPI1050; no mocked bootstrap/Auth/catalogue/reserve/invoice endpoints |
| Committed response loss and recovery | PASS | Forwarded the original cookie-authenticated confirm unchanged; required real HTTP200, then aborted only its response. Database already confirmed before Check saved result recovered the original invoice |
| Idempotency and quantity | PASS | Original-operation replay returned the same sale; one invoice, one UPI receipt, one confirm event, one correct-line allocation and one stock deduction; correct line had1 remaining, other line0 invoiced, total2 remaining |
| Rendered diagnostics | PASS | Correct page/title and meaningful content, no framework overlay or page errors; expected stale409, new-draft404 and intentional connection-reset console errors only; six screenshot hashes verified |

The authorization/stale snapshots compare scoped public rows for these two synthetic businesses, branches, products, orders, visits and actors. They are not a global checksum over other teams' active fixtures. The inventory assertions verify exact selected stock and order-line allocation; successful Sales consequences are not asserted to leave Sales/stock/accounting tables unchanged.

The response-loss route interception is a network-failure injection, not a fulfilled/mock response: the real command commits and the actual server response is deliberately withheld. Recovery uses the existing Check saved result UI; replay resubmits the exact original event/payload. No identity, invoice, receipt or deduction is invented by the harness.

## Earlier attempts and correction

All failed attempts are retained rather than reclassified as passing:

| Attempt | Result | Cause and correction |
|---|---|---|
| 1 | FAIL | Test snapshot compared mixed text/UUID scope IDs; fixed scoped comparisons. [JSON](evidence/authenticated-sales-attempt1.json), [log](evidence/authenticated-sales-attempt1.log) |
| 2 | FAIL | PostgreSQL name[] aggregation arrived as a string, so substring matching confused source_order_id with order_id. Changed metadata to text[] and asserted an exact array. [JSON](evidence/authenticated-sales-attempt2.json), [log](evidence/authenticated-sales-attempt2.log) |
| 3 | FAIL | AUTH1–4 passed; Review invoice stayed disabled because setup emitted only the server backend flag. Client mode fell back to the empty browser-local workspace and drafts requested entity=. Root added NEXT_PUBLIC_OPERATIONAL_BACKEND=supabase to the setup/env and restarted the isolated Next server; no application permission was weakened. [JSON](evidence/authenticated-sales-attempt3.json), [log](evidence/authenticated-sales-attempt3.log) |
| 4 | PASS | Fresh run on `58fe93b` after configuration correction, with the real cookie/JWT journey and all original assertions; retained as the before-isolation evidence above |
| 5 | BLOCKED | The first `f74ca51` launch could not reach loopback PostgreSQL because the execution sandbox returned EPERM before fixture creation. [JSON](evidence/authenticated-sales-after-blind-isolation-sandbox-blocked.json), [log](evidence/authenticated-sales-after-blind-isolation-sandbox-blocked.log) |
| 6 | PASS | Approved local rerun on `f74ca51` passed all six groups after the provider boundary change, including real browser login, reserve, invoice, lost committed response, recovery and exact replay |

Syntax check `node --check scripts/sales-authenticated-acceptance.cjs` passed independently. The accepted evidence comes from execution, not syntax/build status. Hosted staging is still inactive; this local result does not close hosted target-migration, production-security deployment, private Storage on the actual hosted project, device-camera, real-saree research or pilot gates.

## Screenshot evidence

Screenshots were generated outside the repository; copies from final run `34a3c16e` below make the synthetic evidence reviewable. Earlier run copies remain at their original repository paths. Original paths and SHA-256 values remain in the JSON. Mobile checkout visibly shows one article,1050 UPI received and zero outstanding; desktop fulfilment shows two remaining pieces across the two lines with only one ready. No login credentials were photographed.

- [Exact barcode on mobile](evidence/authenticated-sales-screenshots/after-blind-isolation/actual-jwt-exact-barcode-390.png)
- [Stale refusal on mobile](evidence/authenticated-sales-screenshots/after-blind-isolation/actual-jwt-stale-reserve-390.png)
- [Reviewed checkout on mobile](evidence/authenticated-sales-screenshots/after-blind-isolation/actual-jwt-reviewed-checkout-390.png)
- [Lost committed response on mobile](evidence/authenticated-sales-screenshots/after-blind-isolation/actual-jwt-lost-committed-response-390.png)
- [Original invoice recovered on mobile](evidence/authenticated-sales-screenshots/after-blind-isolation/actual-jwt-original-invoice-recovered-390.png)
- [Remaining fulfilment on desktop](evidence/authenticated-sales-screenshots/after-blind-isolation/actual-jwt-fulfilment-1280.png)

# Satvaseekr Authenticated Browser Validation

**Date:** 2026-09-23  
**Staging project:** `zfxfdnwidxkwbznmnwoy`  
**App under test:** `next start` on `http://127.0.0.1:3000` with `.env.local.staging`  
**Suite:** `e2e/browser-validation.spec.ts` (Playwright chromium)  
**Result:** **5 / 5 passed** (1.2m)

```text
✓ A) Worker UI lifecycle with independent DB reconciliation
✓ B) Cross-device Worker→Owner sees updates after cache clear + re-query
✓ C) Cache independence — Postgres remains source of truth
✓ D) Authorization — unauth, forged business, cross-tenant
✓ E) Concurrency / failure smoke
```

**Log:** `/tmp/satvaseekr-bv-e2e21.log`

This report is for authenticated **UI** validation with independent Postgres asserts. It is not a substitute for claiming production readiness on Vercel without a separate deploy verify.

---

## How to re-run

```bash
set -a && source .env.local.staging && set +a
export NEXT_TELEMETRY_DISABLED=1
npm run build
npm run start -- -H 127.0.0.1 -p 3000   # keep running

export STAGING_BASE_URL=http://127.0.0.1:3000
export PLAYWRIGHT_BASE_URL=http://127.0.0.1:3000
export PLAYWRIGHT_SKIP_WEBSERVER=1
export PLAYWRIGHT_BROWSERS_PATH=./.playwright-browsers
npx playwright test e2e/browser-validation.spec.ts --project=chromium --reporter=list
```

Fixture tenants are created and deleted per run. Cleanup never wipes unrelated staging merchants.

---

## What each phase proved

| Phase | Proof |
|---|---|
| **A Lifecycle** | Worker UI: purchase → transfer → job issue → partial/final receive → sale → sales return → soft purchase return. After each critical step, service-role DB counts for the fixture product matched (owned qty, location qty, `in_production`). |
| **B Cross-device** | Separate browser contexts: Worker posts transfer; Owner `/owner` after cache clear + hydrate sees the update via query (Postgres SoT). |
| **C Cache** | Local operational cache cleared; Postgres quantities remain source of truth. |
| **D Authz** | Unauth mutate → 401/403. Forged `claimedBusinessId` (business B) → 403. Owner B cannot sell business A product/entity → 403. Cross-query does not leak A products. |
| **E Concurrency** | Oversell rejected; concurrent/idempotent paths smoke without weakening prior assertions. |

---

## Fixes required to go green (this worktree)

| Issue | Fix |
|---|---|
| Job receive posted with empty lines (hydrated slips lack `line_items`) | Synthesize receive lines from slip header qty; refuse empty backend commit |
| Receive destination used seed id `loc-adv-godown` | Resolve location to hydrated UUID in form + `createJobReceiveEntry` |
| Job receive consume used wrong location | Server resolves `in_production` unit location before debit |
| Sale scanned onto seed product row | Sales invoice starts blank; barcode replaces single default row |
| Sales return ignored UI qty (returned full sold qty) | Pass `quantity` from form into `sales_return` payload |
| Purchase return validation expected `purchase_id` | Form sends `purchase_id` + `purchase_entry_id` |
| Cross-tenant sale returned 200 | `assertEntityOwnedByActor` / `assertProductsOwnedByActor` on all operational mutators |
| Fixture cleanup FK failures after leaked cross-sale | Delete sale lines by product + business B sales/movements before products |

---

## Intentionally unchanged

- No production deploy; no production/staging merchant row edits outside fixture tenants.
- Operational backend architecture (`/api/operational/mutate|query`, idempotency, `apply_stock_delta`) preserved.
- Auth/integrations URLs and `SATVASEEKR_*` env names preserved.
- threadflo rebrand remains on independent branch/worktree (`rebrand/threadflo`); merge only after this suite stays green on the verified commit.

---

## Merge / next steps

1. Keep this browser-validated commit as the base for any rebase of `rebrand/threadflo`.
2. After rebrand merge/rebase, **re-run this full suite** (do not weaken assertions).
3. Staging Vercel deploy verify is separate — do not claim site rebrand complete until the deployed UI is checked independently.
4. Optional: harden fixture cleanup further if residual FK warnings appear; they are non-blocking when `safe()` logs and continues.

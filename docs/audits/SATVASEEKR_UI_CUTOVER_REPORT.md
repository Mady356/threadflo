# Satvaseekr Staging UI Cutover Report

**Updated:** 2026-09-23  
**Staging project ref:** `zfxfdnwidxkwbznmnwoy`  
**Production:** Not modified. No live accounting integrations triggered.

## Verdict

| Phase | Status |
|---|---|
| 1 Worker write cutover (await mutate, no dual-write success) | **PASS** (code + HTTP lifecycle) |
| 2 Worker/Owner read hydrate from `/api/operational/query` | **PASS** (expanded query + mount/focus hydrate) |
| 3 Owner workspace from shared hydrated store | **PASS** (same OSStore; analytics unchanged) |
| 4 DB-backed lifecycle + isolation | **PASS** via `npm run test:staging-remote` |
| 4 Browser form UI lifecycle (Playwright authenticated) | **UNVERIFIED** (smoke only; no staged login UI session) |
| 5 typecheck / lint / build / unit / e2e smoke | **PASS** |
| Production-ready declaration | **NO** — apply migration `015` on staging when DB URI available; run authenticated browser cross-device suite |

## What changed

### Worker writes (Phase 1)

When `NEXT_PUBLIC_OPERATIONAL_BACKEND=supabase` and not synthetic demo:

- Purchase Entry, Godown Transfer, Job Issue, Job Receive, Purchase Return, Sale, Sales Return **await** `POST /api/operational/mutate` before reporting success.
- Form drafts remain on thrown failures; durable `idempotency_key` injected in `submitOperationalForm`.
- Fire-and-forget dual-write removed.
- After commit, client **rehydrates** from `/api/operational/query`.

### Read path (Phase 2)

- Query API returns purchases, sales, jobs, slips, receives, returns, parties, locations, accounting, media (mapped to UI shapes).
- Sales returns synthesized from accounting (+ movement fallback).
- Inventory `in_transit` → UI `transferred` where needed.

### Owner (Phase 3)

- Owner Overview / Inventory / Sales / Production consume the same hydrated store.
- Metrics remain `lib/owner/analytics.ts` (no hard-coded demo numbers).

### Server mutation hardening

- Multi-line `purchase_inward` with line items + accounting outbox (non-demo).
- Job issue creates `job_issue_slips` + explicit `in_production` units.
- Godown / job issue use two-step stock moves to avoid `apply_stock_delta` full-unit qty=0 bug.
- Mutate route returns real mutation errors (not masked as “Authentication failed”).
- Migration **`015_fix_stock_delta_move.sql`** prepared for durable RPC fix (apply when `DATABASE_URL` available).

## Genuine DB-backed tests that passed

Against live staging Supabase + local `next start` with `.env.local.staging`:

1. Unauth / forged business mutate+query denied  
2. Authorized godown transfer  
3. Full lifecycle: **Purchase → Transfer → Job Issue → Partial Receive → Final Receive → Sale → Sales Return → Purchase Return**  
4. Idempotent sale replay (`duplicate: true`)  
5. Cross-business isolation (B cannot see A sale)  
6. Same-business query sees lifecycle sale after worker writes  
7. Inventory owned qty non-negative  

Command: `STAGING_BASE_URL=http://127.0.0.1:3000 npm run test:staging-remote`

Also: `npm run test:inventory`, `npm run test:ops-security`, `npm run test:e2e:smoke` (11/11), `tsc --noEmit`, `npm run lint` (0 errors), `npm run build`.

## Still unverified

1. **Authenticated Playwright browser** filling Worker forms end-to-end (UI login + form clicks) with two independent contexts, localStorage cleared, Owner refresh.  
2. Applying **015** on staging DB (RPC durable fix); app workarounds currently in place.  
3. Simultaneous concurrent stock ops stress beyond sequential lifecycle.  
4. Item Master / Product Version parity in SQL (still UI-heavy; products/parties hydrate from Postgres).

## Outstanding problems

1. `apply_stock_delta` still has full-unit move qty=0 behavior until **015** is applied.  
2. Positive `apply_stock_delta` merges only into `in_stock` — job issue uses direct insert for `in_production`.  
3. No dedicated `sales_returns` table — synthesized from accounting/movements.  
4. Locations / company entities are not fully re-bound from query into React state (seeded client entities remain for entity picker).  

## Staging Vercel deployment checklist

1. Create Vercel project **Staging** (separate from Production and Demo).  
2. Env (staging Supabase only):
   - `SATVASEEKR_APP_ENV=staging` / `NEXT_PUBLIC_SATVASEEKR_APP_ENV=staging`
   - `NEXT_PUBLIC_OPERATIONAL_BACKEND=supabase`
   - `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY` / `SUPABASE_SERVICE_ROLE_KEY` for ref `zfxfdnwidxkwbznmnwoy`
   - `SATVASEEKR_EXPECTED_DB_HINT=zfxfdnwidxkwbznmnwoy`
   - **Omit** Zoho / live accounting credentials  
3. Confirm migrations **001–014** applied; apply **015** via SQL Editor or `DATABASE_URL` + `npm run staging:apply-migrations` once script includes 015.  
4. Deploy Preview/Staging; set `STAGING_BASE_URL` to the deployment URL.  
5. Run `npm run test:staging-remote` against that URL.  
6. Manually: Worker login → purchase→…→sale return; Owner refresh in second browser with cleared `satvaseekr_os_local_data_v1`.  
7. Do **not** promote to Production until authenticated browser cross-device suite passes.

## Demo isolation

- Synthetic demo path (`NEXT_PUBLIC_SATVASEEKR_APP_ENV=demo` + snapshot APIs) unchanged.  
- Backend-preferred cutover is skipped when `isSyntheticDemo` is true.

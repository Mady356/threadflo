# Satvaseekr Staging Environment Report

**Updated:** 2026-09-23  
**Staging project ref:** `zfxfdnwidxkwbznmnwoy`  
**Production:** Not connected. No merchant data imported.

## Verdict

| Layer | Status |
|---|---|
| Credential safety (staging-only) | **PASS** |
| Fresh-install migrations 001–014 (local PGlite) | **PASS** |
| Apply migrations to live staging DB | **PASS** (001–014 previously applied) |
| `npm run test:staging-remote` (auth/RLS/stock/HTTP + lifecycle) | **PASS** |
| UI cutover (Worker/Owner → staging backend) | **PASS** code path — see `SATVASEEKR_UI_CUTOVER_REPORT.md` |
| Migration 015 (`apply_stock_delta` move fix) | **PASS** — applied on staging via SQL Editor reconcile script (2026-09-23) |

**UI cutover implemented.** Authenticated Playwright browser suite **PASS** — see `SATVASEEKR_BROWSER_VALIDATION.md`. Do not declare production-ready until a Staging Vercel deploy is independently verified.

## HTTP + lifecycle verification (latest)

Server: `next start` on `http://127.0.0.1:3000` with `.env.local.staging`.

`npm run test:staging-remote` — **all PASS**, including:

| Check | Result |
|---|---|
| Unauth / forged mutate+query | 401 / 403 |
| Authorized transfer | 200 |
| Lifecycle purchase→transfer→issue→partial/final receive→sale→returns | 200 |
| Idempotent sale replay | `duplicate: true` |
| Cross-business isolation | B cannot see A sale |
| Same-business query sees sale | PASS |

## Credential verification

Private config: `.env.local.staging` (gitignored). JWT ref must be `zfxfdnwidxkwbznmnwoy` (20 chars).

## Migration 015 safety + history reconcile

**015 does not destroy records.** It only `CREATE OR REPLACE FUNCTION apply_stock_delta` and re-grants execute to `service_role`. No `DROP TABLE`, `DELETE`, or `TRUNCATE`.

Because 001–014 were applied via SQL Editor, automated apply must **not** re-run them. Use:

1. Paste `scripts/staging/apply-015-with-reconcile.sql` in the **staging** SQL Editor (records 001–014 in `schema_migration_history`, then applies 015), **or**
2. Add staging `DATABASE_URL` (must contain `zfxfdnwidxkwbznmnwoy`) to `.env.local.staging`, then:
   ```bash
   set -a && source .env.local.staging && set +a
   STAGING_MIGRATE_ONLY=015_fix_stock_delta_move.sql npm run staging:apply-migrations
   ```
   The script auto-reconciles 001–014 into `public.schema_migration_history` when post-014 objects already exist.

## Exact next steps (operator)

1. Apply 015 on staging via reconcile SQL or `DATABASE_URL` (above).  
2. Deploy Staging Vercel project (checklist in UI cutover report).  
3. Run authenticated Playwright / manual two-browser Owner refresh test.  
4. Keep Production untouched until those pass.

## Files touched this cutover pass

- `lib/os-store.tsx` — await mutate + rehydrate for seven ops  
- `lib/operational/{commit,hydrate,map-query,backend-client}.ts`  
- `lib/server/operational/mutations.ts` — multi-line purchase, stock move workarounds  
- `app/api/operational/{mutate,query}/route.ts`  
- `scripts/staging-validate-remote.ts` — lifecycle assertions  
- `e2e/operational-lifecycle.spec.ts`  
- `supabase/migrations/015_fix_stock_delta_move.sql`  
- `docs/audits/SATVASEEKR_UI_CUTOVER_REPORT.md`  

# Satvaseekr Backend + Demo Deployment Readiness

**Updated:** 2026-09-22  
**Scope:** Permanent Supabase-backed cutover foundations + isolated demo architecture

## Architecture before → after

| Layer | Before | After |
|---|---|---|
| Operational SoT | `localStorage` (`satvaseekr_os_local_data_v1`) | Postgres via `/api/operational/*` + demo snapshot table; React store is cache |
| Demo | Browser-only synthetic import | Same fixture → versioned `demo_operational_snapshots` + seed installation record |
| Environments | Single ambiguous config | `SATVASEEKR_APP_ENV` = production \| demo \| staging \| development |
| Worker/Owner SoT (staging) | Dual-write / localStorage first | **Cut over:** await `/api/operational/mutate` then hydrate from query (see `SATVASEEKR_UI_CUTOVER_REPORT.md`) |
| Accounting | Client could enqueue | Demo env + `is_demo` businesses blocked **server-side** |
| Analytics | Client calcs over store | Same `lib/owner/analytics.ts` over hydrated store (demo as_of preserved) |

## Database migrations

| Migration | Purpose | Applied to production? |
|---|---|---|
| 012_operational_cutover.sql | Idempotency, RLS, stock RPC | **No** (apply staging/demo first) |
| 013_demo_seed_snapshots.sql | `demo_seed_installations`, `demo_operational_snapshots` | **No** |
| 014_operational_schema_compat.sql | 002/004 conflicts, mutation columns, RLS revoke, view fixes | **No** (required on staging before mutate) |

## Environment configuration

See `docs/deployment/ENVIRONMENTS.md` and `.env.example`.

Critical vars:

- `SATVASEEKR_APP_ENV` / `NEXT_PUBLIC_SATVASEEKR_APP_ENV`
- Separate Supabase URL + keys per environment
- `NEXT_PUBLIC_OPERATIONAL_BACKEND=supabase` for server-backed hydrate
- `NEXT_PUBLIC_DEMO_URL` for “Open Demo” on login (production → demo deployment)

## Demo deployment configuration

1. Create a **separate** Vercel project or env group named Demo.
2. Point it at the **demo** Supabase project only.
3. Set `SATVASEEKR_APP_ENV=demo`, omit Zoho credentials.
4. Apply migrations 001–013 on demo Supabase.
5. Provision an owner user; Settings → Load demo / `npm run seed:demo-db`.

## Demo seeding

- Fixture: `satvaseekr_demo_seed/satvaseekr_synthetic_demo.json`
- Mapper: `lib/demo/map-synthetic-demo.ts` (materialized stock — **no double-count replay**)
- Checksum/version: `lib/demo/seed-meta.ts`
- Server seeder: `lib/server/demo/seed-database.ts`
- API: `POST /api/demo/seed` actions `load|reset|persist|validate`
- CLI: `npm run seed:demo-db` (`--force` to reinstall)

Repeated load with identical checksum is a no-op (`duplicate: true`).

## Demo reset

Requires `confirm=true`. Message explains post-seed transactions are discarded. Only allowed in `demo` / `development` (or staging with `DEMO_SEED_ALLOWED=1`).

## Accounting isolation

`/api/integrations/accounting/enqueue` returns `{ enqueued: false, reason: demo_environment|demo_business }` when:

- `SATVASEEKR_APP_ENV=demo`, or
- `business_groups.is_demo=true`

## Authentication and RLS

- Mutations/queries derive business membership from auth session.
- Client-supplied business IDs are rejected when mismatched.
- Demo snapshot tables: select for members; writes service-role only.

## Local data migration

Unchanged: Settings → Legacy Import (`LocalDataMigrationControls`). Blocks demo → real merchant import.

## Owner analytics verification

- Demo uses `analyticsAsOf` from fixture (`2026-09-22`).
- Calculations remain in `lib/owner/analytics.ts` (not hard-coded UI numbers).
- Oracle: `npm run test:demo-oracle` (local bundle path).

## Cross-device

- Demo: hydrate on mount + window focus from `/api/demo/seed?includePayload=1`; debounced persist after mutations.
- Production cutover: hydrate from `/api/operational/query` when `NEXT_PUBLIC_OPERATIONAL_BACKEND=supabase`.

## Test results (this session)

| Suite | Result |
|---|---|
| `test:inventory` | Pass (prior) |
| `test:demo-oracle` | Pass (prior) |
| `test:demo-seed-meta` | Run below |
| Playwright smoke + demo API safety | Run below |
| Live Vercel demo URL | **Not verified** — no deployment credentials in this session |
| Live demo Supabase seed | **Blocked** without demo project keys |
| `test:staging-local` (PGlite 001–014 + RLS) | **Pass** |
| `test:staging-remote` (live staging) | **Blocked** — no staging Supabase keys |

## Remaining limitations

1. Production relational tables are not yet the default SoT for every form without `NEXT_PUBLIC_OPERATIONAL_BACKEND=supabase`.
2. Demo SoT is a versioned JSON snapshot (same domain objects / analytics) — not every fixture row is also mirrored into typed ERP tables (UUID mapping deferred).
3. Full purchase→sale Playwright against demo DB requires demo Supabase + auth users.
4. Vercel production settings were **not** modified.

## Vercel deployment status

| Item | Status |
|---|---|
| Env docs + `.env.example` | Done |
| Separate demo project | **Operator action required** |
| Verified deployed demo URL | **Not done** |

## Production rollout / rollback

### Rollout
1. Apply 012–013 on staging; verify RLS + mutate/query.
2. Dual-write with `NEXT_PUBLIC_OPERATIONAL_BACKEND=supabase` on staging.
3. Switch hydrate-primary; keep local backup export available.
4. Production maintenance window: migrate, smoke test, enable backend flag.
5. Demo project remains isolated forever.

### Rollback
1. Set `NEXT_PUBLIC_OPERATIONAL_BACKEND=local` (or unset).
2. Leave migrations in place (additive).
3. Restore from pre-cutover DB snapshot if bad writes occurred.
4. Demo reset does not affect production.

## Definition of Done — honest matrix

| Requirement | Status |
|---|---|
| Synthetic demo loadable into isolated Supabase | **Implemented** (API/CLI); needs demo project credentials to run live |
| Populates actual Satvaseekr app | Yes (hydrate into OSStore + same Owner analytics) |
| Two devices see same records | Implemented via snapshot persist + focus hydrate; **needs live verify** |
| Demo transactions update stored data + analytics | Persist path + analyticsAsOf; **needs live verify** |
| Refresh keeps finalized txns | Server snapshot path; local-only mode still uses localStorage |
| Reset restores documented seed | Yes (`force` + checksum) |
| Production isolated | Env guards + separate projects (operator must wire) |
| Demo cannot trigger live accounting | **Server-enforced** |

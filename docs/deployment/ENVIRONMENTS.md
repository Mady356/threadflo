# Satvaseekr environments (Production / Demo / Staging)

One repository. One domain model. Three isolated Supabase projects + Vercel env groups.

## Projects

| Environment | `SATVASEEKR_APP_ENV` | Supabase | Vercel | Accounting |
|---|---|---|---|---|
| Production | `production` | prod project | Production | Live Zoho allowed |
| Demo | `demo` | demo project | Preview/custom `demo.*` | **Blocked server-side** |
| Staging | `staging` | staging project | Preview | Sandbox only |

Also set `NEXT_PUBLIC_SATVASEEKR_APP_ENV` to the same value for UI banners.

## Required variables (each environment)

```
SATVASEEKR_APP_ENV=
NEXT_PUBLIC_SATVASEEKR_APP_ENV=
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=
NEXT_PUBLIC_OPERATIONAL_BACKEND=supabase   # demo + prod cutover
SATVASEEKR_EXPECTED_DB_HINT=               # e.g. "demo" / "staging" / unique project ref
SATVASEEKR_STRICT_ENV=0                    # set 1 after wiring is verified
```

## Demo project extras

```
NEXT_PUBLIC_OWNER_OPEN=1                   # optional for internal demos
# Do NOT set ZOHO_CLIENT_ID / ZOHO_CLIENT_SECRET on demo
```

## Vercel setup (manual — do not auto-change production)

1. Create three Vercel environments (or separate projects): Production, Staging, Demo.
2. Bind each to a different Supabase URL/anon/service role.
3. Deploy demo from the same git branch with Demo env vars only.
4. Optional marketing link: “Open Demo” → `https://demo.<domain>`.

## Database migrations

Apply through `014_operational_schema_compat.sql` on **demo and staging** first.

Validate staging schema/RLS locally with `npm run test:staging-local`.  
After wiring staging project keys: `npm run test:staging-remote` (see `docs/audits/SATVASEEKR_STAGING_REPORT.md`).

Never apply destructive migrations to production without backup + rollback plan.

## Demo seed

```
# After migrations + auth owner provisioned against demo Supabase:
# Settings → Phase / Demo → Load synthetic demo data
# or POST /api/demo/seed { "action": "load" } as owner/admin
```

Seed is idempotent by manifest checksum. Reset requires `confirm=true` and explains that post-seed transactions are discarded.

## Isolation guarantees

- Server derives business id from auth session — client `businessId` is ignored for authorization.
- Demo env never enqueues Zoho (`/api/integrations/accounting/enqueue`).
- Demo businesses flagged `business_groups.is_demo=true` are blocked even if mis-pointed.
- Local→Supabase import refuses synthetic demo into a non-demo business.

## Local development

`SATVASEEKR_APP_ENV=development` keeps the existing localStorage synthetic demo path.
Set `demo` + Supabase credentials to exercise the Postgres snapshot path locally.

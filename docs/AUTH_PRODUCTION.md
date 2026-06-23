# Production authentication setup

Satvaseekr uses Supabase Auth with server-verified sessions for production staff access.

## Required environment variables

```bash
NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-anon-key
SUPABASE_SERVICE_ROLE_KEY=your-service-role-key   # server-only, never expose client-side
```

## Apply database migration

Run migration `007_auth_business_profiles.sql` in Supabase SQL editor or via CLI:

- `businesses` — tenant record (`id`, `name`, `created_at`)
- `user_profiles` — links `auth.users` to a business with role

Signup provisioning (`POST /api/auth/provision`) uses the service role to create the first business and owner profile.

## Session verification

- Middleware uses `@supabase/ssr` and `supabase.auth.getUser()` on every protected request.
- Supabase auth cookies are refreshed in middleware.
- Development fallback auth is available only when `NODE_ENV !== "production"` and Supabase env vars are missing.

## Signup flow

1. Client creates Supabase auth user.
2. If email confirmation is disabled and a session is returned, client calls `/api/auth/provision`.
3. Server creates `businesses` row and `user_profiles` row with role `owner`.

If email confirmation is enabled, the user must confirm email, log in, then provisioning can run on first authenticated session (future enhancement: auto-provision on login when metadata exists).

## RLS status

Migration `007` enables RLS on `businesses` and `user_profiles` for tenant-scoped reads.

**Production blocker:** Legacy operational tables (`products`, `customers`, purchase/production/inventory/sales records) still need business-scoped RLS policies tied to `user_profiles.business_id`. Until those policies exist, do not store real business data in Supabase.

### Required follow-up RLS (not yet applied)

```sql
-- Example pattern for each business table:
alter table products enable row level security;

create policy products_select_business on products
  for select to authenticated
  using (
    business_group_id in (
      select business_id from user_profiles where user_id = auth.uid()
    )
  );
```

Repeat for: customers, purchase records, production jobs, inventory movements, sales records, and product passport tables.

Map existing `business_group_id` columns to `businesses.id` during data migration.

## Role helpers

Server:
- `getCurrentUser()`
- `getCurrentBusiness()`
- `getCurrentUserRole()`
- `requireAuth()`
- `requireRole(allowedRoles)`

Client/shared:
- `canAccessModule(role, module)` in `lib/auth-access.ts`

## PWA cache security

`public/sw.js` uses network-first navigation and does not cache:
- `/api/*`
- `/uploads/*`
- auth routes
- internal app routes (`/purchase`, `/products`, `/customers`, `/scan`, etc.)

Logout posts `CLEAR_PRIVATE_CACHE` to the service worker and clears browser caches.

## Local development without Supabase

Leave Supabase env vars blank and run `npm run dev`. A development-only session is available with no password storage. This path is disabled in production builds.

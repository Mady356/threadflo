# Production authentication setup

Threadflo uses Supabase Auth with server-verified sessions. Supabase Auth sends verification and password-reset email through Custom SMTP. The app does not call the Resend API.

## Supabase Auth email (production)

Configure this in the Supabase dashboard for project `hedaspnaeqwekzdeuukd`. Do not put the Resend SMTP password or API key in GitHub, source, `NEXT_PUBLIC_*` variables, Vercel, or this document. No Resend secret is required in Vercel when Supabase sends the Auth email.

- Custom SMTP: enabled, provider Resend
- Confirm email: enabled
- Site URL: `https://app.threadflo.in`
- Redirect URLs:
  - `https://app.threadflo.in/auth/callback`
  - `http://localhost:3000/auth/callback` (local development against a non-production project only)
  - `https://threadflo-staging.vercel.app/auth/callback` (staging project only)

The app sends Supabase `emailRedirectTo` / `redirectTo` of `{origin}/auth/callback`. Password reset uses `{origin}/auth/callback?next=/auth/reset-password`.

For links opened on a different device than the signup, set the Confirm signup template to:

```html
<a href="{{ .SiteURL }}/auth/callback?token_hash={{ .TokenHash }}&type=signup">Verify your email</a>
```

And the Reset password template to:

```html
<a href="{{ .SiteURL }}/auth/callback?token_hash={{ .TokenHash }}&type=recovery&next=/auth/reset-password">Reset your password</a>
```

The callback also accepts Supabase's default `code` redirect when the link is opened in the same browser.

## Signup flow

1. The browser calls `supabase.auth.signUp` with `full_name`, `business_name`, and `role=owner`. The auth user is not confirmed by the app.
2. No business, business group, profile, branch, or location is created yet, and no application session is kept.
3. The owner sees: "Check your email to verify your address and finish creating your organization."
4. `/auth/callback` exchanges the confirmation code or token, checks that the email is verified, then provisions the organization from auth metadata.
5. Provisioning creates one business, one business group with the same id, the owner profile, the first branch, and the Main Store Floor location. Repeating the callback or logging in again returns that same organization.
6. A verified user with no profile and no signup metadata sees `/auth/recovery` and is not attached to another organization.

`POST /api/auth/register` does not create users. `POST /api/auth/activate` does not confirm email.

## Sign in with Google

Off unless `NEXT_PUBLIC_THREADFLO_GOOGLE_SIGN_IN=1` when the app is built. Off, sign-in and sign-up are as described above and Team cannot add people.

Turning it on, in this order:

1. Google Cloud: create an OAuth client of type Web application. Authorised redirect URI: `https://<project-ref>.supabase.co/auth/v1/callback`. Scopes: email and profile only. Publish the consent screen: while it is in testing, only listed test accounts can sign in. Google shows the app name and logo only after it has checked them.
2. Supabase dashboard, Authentication, Providers: enable Google with that client id and secret. The secret is kept there only, never in GitHub, Vercel or this document.
3. Apply `20261226040000_google_staff_invitations.sql`.
4. Supabase dashboard, Authentication, URL Configuration: the redirect URLs must allow the callback with something after it, `https://<app host>/auth/callback**`. Without the `**` a person who opens a joining link lands on the home page instead of their invitation.
5. Set the variable and rebuild. Try it on an Android phone and an iPhone, including a link opened from WhatsApp.

For Google's brand check: home page `https://<app host>/welcome`, privacy policy `https://<app host>/legal/privacy`, terms `https://<app host>/legal/terms`. The privacy policy says what is taken from Google only while the switch is on, so set the variable before asking for the check.

The button is Google's light one: its mark comes unchanged from Google's own download (`signin-assets.zip`, 4x, cut to the mark), with their colours, spacing and words. Do not recolour it or give it threadflo's button style.

How people get in:

- An owner signs in with Google. Google has confirmed the email, so there is no link to wait for. `/auth/recovery` then asks for the business name, their name and a mobile number, creates the business and opens `/more/setup`.
- An owner or someone with full access adds a person in Team. That makes a link that works once, for 7 days. The server keeps only its hash, so a link cannot be shown again: "New link" replaces it.
- The person opens the link, signs in with Google, types their mobile number and asks to join. They have no access yet.
- The owner sees the Google account and the number, and chooses Let in or Not them. Membership, role and first branch access are created together by `decide_staff_request`.

Mobile numbers are kept as typed. Nobody has checked them: never use one to sign someone in, to reset access or to send anything private. They are in `business_memberships.mobile_number` and `business_invitations.requested_phone`, which staff cannot read. Not on `user_profiles`, which every member of a business can read.

Links made with a phone number still need a code sent to that phone.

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

Signup provisioning runs after email verification. `GET /api/auth/me` and `POST /api/auth/provision` use the service role to create the first business and owner profile from the verified user's metadata. They do not accept an organization id from the client.

## Session verification

- Middleware uses `@supabase/ssr` and `supabase.auth.getUser()` on every protected request.
- Supabase auth cookies are refreshed in middleware.
- Development fallback auth is available only when `NODE_ENV !== "production"` and Supabase env vars are missing.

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

## Persistent sessions (multi-day login)

The browser and server use the same SDK cookie defaults: path `/`, SameSite Lax,
400-day Max-Age in the installed SSR SDK, and the optional configured parent
domain. The SDK renews the cookie when it refreshes the session. Cookie retention
does not override server-side session limits. Access tokens remain short-lived; do not
extend a JWT to 30 days. Browser auth and legacy DB helpers share ONE SSR client,
not separate cookie/localStorage sessions on the same broadcast channel.

Auth event callbacks defer verification outside the callback and discard stale
responses. Temporary bootstrap outages retry without clearing credentials.
Explicit logout and revoked sessions still require sign-in. A deployment on the
same hostname/project/cookie domain does not itself invalidate the session.

Hosted configuration must also permit multi-day sessions: inspect Supabase Auth
Sessions for time-box and inactivity limits (unset, or at least 30 days for this
policy), keep JWT expiry at the recommended one hour, and leave single-session
enforcement off if simultaneous phone/desktop sessions are required. No hosted
setting has been changed or verified by this code change. Browser cookie deletion,
private browsing, password/security changes and revocation can end a session sooner.
See https://supabase.com/docs/guides/auth/sessions.

Regression checks (mock Auth transport, no production account or writes):
`node --import tsx scripts/auth-persistence-tests.ts` and
`node --import tsx scripts/auth-session-policy-tests.ts`.

## Local development without Supabase

Leave Supabase env vars blank and run `npm run dev`. A development-only session is available with no password storage. This path is disabled in production builds.

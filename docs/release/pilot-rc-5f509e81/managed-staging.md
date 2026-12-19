# Managed Threadflo staging setup

Use this runbook for candidate `621489132bd0aa7e1841e19a71ccb6779d9ecf2c`. The proposed address is `https://staging.threadflo.in`. It becomes an acceptance URL after the owner authorizes the destination, the project is seeded, and access checks pass.

## Owner decision and monthly cost

| Setup | Incremental base cost |
| --- | --- |
| Separate Supabase Pro organization with one Micro project and an existing approved private Linux app host | **$25/month**. The $10 monthly compute credit covers the one default Micro. An eligible existing Linux host adds $0. |
| Separate Supabase Pro organization with one Micro project and a new private app host | **$49/month**. This adds the published $24/month DigitalOcean Basic Regular 4 GiB, 2 vCPU Droplet for Next.js and private ingress. Taxes and optional backups or usage charges are separate. |
| Separate Supabase Pro organization with existing protected Vercel Preview | **$25/month** for browser acceptance using existing protection. Bridge still needs authorized private ingress at the canonical origin before Web and Bridge pairing acceptance. |

Both active Supabase Free slots are occupied by serving production and the shared integration-test project. The previously dedicated staging project is inactive. Leave the existing organizations, projects, billing, data and migrations as they are. Approve one staging-only Micro and either name an eligible Linux host or explicitly approve the app host cost. Also authorize the staging subdomain and the four test peers. [Supabase billing](https://supabase.com/docs/guides/platform/billing-faq) · [DigitalOcean Droplet pricing](https://www.digitalocean.com/pricing/droplets) · [Vercel Authentication](https://vercel.com/docs/deployment-protection/methods-to-protect-deployments/vercel-authentication)

## Supabase Dashboard actions

1. Open the Supabase Dashboard organization selector and choose **New organization**. Name it **Threadflo Staging**, select **Pro**, confirm the account and invoice details, then create it once spend is approved. Use the new organization for all subsequent actions. [New organization guidance](https://supabase.com/kb/troubleshooting/keeping-free-projects-after-pro-upgrade-Kf9Xm2)
2. Open the new organization's **Billing** and enable or verify **Spend Cap**. Confirm the plan shows **Pro** and one default Micro is covered by the compute credit. The cap applies to specified usage charges. Compute and optional add-ons have separate billing. Do not select add-ons. [Supabase Spend Cap](https://supabase.com/docs/guides/platform/cost-control)
3. Within **Threadflo Staging**, choose **New project**. Set the name **Threadflo Staging**, use **Micro** compute and choose the approved region. US West (Oregon) is the suggested region when available and suitable for the test peers. Generate a new database password and keep it in the approved secret store. Wait for **Active**, then open **Project Settings → General** and record the project ref. In the new organization's Billing/Usage pages, verify the one-project estimate. Send the operator the new ref, region, organization name and host approval. Share credentials separately through the secret store.
4. In the new project, use **Connect** for the project URL and the direct TLS database endpoint. Use **Project Settings → API Keys** for the staging publishable or anon key and the server-only service-role credential. The browser build uses the publishable or anon key. Keep the service-role credential on the app server. Keep the database password and SSL root certificate available to the migration operator only. [Supabase API keys](https://supabase.com/docs/guides/api/api-keys) · [Database connections](https://supabase.com/docs/guides/database/connecting-to-postgres)
5. In **Authentication → URL Configuration**, set **Site URL** to `https://staging.threadflo.in` and add the exact callback `https://staging.threadflo.in/auth/callback` under **Redirect URLs**. Use the final approved origin for both entries. Under **Authentication → Sign In / Providers**, leave public self-registration disabled for the acceptance environment and use owner-created synthetic accounts for both fixture businesses. If an authorized acceptance case needs onboarding, use a test mail channel and record its dedicated configuration. [Redirect URL configuration](https://supabase.com/docs/guides/auth/redirect-urls) · [Auth configuration](https://supabase.com/docs/guides/auth/general-configuration)

## Deployment handoff and secure Bridge access

1. Bind the operator session to the new project ref and verify it differs from both existing projects. For hosted upgrade acceptance, prepare a managed-compatible baseline using the verified synthetic 104-entry predecessor. Transfer only the approved synthetic application schema/data and migration history onto disposable staging, preserving that project's platform-managed Auth and Storage schemas, ownership, credentials and roles. Re-create the fixture Auth users using the Auth APIs and run the staged identity/data mapping for their own businesses. Create the required private Storage buckets and restore fixture bytes via the Storage API. Rehearse the managed-compatible restore and verify baseline permissions before running the [18-file manifest](https://github.com/Mady356/threadflo/blob/621489132bd0aa7e1841e19a71ccb6779d9ecf2c/docs/release/pilot-rc-5f509e81/pending-migrations.json). The target evidence is a synthetic 122-entry ledger, expected private grants, and verified private originals. [Database restore guidance](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore) · [Storage recovery](https://supabase.com/docs/guides/platform/backups)
2. Serve the exact Next.js build on the approved Linux host, bound to `127.0.0.1`. Put a TLS reverse proxy on a dedicated WireGuard address. Open the WireGuard UDP port and restrict management to the approved path. Bind HTTPS and private DNS to WireGuard. Use separate Mac, VM, Android and iPhone peers with individual keys, issue a normal TLS certificate with the owner's DNS-01 authorization, and resolve the staging hostname to the private address. Verify HTTPS denial without a peer. Forward the canonical Host and `X-Forwarded-Proto: https` to Next.js and preserve app upload limits and request streaming. The staging app is behind this WireGuard edge. The managed project API uses its usual HTTPS endpoint with staging Auth, RLS and private Storage. [WireGuard setup](https://www.wireguard.com/quickstart/) · [ACME DNS-01](https://letsencrypt.org/docs/challenge-types/#dns-01-challenge)
3. Build and run the exact candidate with Node.js 22 and locked dependencies. Keep the values below scoped to the staging host. Check which Supabase ref is in the resulting browser build. Confirm both Auth users can sign in and use only their assigned business. Verify anonymous and cross-tenant denial, private invoice upload/retrieval, and the hosted worker timings before asking for device time.

```dotenv
SATVASEEKR_APP_ENV=staging
NEXT_PUBLIC_SATVASEEKR_APP_ENV=staging
NEXT_PUBLIC_OPERATIONAL_BACKEND=supabase
NEXT_PUBLIC_SUPABASE_URL=https://<staging-ref>.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=<staging browser key>
SUPABASE_SERVICE_ROLE_KEY=<staging server-only service-role key>
BRIDGE_TOKEN_SECRET=<separate staging-only secret, at least 32 characters>
NEXT_PUBLIC_THREADFLO_AUTH_COOKIE_DOMAIN=
RESEARCH_LIVE_MODE=disabled
BRIDGE_TALLY_RESEARCH_ENABLED=0
```

Fetch the candidate using the operator's authenticated repository access. Load the protected staging environment for both the build and the managed service.

```bash
git clone --branch codex/threadflo-pilot-rc https://github.com/Mady356/threadflo.git threadflo-staging
cd threadflo-staging
git checkout --detach 621489132bd0aa7e1841e19a71ccb6779d9ecf2c
test "$(git rev-parse HEAD)" = 621489132bd0aa7e1841e19a71ccb6779d9ecf2c
npm ci --no-fund --no-audit
npm run build
npm run start -- --hostname 127.0.0.1 --port 3251
```

4. Connect the disposable Windows profile to its approved WireGuard peer. Close Bridge fully, set the following for that user profile, then start Bridge from the same PowerShell session or sign back into the disposable profile to pick up the persistent user variable. Pair to the same HTTPS origin that the phones and browser use. The pairing code and device credentials come from staging. GitHub authenticates the artifact download separately. Keep any Vercel protection credentials in the hosting layer. Exercise pairing, revocation, origin isolation and re-pairing before using the disposable Tally company.

```powershell
$env:THREADFLO_BRIDGE_SERVER = 'https://staging.threadflo.in'
[Environment]::SetEnvironmentVariable(
    'THREADFLO_BRIDGE_SERVER', $env:THREADFLO_BRIDGE_SERVER, 'User'
)
```

5. Keep live provider schedules, credentials, historical adoption and experimental schemas gated. After staging acceptance, record the exact Git SHA, staging origin, database manifest and sanitized evidence. Use that handoff to schedule the [founder device checklist](../pwa/device-checklist.md).

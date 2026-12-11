# Protected Threadflo staging

Candidate `d265cbbfb3efe9b21b9862539422238dcb1b06d8`. Use synthetic businesses, a separate Auth tenant and private Storage. The Mac-only build at `http://127.0.0.1:3251/login` remains available for automated checks.

## Pick the destination

| Destination | Cost and prerequisite |
| --- | --- |
| Existing isolated Linux machine | $0 incremental if the owner supplies one with spare capacity and a private access route. Use at least 2 cores, 4 GB RAM and 40 GB disk for the Supabase stack. Plan on 4 cores, 8 GB RAM and 80 GB SSD for Supabase and Threadflo together. |
| Oracle Cloud Always Free | $0 published infrastructure cost if the owner's home region has `VM.Standard.A1.Flex` capacity. Select 2 OCPUs, 12 GB RAM, Ubuntu ARM64 and an 80 GB boot volume. Verify every pinned container image supports ARM64. This requires an owner-controlled tenancy and available quota. OCI may reclaim idle free instances. |
| DigitalOcean Basic Regular | $48/month listed for 4 vCPUs, 8 GiB RAM, 160 GiB SSD and 5,000 GiB transfer. Use one x86_64 Ubuntu instance and the private setup below. Taxes, optional backups and out-of-plan usage are separate. |
| Managed Supabase plus Vercel Preview | $25/month base for one default Micro project in a separate Pro organization, before taxes or overages. Existing Standard Vercel Preview Authentication protects browser access with no new protection add-on. The Windows Bridge also needs approved private HTTPS ingress to the same app origin, with machine authentication at the network layer. |
| Reactivate dedicated staging | $0 if an authorized Free slot becomes available. The two connected Free slots currently serve production and the shared integration-test project. An upgrade of the existing organization is about $45/month for three default Micro projects before taxes and overages. If Supabase Studio offers archive download only, preserve the archive and use a separate isolated project. |

No existing isolated Linux machine or unused managed project was verified in the connected accounts. The owner can authorize an existing host, confirm Always Free capacity, or authorize the paid destination. The existing Windows VM is the Bridge test workstation. [Supabase system requirements](https://supabase.com/docs/guides/self-hosting/docker) · [Oracle Always Free limits](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm) · [DigitalOcean pricing](https://www.digitalocean.com/pricing/droplets) · [Supabase billing](https://supabase.com/docs/guides/platform/billing-faq) · [Vercel deployment protection](https://vercel.com/docs/deployment-protection)

## Configure an approved private host

1. Allocate the new Linux machine and an operator SSH key. Send the release operator the host identity and approved peer list privately. Keep the hosting firewall closed to public HTTP, HTTPS, database, Supabase gateway and Studio. Limit SSH to the approved management path. For WireGuard, allow only the nominated UDP port, for example `51820`, at the public interface.
2. Put the host on a dedicated WireGuard subnet, for example `10.71.0.1/24`. Generate separate client keys on Mac, Windows, Android and iPhone and admit each peer by its own `/32`. A client needs only `AllowedIPs = 10.71.0.1/32`, the server's public key and public endpoint, and the private DNS endpoint `10.71.0.1`. Resolve `staging.threadflo.in` and `staging-api.threadflo.in` to the host's WireGuard address in that private resolver. Make the resolver reachable only on WireGuard. Use the owner's DNS authority for ACME DNS-01 certificates for the two hostnames. [WireGuard setup](https://www.wireguard.com/quickstart/) · [ACME DNS-01](https://letsencrypt.org/docs/challenge-types/#dns-01-challenge)
3. Deploy the official Supabase Docker Compose configuration pinned to a reviewed release or Git commit. Use PostgreSQL 17 with the Auth, Storage and PostgREST versions compatible with the synthetic checkpoint. On ARM, verify the app runtime and the output of `docker compose config --images` have ARM64 images before installation. Generate a fresh JWT secret, signing keys, role passwords and service credentials. In Supabase configure `SUPABASE_PUBLIC_URL` and `API_EXTERNAL_URL` to `https://staging-api.threadflo.in`, and set `SITE_URL` to `https://staging.threadflo.in`. Allow only the staging Auth callbacks. Use a local development mail sink or another approved synthetic delivery channel. Bind the gateway on `127.0.0.1:8000` with a Compose port mapping of `127.0.0.1:8000:8000`. Keep PostgreSQL and Studio on the private container network or an operator SSH tunnel. Inspect the final port bindings before peer access is enabled. [Supabase Docker setup](https://supabase.com/docs/guides/self-hosting/docker) · [Postgres 17](https://supabase.com/docs/guides/self-hosting/postgres-upgrade-17)
4. Restore the release owner's verified **synthetic** 121-entry checkpoint from the private handoff. Run the database restore on the new host and transfer fixture Storage bytes to the prepared private buckets through the Storage API. Keep new Auth credentials distinct. Re-create the two fixture businesses and owner/employee roles if the sanitized archive omits Auth users. Verify all 17 SQL digests and ledger entries, scoped runtime and cleanup roles, zero owner/runtime/cleanup memberships, private invoice originals, and operational RPC grants. Verify managed versus self-hosted Auth/Storage schema compatibility on the disposable destination before restoring. [Self-hosted database restore](https://supabase.com/docs/guides/self-hosting/restore-from-platform) · [Storage transfer](https://supabase.com/docs/guides/self-hosting/copy-from-platform-s3)
5. On the app host, check out and build the exact source with Node.js 22 and locked dependencies. Set the values below in a private environment for build and runtime. Use the staging project's browser key and a separate server service key. Store the latter and the new Bridge secret in the host's protected secrets store. Leave the cookie domain empty so Auth cookies bind to the staging hostname. Establish a service account and retain deployment source, process logs and hashes.

```bash
git clone --branch codex/threadflo-pilot-rc https://github.com/Mady356/threadflo.git threadflo
cd threadflo
git checkout --detach d265cbbfb3efe9b21b9862539422238dcb1b06d8
test "$(git rev-parse HEAD)" = d265cbbfb3efe9b21b9862539422238dcb1b06d8
npm ci --no-fund --no-audit
# Load the staging-only operator environment for both of the following commands.
npm run build
npm run start -- --hostname 127.0.0.1 --port 3251
```

```dotenv
SATVASEEKR_APP_ENV=staging
NEXT_PUBLIC_SATVASEEKR_APP_ENV=staging
NEXT_PUBLIC_OPERATIONAL_BACKEND=supabase
NEXT_PUBLIC_SUPABASE_URL=https://staging-api.threadflo.in
NEXT_PUBLIC_SUPABASE_ANON_KEY=<staging browser key>
SUPABASE_SERVICE_ROLE_KEY=<staging server-only service key>
BRIDGE_TOKEN_SECRET=<new staging-only secret of at least 32 characters>
THREADFLO_OPERATOR_USER_IDS=<explicit synthetic operator IDs, or empty>
NEXT_PUBLIC_THREADFLO_AUTH_COOKIE_DOMAIN=
RESEARCH_LIVE_MODE=disabled
BRIDGE_TALLY_RESEARCH_ENABLED=0
```

6. Terminate TLS on the WireGuard address. Route `staging.threadflo.in:443` to `127.0.0.1:3251` and `staging-api.threadflo.in:443` to `127.0.0.1:8000`. Forward the original Host and set `X-Forwarded-Proto: https`. Enable streamed bodies, upload limits compatible with the app's configured file limits, and gateway WebSocket forwarding where needed. Preserve the two origins in callback URLs, Storage signed URLs and Bridge metadata. Test public denial from a device without a WireGuard peer, then trust the issued TLS certificate normally on the four approved platforms.
7. Confirm production and integration refs, credentials, cookies and queues are absent from the staged configuration. Disable provider schedules and withhold provider API credentials and experimental schemas. Run login, account and business switching with synthetic accounts, foreign-branch denial, private upload and original-byte retrieval, PWA install and update, and scoped and global Living Map queries. Record hosted worker-account timings under cold, warm and concurrent load.
8. After the retained installer is verified and a disposable Windows profile is authorized, set `THREADFLO_BRIDGE_SERVER=https://staging.threadflo.in` on the Windows peer. Pair a disposable device and confirm the original profile's origin-specific credentials and queues stay isolated. Bind a disposable TallyPrime company by name and GUID. Test revocation, downtime, wrong company, recovery without duplicates and printing while Tally is closed. Record the app SHA, installer checksum, Windows build, Tally build and synthetic job IDs.

For the managed option, create only the separately authorized staging project, restore the same synthetic checkpoint and apply the same app environment to the protected Vercel **Preview** target at the exact SHA. Verify effective Preview values before building. A Vercel browser login cookie only authenticates the browser. For desktop acceptance, use the private network setup above for the full app, or an approved same-origin machine gateway with the outer Vercel protection credential held server-side. Test browser and desktop against the intended final staging origin. Keep app and print production aliases on the serving deployment. [Vercel Authentication](https://vercel.com/docs/deployment-protection/methods-to-protect-deployments/vercel-authentication)

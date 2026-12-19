# Bridge and PWA release checkpoint

The representative operational rehearsal uses Supabase Postgres image `17.6.1.095`, an isolated synthetic database, and the ordinary `postgres` migration login. The [manifest](pending-migrations.json) gives the exact ordered files and SHA-256 checksums. Use the revision containing this manifest as the integration base for connected acceptance.

Bridge should exercise its synthetic device, queue and cleanup role, expired authorization, selected-label replay, and retry flows against this revision. The release branch owns the Tally transport migration and the final accounting schema repair. Keep Bridge code fixes in the Bridge branch and report any additional schema dependency to the release owner. Do not provision provider credentials or adopt historical data.

The loopback application sign-in is `http://127.0.0.1:3218/login`. It is accessible from the host that runs the preview. Use the isolated Supabase loopback stack, a newly created tenant-scoped fixture identity through the existing real-auth acceptance helper, and reserved `.test` addresses. A separate loopback PWA build should use that same synthetic backend and its own application port. Keep fixture credentials, cookies, and Supabase status files private and out of chat and Git.

On the preview host, the release checkout’s Git-ignored `.threadflo-local/v3-auth/status.json` points at the running synthetic stack. The API and database are on loopback ports 55121 and 55122, respectively. Check both endpoints are loopback before using the private file.

# Isolated local real-provider environment

**Unified candidate status.** The procedure below is the historical proposal from PR #52. This branch exposes `npm run research:local -- build <commit>` and `npm run research:local -- verify <commit> <provider> [shop]`. The environment commands below (`init`, `release`, `session`, `web`, `stop`, `emergency-stop`, `backup`, `status`) run as `npm run research:local-env -- <command>`. That launcher never passes a live mode, authorization reference or provider client secret, and refuses a production identity project. Both collector networks are internal, live mode is disabled, and account-specific trial activation remains on hold.

Configured on this Mac on 29 November 2026. It is entirely separate from the synthetic `research:dev` launcher: it has its own Docker project, database volume, logins, keys and port, it carries no fixture-identity marker, and its web build uses its own dist directory.

| Component | Where | Identity / secrets |
| --- | --- | --- |
| Research DB | Container `threadflo-research-local-db-1` (digest-pinned `postgres:17`), volume `threadflo-research-local_research-db`, `127.0.0.1:56432`. Migrations 001–015 applied. | Owner `research_owner` (admin only). Dedicated logins `ttt_web` (research_app), `ttt_broker` (research_identity_broker), `ttt_retention` (research_retention), one `rw_<commit12>` per release (research_worker). The migration-created `research_web`/`research_collector` logins are disabled. |
| Collector | Container from the verified release image. Network `collector-internal` only (no route off-host). | Release worker login, X25519 private key, refresh HMAC key and one provider's client secret, read from Keychain at session start. |
| Egress proxy | Same image. Networks `collector-internal` and `egress`. | None. Exact hosts on port 443 for one provider. Refuses IP literals, other ports, unlisted names and any DNS answer containing a private or reserved address. Logs host and decision only. |
| Explorer | `next start` (production) from a clean release worktree, behind HTTPS at `https://research.localhost:8443`. | `ttt_web`, public sealing key and public client IDs only. Refuses to start if any worker secret is present. |
| Identity broker | Host process on `127.0.0.1:3293`. | `ttt_broker`. Verifies researcher sign-in against the approved Supabase identity project (owner checklist L2). |
| Secrets | macOS login Keychain, account `threadflo-research-local`. | Never printed or written to files. |

## Commands

```bash
npm run research:local -- init
```

```bash
npm run research:local -- release <reviewed-commit>
```

```bash
npm run research:local -- session zoho.books.in
```

```bash
npm run research:local -- verify <reviewed-commit> zoho.books.in
```

```bash
npm run research:local -- web
```

```bash
npm run research:local -- emergency-stop
```

`init` is idempotent. `session` keeps live access disabled unless `RESEARCH_LIVE_MODE=authorized` and the approved reference are set for an exactly approved trial. `backup` writes a custom-format dump to `.research-local/backups/` on the FileVault-protected disk. Restore by running `pg_restore` into a fresh project with no session running, then reapplying expired-scope withdrawal before use. This round did not rehearse a restore.

## Verified on this Mac

- `init`: DB container started, migrations applied, dedicated logins created, no fixture marker.
- `release ebe5c81a`: build digest `sha256:bd83f904…`, worker login `rw_ebe5c81a7fd5`.
- `session zoho.books.in` (live disabled): the collector started with the release login and reported "live research is not authorized". The proxy allowlist was `accounts.zoho.in`, `www.zohoapis.in`.
- `verify`: zero problems. Verifying the same containers as `meta.ads` failed with two provider mismatches.
- `backup`: 249,662-byte dump. The session was stopped afterwards.
- Port 55432 belongs to another local PostgreSQL (the v3-design-system worktree), so the launcher reads the container's published port from Docker and never assumes one.

# 10 Local setup and testing

Requirements: Node 22, and PostgreSQL 17 binaries on `PATH` (`initdb`, `pg_ctl`; Homebrew `postgresql@17` works). Nothing here contacts Supabase, staging, production or a real provider.

## Acceptance suite (A01–A25, A29, A30)

```bash
npm run test:research
```

The suite starts a throwaway PostgreSQL 17 cluster in a temp directory with `scripts/security-pg17-harness.ts`, applies the research migration, and seeds synthetic researchers, tenants and grants. It runs every case against the two synthetic providers and the file fixtures, then deletes the cluster. Results go to `docs/integrations/research/evidence/acceptance-results.json`. Exit code is non-zero on any failure.

## Benchmark

```bash
npm run research:bench                     # default sizes 1000,10000,50000
npm run research:bench -- 1000,10000,25000
```

Writes `evidence/benchmark-results.json`. The cluster's `max_wal_size` is set to 96 MB to limit disk use. Allow roughly 250 MB of free disk per 10k orders plus 10k vouchers (schema plus WAL).

## Explorer with synthetic providers

```bash
npm run research:dev       # → http://localhost:3190/internal/research
```

This command:

- creates or starts a persistent local cluster in `.research-dev/pg` on port 55432 (git-ignored), applies migrations and seeds synthetic researchers and tenants;
- generates a local credential key in `.research-dev/credential.key`;
- starts the collection worker and `next dev` with Supabase variables blanked. Sign in with any email and an 8+ character password (local test mode).

The default identity is `user-alice` (all scopes on Synthetic Merchant One; read-only on Two). Switch identity in the header. Synthetic connection values:

- ledger: `api_key = synthetic-ledger-key`, `company_code = SYNCO`;
- storefront: OAuth with the simulated "Approve" button.

`npm run research:dev -- --setup-only` prepares the database without starting servers. Delete `.research-dev/` to reset.

## Against a separately authorized research database

```bash
export RESEARCH_DATABASE_URL=postgresql://<owner>@<research-host>/<research-db>
export RESEARCH_CREDENTIAL_KEY=$(openssl rand -base64 32)   # store securely; rotating it makes stored credentials unreadable
npm run research:admin -- migrate
npm run research:admin -- add-researcher <threadflo-user-uuid> "Name"
npm run research:admin -- add-tenant "Merchant label" <consent-reference> [retention-until]
npm run research:admin -- grant <threadflo-user-uuid> <tenant-id> read,import "<granted-by>" "<reason>" [expires-at]
npm run research:worker            # long-running; `-- --once` for one drain
```

Then deploy with `RESEARCH_EXPLORER_ENABLED=1` and the same `RESEARCH_DATABASE_URL` and `RESEARCH_CREDENTIAL_KEY`. Use separate LOGIN roles as described in [05](05-security.md#production-configuration-not-applied-by-this-branch). **Do not do this without explicit authorization.** No such environment exists yet.

## Other checks run for this branch

```bash
npm run test:zoho && npm run test:accounting && npm run test:bridge   # existing integration regressions (A28)
npx tsc --noEmit -p tsconfig.json                                        # whole repo
npx eslint lib/research components/research app/api/internal/research app/internal/research
```

# Production inspection handoff (read-only)

**For:** an operator who already has legitimate access to the production Supabase project.
**Purpose:** refresh production metadata so the rollout plan (`PRODUCTION_ROLLOUT_PLAN.md`) is based on the target as it is today, not on the 2026-11-24 snapshot.
**Nothing here changes the database.** Both queries are single read-only `SELECT`s of catalog metadata. They read no application rows and call no application functions.

## 1. Confirm the target (before running anything)

| Item | Expected (from 2026-11-24 metadata) | Confirm |
|---|---|---|
| Project ref | `hedaspnaeqwekzdeuukd` | ☐ matches the project you are signed in to |
| Organization | `bvhyiifenkluotaupqax` | ☐ |
| Region | `ap-southeast-1` | ☐ |
| Database host | `db.hedaspnaeqwekzdeuukd.supabase.co` | ☐ |
| Postgres | 17.6 (managed release `17.6.1.127`) | ☐ (a newer patch is fine; record it) |
| Is it the database production uses? | Vercel project `satvaseekr-os`, Production environment, `NEXT_PUBLIC_SUPABASE_URL` | ☐ **Still needs confirmation.** The variable is encrypted in Vercel and was not read. Check that its host is `hedaspnaeqwekzdeuukd.supabase.co`, and report only yes/no |

Stop and report if any item differs. Do not run the queries against a different project.

## 2. Run the two pinned queries

Use the Supabase dashboard SQL editor (or any read-only session) on the confirmed project. Before pasting, check that each file's SHA-256 matches. Both hashes are recorded in `docs/security/evidence/closeout-sha256.json` on `main`.

| File (on `main` `e53a9bc`) | SHA-256 | Returns |
|---|---|---|
| `docs/security/production-closeout-readonly.sql` | `6b24d942275c864fa4b331d2da56395fa8427694f3ba7ff19e347e80f3b5016e` | One row, column `audit`: stock function/views privileges, roles, defaults, wrappers, **migration history**, fingerprints |
| `docs/security/security-closeout-catalog.sql` | `c8b81a73ae6ffeb4497a2a1906452493251ac2c259e7480a9c8412d283c7876c` | One row, column `audit`: every public relation/column, function body hash, policy, default and extension. Needed to tell which of the 191 source files are actually in effect, because production's history table records only 16 of them |

```bash
shasum -a 256 docs/security/production-closeout-readonly.sql docs/security/security-closeout-catalog.sql
```

No separate history query is needed; history is already in both.

## 3. Return the output

- Save each result's JSON exactly as returned (the single `audit` value) as `production-closeout-YYYYMMDD.json` and `production-catalog-YYYYMMDD.json`.
- Return **only those two JSON files**, plus the yes/no from step 1.
- **Never include** connection strings, passwords, service-role or anon keys, JWTs, or dashboard screenshots containing them. The JSON contains none of these: it has role names, privilege flags, object names and MD5 hashes only.
- If either query errors, return the error text and stop. Do not modify or "fix" the SQL.

## 4. What happens next (no hosted access)

The returned files are analyzed locally against the exact merged source:

```bash
THREADFLO_PRODUCTION_TEST_DATABASE_URL=postgres://postgres@127.0.0.1:<port>/threadflo_production_isolated_target_analysis \
node --import tsx scripts/release/target-migration-analysis.ts production-catalog-YYYYMMDD.json docs/release/target-analysis-YYYYMMDD.json production-closeout-YYYYMMDD.json
```

The new analysis is compared with `docs/release/target-analysis-baseline-20261124.json`. Any drift, such as a new history row, a changed function body, or #37 already applied, updates the plan and manifest before anything is authorized.

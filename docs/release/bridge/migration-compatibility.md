# Migration compatibility

The Tally research migration was not edited. Bridge does not add a runtime fallback that hides a missing production column.

## `20261127200000_bridge_tally_research_reads.sql`

Rehearsal command, from the repo root, with PostgreSQL 17 client tools on `PATH`:

```sh
node scripts/bridge-tally-migration-role.mjs
```

The harness builds a disposable cluster, creates `bridge_migrator` as `LOGIN NOSUPERUSER CREATEROLE` with `CREATE` on the database and `USAGE, CREATE` on `public`, applies the published file as that role, then checks device registration and privileges. It always stops the cluster and deletes the data directory.

On PostgreSQL 17.11 (Homebrew) the published SQL **commits** and the postmaster stays up (`select 1` succeeds). A following insert into `public.businesses` and `public.bridge_devices` succeeds. `anon` cannot execute `bridge_research.queue(text,jsonb)`. `bridge_research_runtime` can.

The membership check fails, and the script exits 1:

```text
RESULT member=t anon=f runtime=t devices=1 self_grant=
MEMBER role=bridge_research_owner member=bridge_migrator grantor=postgres admin=t inherit=f setopt=f
```

`createrole_self_grant` was empty. `CREATE ROLE bridge_research_owner` still left an `ADMIN` membership whose grantor is the bootstrap superuser. The migration's `REVOKE bridge_research_owner FROM current_user GRANTED BY current_user` removes the `INHERIT` and `SET` grant it added inside the transaction. It does not remove the bootstrap admin membership, so `pg_has_role(bridge_migrator, bridge_research_owner, 'member')` stays true while inherit and set stay false. That matches the earlier fresh-Supabase note that the non-superuser migration role lacked `SET` afterward. It is a leftover privilege, not a backend crash.

A role without `CREATE` on the database fails earlier, at `CREATE SCHEMA bridge_research AUTHORIZATION bridge_research_owner`, with `permission denied for database`. The transaction aborts and the postmaster stays up. That error is a missing database privilege, not the membership defect above. The pass condition remains: member is false, anon cannot execute, runtime can, one device row exists, and the backend is still accepting queries. Do not weaken that assertion to match the current SQL.

Device registration, connection config, `sync_jobs`, claim of `queued` rows, payment sync, voucher posting, reconciliation, and duplicate prevention do not read `bridge_research`. The leftover admin membership does not change those paths. It does leave the migration role able to administer `bridge_research_owner` after the transaction commits. The release agent should correct the grant/revoke so the membership is actually gone, then re-run this script against that exact file.

## Accounting outbox `017`

Migration `017` (accounting attempts, posting policies, financial cache, `accounting_bridge_devices`, `accounting_connections.is_primary`, and the accounting outbox trigger) is the pre-existing production drift. Tally Bridge automation does not use it. Receipts and financial jobs go through `sync_jobs` (migration `053`) and `bridge_financial_outbox` (migration `074`). Zoho uses `accounting_connections` and `bridge_cloud_*` (migration `081`).

`cloudBinding` already returns null when `bridge_cloud_settings` is absent. It still throws if `accounting_connections` itself errors. This branch does not add a fallback for a missing `is_primary` column or any other `017` object. If production is missing those relations, the Zoho cloud path should fail visibly rather than pretend the schema is complete.

# Hosted Control Room

This change lets the founder Control Room's Living Map knowledge run on Vercel with a durable Postgres ledger. It is off by default and changes nothing until every setting below is present.

## What is hosted

| Surface | Hosted | Notes |
| --- | --- | --- |
| Living Map, component briefs, design gallery, GitHub changes | Yes | Same pages and API routes as local. |
| Component notes, scoped sessions, decisions, approvals, activity, history, founder inbox | Yes | Stored in `control_room.ledger_rows`. |
| Goal assessments and item-goal changes | Yes | Approved in the ledger, as locally. |
| Brain-backed decisions | Local only for now | Hosted mode can propose and approve them; they then stay `sync_pending`. `refresh_brain`, `sync` and `authorize_brain_write` return `brain_local_only`, because they make Google Docs calls and would hold the single ledger lock while waiting. They need a split transaction first. Fixture authority is refused in hosted mode. |
| Changing a session's components, writable scope or participants | Local only | The hosted ledger cannot see engineering handoffs, which local mode checks before narrowing scope. |
| Engineering Goals, plans, the Codex worker, Docker verification, handoffs and transitions | No | They still require `requireEngineeringFounder`, which refuses any Vercel environment. Hosted handoff and transition commands return `engineering_local_only`. Linked goals are hidden in hosted views. |
| Scoped MCP bearer clients | No | The bearer path remains loopback-only. |
| Codex account probe in readiness | No | Local-only, as before. |

## How it works

`lib/living-map/hosted-ledger.ts` keeps the existing synchronous SQLite ledger rules. For each request it:

1. Opens a Postgres transaction. Writers take a row lock on `control_room.ledger_head`, which serializes them. Readers use a read-only repeatable-read snapshot.
2. Loads every ledger row into a private in-memory SQLite database. Unknown tables or columns, broken references and oversized ledgers are refused.
3. Runs the unchanged store and session code.
4. For a write, compares the rows before and after, writes only the changed rows, increments the ledger revision and commits. Any error rolls back everything.

Each request loads the whole ledger. This suits a founder ledger (the acceptance ledger was 560 KiB). The hard limits are 50,000 rows and 25 MiB. Beyond that, the ledger needs native Postgres queries.

Every transaction sets `statement_timeout`, `lock_timeout` and `idle_in_transaction_session_timeout` with `SET LOCAL`, because the transaction pooler does not accept them as startup parameters. A dropped connection is discarded rather than crashing the process. A write that would cross the size limit is refused, so the ledger stays readable. Stored keys must match each row's primary key.

**Two ledgers.** The hosted ledger and a founder's local ledger are separate copies with no sync. Decisions approved in one are not visible in the other, and engineering handoffs keep using the local ledger.

Local mode is unchanged. `withKnowledge` in `lib/living-map/knowledge-ledger.ts` uses the private state directory when `requireControlRoomFounder` returns a local founder.

## Access

`requireControlRoomFounder` accepts a hosted founder only when all of these hold:

- `THREADFLO_CONTROL_ROOM_HOSTED=1`
- `THREADFLO_CONTROL_ROOM_ORIGIN` is an exact `https://` origin and matches the request host
- `THREADFLO_ENGINEERING_STATE_DIR` is not set and `THREADFLO_BRAIN_MODE` is not `fixture`
- the signed-in Supabase user is in both `THREADFLO_OPERATOR_USER_IDS` and `THREADFLO_ENGINEERING_FOUNDER_IDS`
- `THREADFLO_CONTROL_ROOM_DATABASE_URL` (no query parameters, so `sslmode` cannot override TLS) and `THREADFLO_CONTROL_ROOM_DATABASE_CA` are set
- the request uses the browser session cookie: any `Authorization` header is refused
- the session is multi-factor (`aal2`), unless `THREADFLO_CONTROL_ROOM_ALLOW_SINGLE_FACTOR=1` is set

Writes also pass the existing same-origin command check. Everyone else gets 404.

**MFA.** Threadflo has no MFA enrolment screen yet. Until one exists, the founder can either enrol a TOTP factor through Supabase's MFA API, or accept password-only access by setting `THREADFLO_CONTROL_ROOM_ALLOW_SINGLE_FACTOR=1`. Keep Vercel Deployment Protection on in either case.

The founder signs in with their normal Threadflo account. A founder account without a business is still only supported by the local launcher.

## Activation steps (each needs founder approval)

1. **Recovery point.** Take a verified backup of the target Supabase project before any migration. The free plan has no scheduled backups.
2. **Migration.** Apply `supabase/migrations/20261217120000_control_room_hosted_ledger.sql`. It creates the `control_room` schema and the `control_room_runtime` role, and grants nothing to `anon`, `authenticated` or `service_role`.
3. **Runtime login.** As the database owner, create a dedicated login and add it to the runtime role. Set the password with psql's `\password control_room_app` so it stays out of query logs and history.
   ```sql
   create role control_room_app login in role control_room_runtime;
   ```
4. **Certificate.** Download the project's database CA certificate from Supabase (Database settings → SSL). TLS is verified against it with `rejectUnauthorized: true`. Before deploying, confirm from a workstation that the pooler host presents a chain to that CA (`psql "sslmode=verify-full sslrootcert=<ca file> ..."`).
5. **Vercel.** Resolve the account block. Set the variables below on a protected deployment only, then deploy it:
   - `THREADFLO_CONTROL_ROOM_HOSTED=1`
   - `THREADFLO_CONTROL_ROOM_ORIGIN=https://<protected host>`
   - `THREADFLO_CONTROL_ROOM_DATABASE_URL=postgresql://control_room_app.<project ref>:<password>@<pooler host>:6543/postgres` (the shared pooler needs the project ref in the user name)
   - `THREADFLO_CONTROL_ROOM_DATABASE_CA=<PEM contents>`
   - `THREADFLO_ENGINEERING_FOUNDER_IDS=<founder user ids>` (also listed in `THREADFLO_OPERATOR_USER_IDS`)
   - Leave `THREADFLO_ENGINEERING_STATE_DIR` and the fixture Brain mode unset.
6. **Seed (optional).** To carry the local ledger over, export the existing private SQLite knowledge tables and load them once. This needs a separate reviewed script. It is not part of this change.
7. **Acceptance.** On the protected deployment, sign in as the founder. Open `/internal/control-room/map`, save a note, start a session, propose and approve a synthetic assessment, reload, and confirm the state survived. Sign in as a non-founder operator and confirm 404.

## Verification in this change

Run against a disposable loopback PostgreSQL 16:

```sh
CONTROL_ROOM_TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55432/postgres \
  node --import tsx --test scripts/control-room-hosted-tests.ts
```

The suite covers ten cases:

- `anon`, `authenticated` and `service_role` are denied
- a session, assessment and approval persist across requests
- an idempotent replay writes nothing, and a changed body is refused
- reads never write
- a failed write rolls back every row
- eight parallel writers lose nothing
- two edits from one version produce exactly one conflict
- two competing approvals of the same assessment slot produce one winner
- a write that would cross the size limit is refused and the ledger stays readable
- hydration refuses unknown tables, unknown columns, mismatched keys, broken references and oversized ledgers
- the hosted guard refuses each missing or unsafe setting, including database URLs with query parameters

The migration is applied twice to confirm it is re-runnable.

An independent review of this change found no access-control or data-loss defects. Its connection, timeout, size-limit, key-check, TLS-override, bearer-token and Brain-lock findings are fixed or refused above.

Not yet covered by automated tests: the founder guard's host, operator, founder and MFA checks (they need a Next request context), and the route-level `engineering_local_only` and `brain_local_only` refusals. Cover them in the hosted acceptance run.

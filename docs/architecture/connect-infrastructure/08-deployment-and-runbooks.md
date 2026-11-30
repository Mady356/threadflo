# 08 — Deployment and runbooks

Nothing here is provisioned. Do not start a paid VM, open a hosted port, or apply migration 018 to a hosted database without founder approval (D-01, D-02).

## Shape for two or three merchants

Reuse the current Next.js host, the operational Supabase project, and the research worker process. Add one small Linux VM only when a founder approves it. That VM runs the existing collector and egress proxy. It does not run Kafka or Kubernetes.

The VM's collector container publishes no port. The hosted app does not call the worker. It uses a Connect database login in the `research_app` role over TLS. The database is the ingress, limited to the app's addresses and the VM. Saying the host has no inbound access would be false if the database port is open; the narrow ingress is authenticated Postgres, not an open worker API. The identity broker stays the existing HTTPS Supabase auth origin used by `createIdentityBroker`. The web process still must not hold the worker private key.

## Local Connect

The database service was started from this compose file on 30 Nov 2026. It listened on `127.0.0.1:56433`. Migrations through `019` applied (18 SQL files; `schema_version` 19 because `004` has no file). `mark-environment.sql` set `integration_environment` to `connect`. Roles present: `research_app`, `research_web`, `research_collector`, `research_worker`, `research_retention`, `research_identity_broker`, `connect_projection`. `connect_projection` can execute `evidence_source` and `pending_evidence` and cannot select `research.connections`. `research_web` cannot execute `issue_actor_ticket`. The container and volume were then removed. The owner password was not written to git.

`fixtureOnly` migration refuses this database because `inet_server_addr()` inside the container is not loopback. The migrations themselves had already committed. The marker was applied with the SQL file's statement.

The collector service was not started in that rehearsal. Compose interpolation needs `CONNECT_WORKER_DATABASE_URL`, `CONNECT_WORKER_KEYS`, and `CONNECT_WORKER_PUBLIC_KEY`.

The closure commit built `threadflo-research-local:dc38f0315134` from `dc38f031513421345200b52728ea5d06c36c8089` with `docker build --network=none`. The same compose file then started Postgres on `127.0.0.1:56433`, applied schema 20, and set `integration_environment=connect`. The collector container ran the image's session command against that database. It logged a sealing key id, registered synthetic fixtures with no network fallback, scheduled one run, and completed it. The database then held one completed import run and 130 observations. The container published no port. `RESEARCH_LIVE_MODE` stayed `disabled`, and the worker reported that explicit fixture mode blocks provider egress. The container, volume, and local passwords were removed. The fixture lock used `/tmp` because the image root is read-only.

## Backup and restore

The same enforcement test is the rehearsal:

1. `pg_dump -Fc` of the Connect database while a tenant with `retention_until` of yesterday still exists.
2. `apply_retention` deletes that tenant, writes `tenant_purge` and a `privacy_tombstones` row, and a later insert of the same id fails with `purged tenant`.
3. `pg_restore` of the pre-purge dump into a second database brings the tenant back. The dump does not contain the tombstone that was written after it.
4. `export_privacy_tombstones` from the purged database, `import_privacy_tombstones` into the restored database, then `reapply_privacy_tombstones` deletes the tenant again. Inserting that id fails.

A restore without the tombstone file resurrects the tenant. The tombstone file is the control. It is not inside the pre-purge dump.

## Roles

| Login | Membership | Use |
| --- | --- | --- |
| owner | schema owner, local only | migrations |
| research_app | web | enqueue, consent, read masked evidence |
| research_worker | collector | claim, decrypt, schedule |
| research_retention | retention | `purge_expired_evidence` |
| research_identity_broker | broker process | tickets |
| connect_projection | downstream pull | pending evidence and acknowledgements |

## Operations

Startup: migrate, mark environment, start collector. The worker logs the sealing key id, never the key.

Health: `research.collector_heartbeat` and run rows stuck `running` past `lease_expires_at`. Stale datasets are those whose last complete run is older than two cadences (`freshness` in `lib/research/scheduler.ts`).

Backup: `pg_dump` the Connect database with the owner login. Restore into an empty database, then run `mark-environment.sql` only if the dump was from Connect. After restore, deliver any `tenant_purge` and `deletion` events that the dump still has unacked, and do not restore a purged tenant over a newer purge event.

Emergency stop: set `RESEARCH_LIVE_MODE=disabled` (Connect already refuses authorized live mode) and `update research.sync_schedules set paused = true`. Cancel queued runs with the existing cancel path. Stopping the container releases leases when the process handles SIGTERM; expired leases can be recovered by the next worker.

Revocation: `select research.revoke_merchant_consent('<consent uuid>', '<actor>')` inside a transaction that has activated the manage grant. Then pause schedules for that connection.

Incident: record the tenant, connection, run id and time. Do not copy credentials or payloads into the ticket. Zoho cleanup in `05-security.md` stays a release hold.

Recovery: start the worker again. Interrupted runs resume from the last checkpoint. Projection consumers re-read `pending_evidence`.

## Egress

The compose proxy has an empty provider. Do not set `RESEARCH_EGRESS_PROVIDER` for a real host until a founder approves that provider and G2 is otherwise met.

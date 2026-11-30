# 08 — Deployment and runbooks

Nothing here is provisioned. Do not start a paid VM, open a hosted port, or apply migration 018 to a hosted database without founder approval (D-01, D-02).

## Shape for two or three merchants

Reuse the current Next.js host, the operational Supabase project, and the research worker process. Add one small Linux VM only when a founder approves it. That VM runs the existing collector and egress proxy. It does not run Kafka or Kubernetes.

The VM's collector container publishes no port. The hosted app does not call the worker. It uses a Connect database login in the `research_app` role over TLS. The database is the ingress, limited to the app's addresses and the VM. Saying the host has no inbound access would be false if the database port is open; the narrow ingress is authenticated Postgres, not an open worker API. The identity broker stays the existing HTTPS Supabase auth origin used by `createIdentityBroker`. The web process still must not hold the worker private key.

## Local Connect

```bash
# After the research image exists. Passwords and keys come from the local secret store, not from git.
docker compose -f deploy/connect-local/compose.yaml up db
# migrate with CONNECT_WORKER_DATABASE_URL pointing at 127.0.0.1:${CONNECT_LOCAL_DB_PORT:-56433}
psql "$CONNECT_OWNER_URL" -f deploy/connect-local/mark-environment.sql
docker compose -f deploy/connect-local/compose.yaml --profile session up collector
```

`mark-environment.sql` updates the marker only when it is still `research`. Run it only on the Connect database.

The collector sets `THREADFLO_INTEGRATION_ENVIRONMENT=connect`, `THREADFLO_KEY_SCOPE=connect`, `CONNECT_SYNTHETIC=1`, `RESEARCH_LIVE_MODE=disabled`.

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

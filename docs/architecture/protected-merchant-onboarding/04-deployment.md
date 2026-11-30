# Deployment runbook

Nothing here is purchased or provisioned. Costs below are public list prices as of late 2026, not a quote.

## Smallest configuration

Keep the existing Next.js application host. Add one isolated Postgres database for Connect, separate from the operational database and from the canonical projection store. Run the collector only when an operator starts a bounded session. Do not run an always-on worker.

A dedicated Postgres of the same class as a Supabase Pro project is about $25 a month. A smaller virtual machine that only runs Postgres, if one is already acceptable to the owner, is about $5 to $15 a month. The on-demand container adds no standing compute if it runs on that same host and exits. Egress stays the existing proxy with an empty provider until a named host is approved.

## Controls

- Application hosting stays the current host. It uses `research_app` and does not receive the worker private key.
- Connect database: migrations through `021`, `integration_environment=connect`, `connect_pilot_gate=closed`.
- Canonical reads, when a persistent destination exists, use `connect_projection` and `evidence_source(observation, business)`. That role has no table grant and no credential read.
- Worker login is `research_collector`, member of `research_worker` only.
- Secrets: sealing keys and provider client secrets live in the host secret store. They are not in git. The worker logs the key id only.
- Egress: the existing proxy. The approved transport origin is the enrollment row, not the request.
- TLS: provider hosts are HTTPS. The database is reachable only from the app and the worker, with a password, on a private network.
- Backup: `pg_dump` from the owner login. After a restore, reapply privacy and consent tombstones before any session starts.
- Monitoring: run status, session status, and audit actions. Do not log payloads or credentials.
- Emergency stop: `select research.pilot_emergency_stop()`. Also set `RESEARCH_LIVE_MODE=disabled` and pause schedules.
- Revocation: `revoke_merchant_consent` for the consent, and set the enrollment `revoked_at`.
- Incident: record tenant, connection, run, and time. Do not copy credentials into the ticket.
- Collection: an operator calls `runAdmitted` for one enrollment. The session ends at `ends_at` or on cancel. No schedule implies a merchant sync.

Zoho cleanup in the Connect security note remains a release hold.

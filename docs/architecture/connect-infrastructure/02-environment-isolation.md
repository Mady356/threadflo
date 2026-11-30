# 02 — Environment isolation

Connect uses the research codebase and a different database, key scope and process marker.

| | Research | Connect |
| --- | --- | --- |
| Process | `THREADFLO_INTEGRATION_ENVIRONMENT` unset or `research` | `connect` |
| Key marker | `THREADFLO_KEY_SCOPE` unset or `research` | must be `connect` |
| Database marker | `research.store_meta.integration_environment = research` (migration default) | set with `deploy/connect-local/mark-environment.sql` on the Connect database only |
| Worker key variable | `RESEARCH_CREDENTIAL_PRIVATE_KEYS` | the same variable name, a different value, plus the Connect scope marker |
| Local port | 56432 | 56433 (`deploy/connect-local/compose.yaml`) |

`verifyStore` refuses a pool whose database marker does not match the process. A missing marker is treated as research, so a Connect process cannot attach to an unmigrated or research store.

## Refusals

- Connect and research database URLs must not be equal when both are set.
- Do not set `CONNECT_CREDENTIAL_PRIVATE_KEYS` and `RESEARCH_CREDENTIAL_PRIVATE_KEYS` together. The worker reads the historical variable; the scope marker says which deployment it is.
- `RESEARCH_LIVE_MODE=authorized` throws in a Connect process. Synthetic mode cannot fall back to live.
- `NODE_ENV=development` or `RESEARCH_DEV_IDENTITY=1` refuses a `*.supabase.co` host.
- The research URL check still refuses the operational Supabase project.
- Synthetic adapters on Connect are admitted only when `CONNECT_SYNTHETIC=1`, simulators are on, and the database host is loopback or the compose service name `db`.

## Tenant binding

`research.bind_consent_business(consent_id)` copies `business_id` from the consent row onto `research.tenants.operational_business_id`. It does not take a client-supplied business id. If the tenant is already bound to a different business, it fails. The caller needs an active `manage` grant. The SQL requires the business id to be a UUID.

## What is still shared code

Workers, migrations, adapters, egress proxy and sealing. Compose starts the collector with no published port. The hosted app, when a founder later approves it, reaches Connect by writing rows through the `research_app` login. It does not call a worker port.

The web tier still must not hold `RESEARCH_CREDENTIAL_PRIVATE_KEYS` or provider client secrets (`assertWebEnvironment`).

# 03 — Consent, retention and deletion

Consent is a Connect row in `research.merchant_consents`. It is not an OAuth grant, not a provider scope, not source authority, and not permission to write to a provider.

## Recorded fields

Merchant business id, tenant, provider, optional account and connection, datasets, capabilities, history start and end, purpose, retention date, subprocessors, sensitive-data restriction, expiry, version, granting actor. `cross_tenant_use` and `model_training` are check-constrained to false. Changing either needs a new migration. `third_party_ai` defaults to false and can be set true only by an explicit insert, which is the opt-in.

Research deployments skip this table: `collection_consent_ok` and `connection_consent_ok` return true when `integration_environment` is not `connect`.

## Where it is enforced

- `storeConnection` before credentials are sealed.
- File ingest before an upload connection is used.
- `enqueueRun` and `enqueue_due_schedules` before a run is queued.
- `assertCurrent` before each provider call.
- `commitPage` before records are persisted.

`consentDecision` in `lib/research/consent.ts` is the rule the SQL follows: absent, revoked, expired, dataset, history window, cross-tenant, training.

## Revocation during work

`revoke_merchant_consent` marks the row, writes a `revocation` outbox event, cancels queued runs for that provider, and sets `cancel_requested` on running runs.

A request already sent cannot be recalled. The worker checks consent again before persisting the page. If consent is gone, the transaction rolls back and the run is `cancelled` with `consent_revoked`. The response is not stored. `uncommittedResponseDisposition` returns `discard`.

## Retention

`apply_retention` still deletes a tenant whose `retention_until` has passed, which cascades originals, versions, observations, documents and checkpoints in this database. Before that delete it writes `tenant_purge` to the outbox. The outbox row's tenant foreign key is `ON DELETE SET NULL`, so the event survives with the tenant id inside the envelope.

That event is the signal for Agent 2 to delete projections, reports, caches and exports. This database cannot see those copies. A retention policy that deleted only raw rows and left derived personal data would be incomplete; the purge event is how the other side learns.

Backups are not deleted by this function. Restoring a backup after a purge must not resurrect the tenant. Apply unacknowledged `tenant_purge` and `deletion` events after any restore. Backup expiry is an operational schedule, not a row in this schema.

Default policy, from the audit's D-08, remains: no cross-merchant pooling, no model training, no unapproved third-party AI, minimum data, purpose-specific retention. No merchant agreement is stored in this change. G3 stays closed until the founder records one.

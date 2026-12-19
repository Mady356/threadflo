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

`consentDecision` in `lib/research/consent.ts` follows the SQL. The newest consent for a tenant, provider and account wins, including a revoked row. An older broader consent does not stay in force. Empty dataset or capability lists authorize nothing. A blank account matches nothing. Missing or invalid dates do not skip a history bound. Retention before today refuses. The tenant's `operational_business_id` must equal the consent's business id, and that binding is copied from the consent row.

## Revocation during work

`revoke_merchant_consent` marks the row, suppresses pending observations for that provider account, writes a `revocation` outbox event with `providerAccountId`, cancels queued runs, and sets `cancel_requested` on running runs. An observation insert in Connect raises `consent_revoked` when the check fails, so a page that races revocation rolls back.

A request already sent cannot be recalled. The worker checks consent again before persisting the page. If consent is gone, the transaction rolls back and the run is `cancelled` with `consent_revoked`. The response is not stored. `uncommittedResponseDisposition` returns `discard`.

## Retention

`apply_retention` deletes a tenant whose `retention_until` is before today. Before the delete it writes `tenant_purge` with `businessId` copied from the tenant, and no account or native id. It also writes a `privacy_tombstones` row that has no foreign key, so the tombstone survives the delete. The audit row keeps the tenant id, because that is the deletion key the existing retention check requires, and stores an empty detail. It does not store a payload, native id, or account id.

`apply_consent_retention` runs first. An expired consent that still has a newer in-force consent for the same tenant, provider and account is marked `purged_at` and does not delete the connection or suppress observations. Without a newer consent it writes `privacy_purge` for that business, consent, provider and account, suppresses pending observations and strips native identifiers from those envelopes, writes a `consent_tombstones` row, and deletes the matching connection. That is not a business-wide `tenant_purge`.

`pending_evidence` and `evidence_source` recheck collection consent with the historical bound. The source time is `sourceUpdatedAt` when the provider sent one, otherwise the run's `since` and `until`. A purpose or subprocessor on the delivered envelope that the current consent no longer allows raises `consent_revoked` at read time.

Source cancellation and source deletion are `event: deletion` with `sourceState` `cancelled` or `deleted`. They are not a privacy purge.

A backup taken before the purge still contains the tenant. Restoring it resurrects the row until `export_privacy_tombstones` from the live database is imported and `reapply_privacy_tombstones` deletes the tenant again. The same reapply walks `consent_tombstones` and deletes restored connections unless a newer valid consent exists. `export_privacy_tombstones` stays a uuid array. Consent tombstones use `export_consent_tombstones` and `import_consent_tombstones`. Inserting the same tenant id while the tenant tombstone is present fails. The enforcement test dumped with `pg_dump -Fc`, purged, restored into a second database, imported the tombstones, and reapplied them.

Agent 2's consumer applies `tenant_purge` as a business-wide canonical purge. It does not yet apply `privacy_purge`.

Default policy, from the audit's D-08, remains: no cross-merchant pooling, no model training, no unapproved third-party AI, minimum data, purpose-specific retention. No merchant agreement is stored in this change. G3 stays closed until the founder records one.

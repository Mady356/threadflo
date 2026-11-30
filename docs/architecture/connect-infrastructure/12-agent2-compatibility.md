# 12 — Agent 2 compatibility

Read from `feature/canonical-data-authority` at `2aae4e0d995a3ad1bda7c4bfebb8b8220aafac32` (30 Nov 2026). The consumer is `lib/canonical/connect-delivery.ts`. The note is `docs/architecture/canonical-data/17-connect-compatibility.md`. Connect 1.2 follows that note. It does not implement canonical entities, authority, or reconciliation.

Their consumer is typed `CONNECT_ENVELOPE_VERSION = "1.1"`. It does not reject a different `contractVersion` string. 1.2 is recorded here and is not frozen until they acknowledge it.

Transport idempotency remains `deliveryId` / `evidence_outbox.dedupe_key`. Destination idempotency remains their receipt `canon1:<businessId>:<versionId>:<payloadHash>:<normalizer id>:<normalizer version>`. A repeated observation of an unchanged version is a new transport row and `freshness_only` on their side.

| Subject | Connect 1.2 | Their consumer at 2aae4e0d |
| --- | --- | --- |
| Native identities | `objectType` and `nativeId` from `source_records`. Scope is `account`, `dataset`, or `parent`. A collected Connect row with no scope is refused. | Same three scopes. Null scope is `identity_scope`. Account scope ignores dataset as part of the key and keeps it as a sighting. |
| Parent and dataset scopes | `parentKey` is separate from `nativeId`. On the envelope, a child id stored as `parent:child` is unprefixed when that parent key is an exact prefix. The pinned adapter and historical `source_records` are unchanged. Dataset scope keeps `datasetKey`. A logical spreadsheet is one dataset key across file revisions; the content hash is the version. | Refuses a missing `parentKey`, and refuses a `nativeId` that starts with `parentKey:`. The envelope strip is what lets a prefixed stored child pass that check. |
| Provider account stability | `providerAccountId` is `connections.external_account_id`. Reconnect updates the connection row and keeps that account id. Consent matches the account exactly. An empty account matches nothing. | Identity uses the account, not the connection id. |
| Normalized record retrieval | `connect_projection` may call `evidence_source(observation_id, business_id)`. The business id is the caller's own authorization and must equal `tenants.operational_business_id`. The function returns payload, the original payload hash, `payloadIntegrity` (`original` or `redacted`), object type, native id, scope, parent key, purpose and source times. Sensitive consent masks the payload. No table grant and no credential column. | They asked for this read. They still do not import a writer. Extra fields are ignored by their consumer. They do not check the business-id argument because they do not call this signature yet. |
| Observation provenance | `sourceCreatedAt`, `sourceUpdatedAt` (key always present), `observedAt`, `runId`, `completeness`, `payloadHash`, `synthetic`. | Missing `payloadHash`, a missing `sourceUpdatedAt` key, or a non-boolean `synthetic` is `incomplete_envelope`. `synthetic: true` is not merchant evidence. |
| Event ordering | Consumers order by `sourceUpdatedAt`, then `versionNo`, then `observedAt`. Outbox id is not business time. | They reorder by `sourceUpdatedAt`. `outOfOrder: false` with an earlier source time is stored as out of order. |
| Projection acknowledgements | `acknowledge_evidence` returns `missing`, `ack`, `replay`, `conflict`. The same receipt is a replay. | They pin that function. Their own receipt is the canonical one above. |
| Consent revocation | `revocation` carries `consentId` and `providerAccountId`. Pending observations for that account are suppressed and hidden from `pending_evidence`. | `providerAccountId` present means `account_quarantine`. A blank account means `provider_quarantine`. Connect does not emit the blank form. |
| Deletion propagation | Source cancellation and source deletion are both `event: deletion`, distinguished by `sourceState`. Tenant retention emits `tenant_purge` with `businessId` copied before the delete, and no native or account id. Consent retention emits `privacy_purge` for that business, consent, provider and account. | They apply `deletion` for both source states and `tenant_purge` as `purge_canon_only`. They do not apply `privacy_purge`. That event remains pending. |
| Backup resurrection | `privacy_tombstones` survive tenant delete. A restored dump still contains the tenant until `import_privacy_tombstones` and `reapply_privacy_tombstones` run. | Not their table. Operational copies follow `tenant_purge`. |

## Gaps they still have to accept

- Envelope version string `1.2`. Their type is still `"1.1"` and the consumer does not check the string. 1.2 is the proposed acceptance version, not an accepted contract.
- `privacy_purge` for one expired consent. It is narrower than `tenant_purge`, which quarantines every provider for the business. Unknown events become `incomplete_envelope` in their consumer. The fixtures include the event so the shape is explicit. Connect does not rename it.
- `evidenceOrigin`, `purpose`, and `payloadIntegrity` are extra. Their consumer ignores unknown fields. `synthetic` still follows `evidenceOrigin`.
- Reconnect after revocation needs a newer grant. The newest revoked consent blocks `storeConnection` until that grant exists. Their consumer already treats `revocation` as quarantine. It does not have a separate reconnect event.

No canonical table, normalizer, or authority policy was added on this branch. Compatibility examples: `fixtures/connect-1.2-envelopes.json`.

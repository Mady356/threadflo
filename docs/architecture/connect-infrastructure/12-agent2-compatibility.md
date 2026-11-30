# 12 — Agent 2 compatibility

Read from `feature/canonical-data-authority` at `2aae4e0d995a3ad1bda7c4bfebb8b8220aafac32` (30 Nov 2026). The consumer is `lib/canonical/connect-delivery.ts`. The note is `docs/architecture/canonical-data/17-connect-compatibility.md`. Connect 1.2 follows that note. It does not implement canonical entities, authority, or reconciliation.

Their consumer is typed `CONNECT_ENVELOPE_VERSION = "1.1"`. It does not reject a different `contractVersion` string. 1.2 is recorded here and is not frozen until they acknowledge it.

Transport idempotency remains `deliveryId` / `evidence_outbox.dedupe_key`. Destination idempotency remains their receipt `canon1:<businessId>:<versionId>:<payloadHash>:<normalizer id>:<normalizer version>`. A repeated observation of an unchanged version is a new transport row and `freshness_only` on their side.

| Subject | Connect 1.2 | Their consumer at 2aae4e0d |
| --- | --- | --- |
| Native identities | `objectType` and `nativeId` from `source_records`. Scope is `account`, `dataset`, or `parent`. A collected Connect row with no scope is refused. | Same three scopes. Null scope is `identity_scope`. Account scope ignores dataset as part of the key and keeps it as a sighting. |
| Parent and dataset scopes | `parentKey` is separate from `nativeId`. Dataset scope keeps `datasetKey`. | Refuses a missing `parentKey`, and refuses a `nativeId` that starts with `parentKey:`. |
| Provider account stability | `providerAccountId` is `connections.external_account_id`. Reconnect updates the connection row and keeps that account id. Consent matches the account exactly. An empty account matches nothing. | Identity uses the account, not the connection id. |
| Normalized record retrieval | `connect_projection` may call `evidence_source(observation_id)`. It returns payload, payload hash, object type, native id, scope, parent key and source times. Sensitive consent masks the payload. No table grant and no credential column. | This is the read they asked for. They still do not import a writer. |
| Observation provenance | `sourceCreatedAt`, `sourceUpdatedAt` (key always present), `observedAt`, `runId`, `completeness`, `payloadHash`, `synthetic`. | Missing `payloadHash`, a missing `sourceUpdatedAt` key, or a non-boolean `synthetic` is `incomplete_envelope`. `synthetic: true` is not merchant evidence. |
| Event ordering | Consumers order by `sourceUpdatedAt`, then `versionNo`, then `observedAt`. Outbox id is not business time. | They reorder by `sourceUpdatedAt`. `outOfOrder: false` with an earlier source time is stored as out of order. |
| Projection acknowledgements | `acknowledge_evidence` returns `missing`, `ack`, `replay`, `conflict`. The same receipt is a replay. | They pin that function. Their own receipt is the canonical one above. |
| Consent revocation | `revocation` carries `consentId` and `providerAccountId`. Pending observations for that account are suppressed and hidden from `pending_evidence`. | `providerAccountId` present means `account_quarantine`. A blank account means `provider_quarantine`. Connect does not emit the blank form. |
| Deletion propagation | Source cancellation and source deletion are both `event: deletion`, distinguished by `sourceState`. Tenant retention emits `tenant_purge` with `businessId` copied before the delete, and no native or account id. Consent retention emits `privacy_purge` for that business, consent, provider and account. | They apply `deletion` for both source states and `tenant_purge` as `purge_canon_only`. They do not apply `privacy_purge`. That event remains pending. |
| Backup resurrection | `privacy_tombstones` survive tenant delete. A restored dump still contains the tenant until `import_privacy_tombstones` and `reapply_privacy_tombstones` run. | Not their table. Operational copies follow `tenant_purge`. |

## Gaps they still have to accept

- Envelope version string `1.2`.
- `privacy_purge` for one expired consent. It is narrower than `tenant_purge`, which quarantines every provider for the business.
- Tally child `nativeId` values that still contain the `parent:child` prefix from the pinned adapter. `parentKey` is also sent from `provenance.parentGuid`. Their consumer refuses the prefixed native id. The adapter was not changed.
- `evidenceClass: synthetic` is extra. They decide from the `synthetic` boolean first.

No canonical table, normalizer, or authority policy was added on this branch.

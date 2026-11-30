# Connect 1.1 compatibility

Canonical contract `1.0.0`, reviewed against Agent 1 pull request [55](https://github.com/Mady356/threadflo/pull/55), checkpoint `eb0663c3b177214468c52eafec6a961d48fbfb15`.

Reviewed files: `docs/architecture/connect-infrastructure/01-contracts.md`, `06-downstream-delivery.md`, `lib/research/delivery.ts`, `lib/research/contract.ts`, `lib/research/migrations/018_connect_foundation.sql`, plus the consent, file-ingestion and handoff notes at that commit.

The consumer is `lib/canonical/connect-delivery.ts`. It refuses an envelope that cannot build a complete identity or a canonical receipt. It does not fill those fields in.

## What already agrees

| Subject | Shared rule |
| --- | --- |
| Provider account versus connection | `research.connections` is unique on tenant, provider and `external_account_id`. A connection id is a credential binding. Canonical identity uses the provider account. Reconnect must keep emitting that account id. |
| Native object types | `source_records.object_type` is already stored. Shopify GIDs are account-scoped. Meta insights and file rows are dataset-scoped. Tally children already carry `provenance.parentGuid`. |
| Evidence identity versus canonical identity | `source_records` unique on `(dataset_id, object_type, external_id)` is the original-record key. It stays. Canonical account scope collapses the same object seen through two datasets only after `objectType` is on the envelope. |
| Version versus observation | `versionId` and `observationId` are different. A repeated observation of an unchanged version is a new outbox row (`observation:<observation id>`). Destination idempotency stays `(business, version, normalizer, normalizer version, payload hash)` and treats that repeat as `freshness_only`. |
| Capability versus authority | `BusinessCapability.support` is `declared`. It is not an authority decision. |
| Absence versus deletion | `absenceIsNotDeletion` stays true for a missing page. `sourceState` `deleted` and `cancelled` are different events. |
| Acknowledgement | `acknowledge_evidence` returns `missing`, `ack`, `replay` or `conflict`. The same receipt after a lost acknowledgement is `replay`. A different receipt for an already delivered row is `conflict`. |
| Projection role | `connect_projection` can call `pending_evidence` and `acknowledge_evidence`. It cannot read `credential_ciphertext`. |
| Consent flags | `cross_tenant_use` and `model_training` stay false. Research collection outside the connect environment is not merchant evidence. |

## Where the published envelope is not yet projectable

An observation at `eb0663c` carries `tenantId`, `businessId` (nullable), `connectionId`, `provider`, `providerAccountId`, `datasetKey`, `nativeId`, `identityScope`, `versionId`, `sourceVersion`, `observationId`, `runId`, `observedAt`, `completeness`, `sourceState`, `outOfOrder`, `evidenceClass`, `verifiedProvider` and `schemaVersion`. It does not carry `objectType`, `parentKey`, `sourceCreatedAt`, `sourceUpdatedAt`, `payloadHash`, `synthetic` or a consent decision.

The deletion trigger omits `businessId`, `provider`, `providerAccountId`, `identityScope`, `objectType`, `parentKey` and `observedAt`. Revocation carries `businessId`, `provider` and `connectionId`, and no `providerAccountId`. `tenant_purge` carries `tenantId` and a note. The tenant foreign key is `ON DELETE SET NULL`, and `operational_business_id` is not copied onto the envelope before the tenant row goes away.

`verifiedProvider` is true for every provider other than `file.upload`. A synthetic adapter is therefore labelled as verified merchant evidence. `observedAt` is collection time. `pending_evidence` orders by outbox id, which is not business time. `outOfOrder` on the envelope is a collector hint.

Agent 1’s handoff says the idempotency key is the outbox dedupe key. That key is correct for transport. It is not the destination receipt. Replacing the destination receipt with the observation id would store a new business event every time an unchanged version is observed again.

## Exact changes required from Agent 1

1. Put `objectType` from `source_records.object_type` on every observation and deletion.
2. For `identityScope: parent`, send `parentKey` and the child `nativeId` as separate fields. Do not ask the consumer to split `ledger:child`. Tally `provenance.parentGuid` is already the parent.
3. Put `sourceCreatedAt`, `sourceUpdatedAt` and `payloadHash` from `record_versions` on the envelope. Keep `observedAt` as collection time. A JSON null means the provider did not say. An omitted key is incomplete. Never copy `observedAt` into `sourceUpdatedAt`.
4. Put `synthetic` from the adapter manifest on the envelope. `verifiedProvider` must be false for a synthetic simulator, including when the provider name is not `file.upload`.
5. Give deletion the same identity fields as an observation, and keep `sourceState` `deleted` distinct from `cancelled`.
6. Put `providerAccountId` on revocation, from the consent account or the connection’s `external_account_id`, and say whether the consent was provider-wide. Until that field exists, this consumer quarantines every account of that provider for the business.
7. Copy `tenants.operational_business_id` into `businessId` on `tenant_purge` before the tenant row is deleted.
8. Add a security-definer payload read for `connect_projection`: one version’s payload, payload hash, object type, source times and parent provenance. No credential columns. Without it a normalizer cannot run.
9. Keep transport dedupe as `observation:<observation id>`. State in the handoff that destination idempotency remains the canonical receipt. A new observation of an unchanged version is freshness, not a new business event.
10. For a file, keep one dataset key for the logical file across revisions. The row identity column is the external id. The content hash is the version, not a new entity.
11. Do not emit `identityScope: null` for a collected record. Null is not account scope.
12. Do not enqueue a merchant observation while `operational_business_id` is null. A research fixture may omit it only with `synthetic: true`, and that event is not merchant evidence.
13. Credential rotation keeps `external_account_id`. Update the connection row. Do not delete source history. A new connection id still emits the same `providerAccountId`.
14. Consumers reorder by `sourceUpdatedAt`. `pending_evidence` order and `outOfOrder` are not the business order.

Do not change `source_records` uniqueness. That key is evidence identity.

## How this consumer behaves until those fields arrive

| Incoming event | Result |
| --- | --- |
| Observation missing `objectType`, `payloadHash`, `businessId`, provider, account, scope, or the `sourceUpdatedAt` key | `incomplete_envelope`. No version stored |
| `sourceUpdatedAt: null` present on the envelope | Stored. Selection is collection order only. `observedAt` is not copied |
| Account scope, two dataset keys, two connection ids, one native id | One identity material. The dataset is a sighting |
| Dataset key supplied as part of an account-scoped key | `dataset_forbidden` |
| Parent scope without `parentKey`, or `nativeId` that still starts with `parentKey:` | Refused |
| `synthetic` omitted | `synthetic_unspecified` |
| `synthetic: true` | `synthetic_not_merchant_evidence`. Not projected |
| `verifiedProvider: true` with `synthetic: false` and evidence class `provider` | Grade `source_native` |
| File upload | Grade `file_import`. Revisions of the same dataset and row advance one identity |
| Revocation without `providerAccountId` | `provider_quarantine`. Later observations for that provider, including older queued ones, return `revocation_already_applied` |
| Same `observationId` after the consumer already stored a receipt | `already_applied`, same receipt. Upstream decision is `replay` if the outbox row was delivered, otherwise `ack` |
| New `observationId`, same version and payload hash | `freshness_only`. One version |
| Earlier `sourceUpdatedAt` with `outOfOrder: false` | Stored with `outOfOrder: true`. Current stays on the later source time |
| `cancelled` then `deleted` | Both source states remain on their versions |
| `tenant_purge` with a business id | `purge_canon_only`. Later observations for that business are quarantined. Native sales and stock ledgers are not named |

## Inventory clarification

`compareQuantityObservations` now uses effective time and location. A later time at the same location becomes current and the earlier amount is history (`ordered`). Two amounts at the same location and the same instant are a conflict with no current quantity. A different location is a different group. This replaces the earlier reading that treated 98 at T0 and 97 at T1 as an unordered conflict. Same-instant disagreement is still unresolved.

## What Agents 3–6 can import

`lib/canonical` exports presence, money, identity, authority, measures, links, projection, privacy, legacy classification, normalized-record validation and this Connect consumer. None of those modules import Supabase, the sales workspace, the inventory writers, or a server write path. A normalizer can validate a `NormalizedRecord` and a product or intelligence consumer can call the measure functions without an operational write.

They still cannot fetch a provider payload. That read is change 8 above, and it belongs to Agent 1.

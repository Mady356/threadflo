# 01 — Contracts (Connect 1.2, recorded, not frozen)

Status: revision of the 1.1 checkpoint, aligned to Agent 2's published consumer at `2aae4e0d995a3ad1bda7c4bfebb8b8220aafac32` (`docs/architecture/canonical-data/17-connect-compatibility.md` on `feature/canonical-data-authority`). Research adapters stay on `RESEARCH_CONTRACT_VERSION = "1"`. Connect additions use `CONNECT_CONTRACT_VERSION = "1.2"`. This revision is not frozen. Agent 2's consumer is still typed as envelope version `1.1` and does not check that string at runtime. They need to acknowledge `1.2` before a later agent treats it as the only accepted shape.

Source: `lib/research/contract.ts`, `capabilities.ts`, `consent.ts`, `scheduler.ts`, `delivery.ts`, `files/submission.ts`. Migrations: `018_connect_foundation.sql`, `019_connect_enforcement.sql`, then `020_connect_contract_closure.sql`. 019 is unchanged. 020 replaces the functions that the closure review required.

## Compatibility

- Existing manifests omit `businessCapabilities` and remain valid. The pinned synthetic adapters were not edited. A Connect dataset row can carry `businessCapabilities` in its stored descriptor.
- `support` has one value, `"declared"`. There is no `"primary"` and no authority field.
- Dataset identity, checkpoints, versions and observations keep their research tables. `source_records` stays unique on `(dataset_id, object_type, external_id)`.
- A source version does not identify an observation. `record_observations` stays unique on `(version_id, run_id)`.
- Chronology is `sourceUpdatedAt`, then `versionNo`, then `observedAt`. A version UUID and the outbox sequence are identities, not clocks. `sourceUpdatedAt` is always present as a key. JSON null means the provider did not say. `observedAt` is never copied into it.
- `synthetic` follows `evidenceOrigin`, not the provider name alone. `evidenceOrigin` is `synthetic_adapter` when the adapter manifest is synthetic, `fixture_transport` when the connection was stored under fixture or simulator execution, and `provider` otherwise. The stamp is `connections.account_metadata.evidenceOrigin`, written by `storeConnection`. A row that was never stamped falls back to `synthetic_adapter` when the provider id starts with `synthetic.`, and `provider` otherwise. `evidenceClass` is the kind of record: `synthetic`, `provider`, `provider_report`, `uploaded`, or `manual`. `verifiedProvider` is true only for `evidenceClass: "provider"` and is false when `synthetic` is true. `synthetic: true` is not merchant evidence.

## Capability

```ts
type BusinessCapability =
  | "commerce.orders" | "commerce.catalog" | "commerce.variants" | "inventory.levels"
  | "commerce.customers" | "procurement.orders" | "accounting.books"
  | "payments.transactions" | "payments.refunds" | "payments.settlements"
  | "fulfillment.orders" | "logistics.tracking" | "marketing.activity"
  | "documents.files" | "production.jobs";

interface DeclaredDatasetCapability { capability: BusinessCapability; support: "declared"; }
```

`declaredTechnicalCapabilities(provider, dataset, descriptor)` reads the descriptor when present, otherwise a small catalogue. Unknown datasets return an empty list, which means "not catalogued". An empty granted capability list does not mean every capability. Connect consent rejects it.

`syncLimitations(descriptor)` exposes history, updated-since, change cursors, deletion detection, pagination totals and snapshots. `absenceIsNotDeletion` is always true. A failed or partial run is not a deletion.

## Five different questions

| Question | Where it lives |
| --- | --- |
| What the provider technically supports | Adapter manifest and `syncLimitations` |
| What this connection may access | OAuth scopes, trial approval, and on Connect the consent row |
| What was collected | `source_records`, `record_versions`, `record_observations` |
| Whether that collection is fresh and complete | Run status plus `freshness(lastCompleteAt, cadence, now)` |
| Whether a source is authoritative | Not this contract. Agent 2. |

## Identities

```ts
interface EvidenceEnvelope {
  contractVersion: "1.2";
  schemaVersion: "1.2";
  event: "observation" | "deletion" | "revocation" | "tenant_purge" | "privacy_purge";
  deliveryId: string;
  tenantId: string;
  businessId: string | null;
  connectionId: string | null;
  provider: string | null;
  providerAccountId: string | null;
  datasetKey: string | null;
  objectType: string | null;
  nativeId: string | null;
  identityScope: "account" | "dataset" | "parent" | null;
  parentKey: string | null;
  recordId: string | null;
  versionId: string | null;
  versionNo: number | null;
  payloadHash: string | null;
  sourceVersion: string | null;
  observationId: string | null;
  sourceCreatedAt: string | null;
  sourceUpdatedAt: string | null;
  observedAt: string | null;
  runId: string | null;
  completeness: string | null;
  runCompleteness: string | null;
  sourceState: "present" | "deleted" | "cancelled" | null;
  outOfOrder: boolean;
  evidenceClass: "synthetic" | "provider" | "provider_report" | "uploaded" | "manual" | null;
  verifiedProvider: boolean;
  synthetic: boolean;
  evidenceOrigin: "synthetic_adapter" | "fixture_transport" | "provider" | null;
  purpose: string | null;
  consentId: string | null;
  sensitiveRestricted: boolean;
  subprocessors: string[];
  thirdPartyAi: boolean;
  modelTraining: false;
  chronology: "sourceUpdatedAt,versionNo,observedAt";
}
```

Native record identity stays `(dataset_id, object_type, external_id)`. Parent-scoped rows put the parent in `parentKey` and the child in `nativeId`. `parentKey` is not a prefix of `nativeId`. The pinned Tally adapter is not edited. It can still store a child `external_id` as `parent:child`. On the envelope only, `child_native_id` removes that prefix when the stored parent key is an exact prefix. Any other shape is left unchanged. Historical `source_records` stay as stored. A logical spreadsheet keeps one dataset key across content revisions (`sheet:<declared source or filename>:<sheet>`, or `json:<logical file>`). The document hash is the version, not a new dataset. Same bytes remain one document.

`deliveryId` is the transport idempotency key (`dedupe_key`). It is not Agent 2's destination receipt. Their receipt stays `canon1:<business>:<version>:<payloadHash>:<normalizer>:<normalizer version>`. A new observation of an unchanged version is a new transport row and, on their side, freshness rather than a new business event.

Connection lifecycle is the existing status set: `active`, `authorization_required`, `disconnected`, `revoked`.

## Events

| Contract | Envelope |
| --- | --- |
| Observation | `event: observation`, numeric `versionNo`, `payloadHash`, `synthetic`, `identityScope` |
| Source cancellation | `event: deletion` and `sourceState: cancelled`. Delivery id `deletion:<record id>:cancelled` |
| Source deletion | `event: deletion` and `sourceState: deleted`. Delivery id `deletion:<record id>:deleted` |
| Consent revocation | `event: revocation`, with `consentId` and `providerAccountId`. Connect consent is account-specific, so this is not a provider-wide quarantine |
| Tenant privacy purge | `event: tenant_purge`. `businessId` is copied before the tenant row is deleted. No account id, native id, or object type |
| Consent privacy purge | `event: privacy_purge`. Names `businessId`, `consentId`, provider and account. No native id or object type |

Agent 2's consumer at `2aae4e0d` applies `deletion` (both source states), `revocation`, and `tenant_purge`. It does not apply `privacy_purge`. That event stays pending for them to accept. See `12-agent2-compatibility.md`.

`connect_projection` reads one observation's payload through `research.evidence_source(observation_id, business_id)`. The caller supplies the business id from its own authorization. Connect compares it with `tenants.operational_business_id` and raises `business_unauthorized` on a mismatch. It does not trust `envelope.businessId`. The function then reapplies collection consent, including the historical window, the purpose, and the subprocessors that were on the delivered envelope. `payloadHash` is always the stored original hash. `payloadIntegrity` is `redacted` when the payload body is masked and `original` when the body is the hashed bytes. A redacted body is not the hashed bytes. The role has no table grant and cannot read `credential_ciphertext`.

Examples that pass `validateEvidenceEnvelope` are in `fixtures/connect-1.2-envelopes.json`. 1.2 is the proposed acceptance version. Agent 2 has not accepted it.

## Example

A Shopify order page stores a version and an observation. The outbox row's `dedupe_key` is `observation:<observation id>`, not the Shopify order id and not the version id. Replaying the same observation is a no-op. A later run of the same unchanged version is a new observation and a new outbox row.

## Webhooks

```ts
interface WebhookReceipt {
  contractVersion: "1.2";
  provider: string;
  receivedAt: string;
  verification: "hmac";
  action: "enqueue_run";
}
```

No ingress is implemented. A future handler verifies the signature, stores this receipt, and enqueues a run. The webhook body is not a source record.

## Change log

| Version | Change | Agent 2 impact |
| --- | --- | --- |
| 1.1 | First publication of this file | Consume `EvidenceEnvelope`. Do not treat `support: "declared"` as authority. |
| 1.2 | Recorded, not frozen. Adds `deliveryId`, `objectType`, `parentKey`, `payloadHash`, `versionNo`, source times, `synthetic`, consent context, and separates tenant purge from consent purge. Cancellation stays `deletion` plus `sourceState: cancelled` so the published consumer can apply it. | Read `17-connect-compatibility.md` at `2aae4e0d` and `12-agent2-compatibility.md`. Do not implement canonical entities here. |

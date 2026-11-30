# 01 — Contracts (Connect 1.1)

Status: initial checkpoint for Agent 2. Research adapters stay on `RESEARCH_CONTRACT_VERSION = "1"`. Connect additions use `CONNECT_CONTRACT_VERSION = "1.1"`. A later breaking change must bump the Connect version, record the impact in this file, and must not ship without that note.

Source: `lib/research/contract.ts`, `capabilities.ts`, `consent.ts`, `scheduler.ts`, `delivery.ts`, `files/submission.ts`. Migration: `lib/research/migrations/018_connect_foundation.sql`.

## Compatibility

- Existing manifests omit `businessCapabilities` and remain valid.
- `support` has one value, `"declared"`. There is no `"primary"` and no authority field. A provider that can supply orders is not the source of truth.
- Dataset identity, checkpoints, versions and observations keep their research tables.
- A source version does not identify an observation. `record_observations` stays unique on `(version_id, run_id)`. Two observations can share a version and differ by run and `observed_at`.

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

`declaredTechnicalCapabilities(provider, dataset, descriptor)` reads the descriptor when present, otherwise a small catalogue. Unknown datasets return an empty list, which means "not catalogued".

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
  contractVersion: "1.1";
  event: "observation" | "deletion" | "revocation" | "tenant_purge";
  tenantId: string;
  businessId: string | null;
  connectionId: string | null;
  provider: string | null;
  providerAccountId: string | null;
  datasetKey: string | null;
  nativeId: string | null;
  identityScope: "account" | "dataset" | "parent" | null;
  versionId: string | null;
  sourceVersion: string | null;
  observationId: string | null;
  runId: string | null;
  observedAt: string | null;
  completeness: string | null;
  sourceState: "present" | "deleted" | "cancelled" | null;
  outOfOrder: boolean;
  evidenceClass: "provider" | "uploaded" | "manual" | "provider_report";
  verifiedProvider: boolean;
  schemaVersion: "1.1";
}
```

Native record identity stays `(dataset_id, object_type, external_id)`. Dataset scope is one connection, so it is already tenant, provider and account scoped. Parent-scoped ids keep `identity.scope = "parent"`.

Connection lifecycle is the existing status set: `active`, `authorization_required`, `disconnected`, `revoked`.

## Example

A Shopify order page stores a version and an observation. The outbox row's `dedupe_key` is `observation:<observation id>`, not the Shopify order id and not the version id. Replaying the same observation is a no-op. A later run of the same unchanged version is a new observation and a new outbox row.

## Webhooks

```ts
interface WebhookReceipt {
  contractVersion: "1.1";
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

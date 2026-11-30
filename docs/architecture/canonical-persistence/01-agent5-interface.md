# Agent 5 transaction interface

Agent 5 owns the projection worker. This database is the destination that worker calls. Do not add another worker in this change.

Read the original payload from Connect with `research.evidence_source`. Pass the normalized records here. Acknowledge the Connect delivery only after this transaction commits with `applied`, `freshness`, or `replay`.

## Call

```sql
begin;
select canon.project_delivery($1::jsonb);
commit;
```

The function signature is `canon.project_delivery(jsonb) returns jsonb`. Execute it as `canon_projection`.

Required fields:

| Field | Observation or deletion | Lifecycle event |
| --- | --- | --- |
| `businessId` | uuid | uuid |
| `deliveryId` | text, at least 8 characters | text, at least 8 characters |
| `event` | `observation` or `deletion` | `revocation`, `retention_expiry`, `privacy_purge`, `tenant_purge` |
| `provider` | canonical provider name | required except tenant purge |
| `providerAccountId` | stable account id | required except tenant purge |
| `consentId` | uuid | required except tenant purge |
| `consentState` | `granted` for a new consent | omitted |
| `sourceVersionId`, `sourceRecordId`, `payloadHash`, `observedAt` | uuid, uuid, text, timestamptz | omitted |
| `sourceUpdatedAt`, `versionNo`, `sourceState` | timestamptz, bigint, text | omitted |
| `normalizerId`, `normalizerVersion` | text | omitted |
| `records` | non-empty array | omitted |
| `issues` | optional array of `{code, detail}` | omitted |
| `synthetic` | false for merchant evidence | omitted |
| `receipt` | omit, or send the receipt from a previous response | omit |

Each record carries `kind`, `objectType`, `scope` (`account`, `dataset`, or `parent`), and `externalId`. Dataset scope needs `datasetKey`. Parent scope needs `parentKey`, and `externalId` must not start with `parentKey:`. The record must not contain `payload`, `rawPayload`, or `credential`.

Identity material is business, provider, provider account, scope, dataset or parent where the scope requires it, object type, and external id. `connectionId` is stored as a sighting when it is a uuid. A SKU is not an identity field.

## Receipt

```text
canon1:<businessId>:<sourceVersionId>:<payloadHash>:<normalizerId>:<normalizerVersion>
```

Lifecycle receipts are `canon1:revocation:<deliveryId>`, `canon1:retention_expiry:<deliveryId>`, `canon1:privacy_purge:<deliveryId>`, and `canon1:tenant_purge:<deliveryId>`.

The same delivery id with the same receipt, or with no receipt, returns `replay` and the stored receipt. Send that receipt to Connect. A different receipt for an already applied delivery returns `conflict` and must not be acknowledged. A lost acknowledgement is a new connection calling the same delivery id.

## Returned status

| Status | Meaning | Worker |
| --- | --- | --- |
| `applied` | Versions, a source-state change, or a lifecycle event were stored | Commit, then acknowledge |
| `freshness` | The same source version and hash were seen again | Commit, then acknowledge |
| `replay` | This delivery id already completed | Commit, acknowledge the returned receipt |
| `conflict` | The receipt or payload disagrees with the stored delivery | Roll back. Do not acknowledge |
| `refused` | Permanent business refusal, receipt null | Roll back. Do not acknowledge |

`retryable` is false on every returned status. A returned refusal is the decision. Retry only when PostgreSQL raises a lock, deadlock, or serialization error, because that error rolls the transaction back and writes nothing.

Permanent reasons include `synthetic_not_merchant_evidence`, `qualified_native_id`, `consent_blocked`, `purged_version`, `not_new_collection`, `tenant_purged`, `tenant_boundary`, `raw_evidence_not_stored`, `source_version_conflict`, `receipt_conflict`, and `receipt_mismatch`.

## Chronology and concurrency

Current state is chosen per identity and normalizer version. A later `sourceUpdatedAt` wins. `versionNo` is compared only inside one `sourceRecordId`. `observedAt` breaks a tie inside that record. Equal source time across different source records is `ambiguous`, and the current source version is null. Delivery ids and UUIDs are not clocks.

The delivery lock and the identity row lock make two workers safe. Two different orders commit independently. Two deliveries of the same identity serialize. Allocations cannot exceed `canon.allocation_caps`.

## Privacy

| Event | Effect |
| --- | --- |
| `revocation` | That consent id cannot project. The account is not permanently blocked |
| `retention_expiry` | That consent id cannot project. Stored versions stay |
| `privacy_purge` | Versions collected under that consent are tombstoned by source version id |
| `tenant_purge` | That business is blocked and its versions are purged |
| New consent id and new source version | Applied. This is reauthorization |
| New consent id and an already stored source version | `not_new_collection` |
| Any consent and a tombstoned source version | `purged_version` |
| Insert after a restore | `canon.reject_restored_version` raises |
| Rows restored with `purged_at` cleared | `canon.reapply_tombstones()` marks them purged again |

A deletion of a stored version records the new source state and keeps the previous states. Cancellation followed by deletion stores `deleted` with prior states `present, cancelled`.

## Decisions for the remaining normalizer contracts

- Synthetic evidence is a delivery flag, `synthetic: true` or `evidenceQuality: "synthetic"`. It is not a `NormalizedRecord.evidenceQuality` value and it has no table here. The worker's in-memory `synthetic_isolated` destination stays outside this schema.
- The provider string stored here is the canonical name the worker already maps, such as `shopify` rather than `shopify.research`. This transaction does not rename providers.
- `canon.decide_link` rejects `probabilistic` plus `verified`. A deterministic candidate still needs established semantics before a person can verify it. No new link method is added.
- Missing canonical kinds stay normalization issues. Party HMAC custody is unchanged and is not part of this transaction.

## Reads

Merchant reports use one transaction:

```sql
begin;
select set_config('request.jwt.claim.business_id', '<authenticated business>', true);
select canon.open_report('<same business>'::uuid);
select * from canon.merchant_current;
commit;
```

The claim comes from the authenticated session. `canon.open_report` raises `business_not_authorized` when the argument differs. The projection worker does not read base tables.

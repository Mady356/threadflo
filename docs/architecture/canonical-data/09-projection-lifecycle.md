# Projection, consistency and lifecycle

Destination semantics for the worker Agent 1 delivers evidence to. Transport, leases and retries belong to Agent 1. `lib/canonical/projection.ts` is the destination contract.

## Delivery this layer requires

Agent 1 published Connect contract 1.1 at `eb0663c3`. Its envelope uses `observedAt` for collection time and `nativeId` for the external id. Those names map onto `collectedAt` and `externalId` here. The meanings below stay. Where the published envelope omits a required field, `lib/canonical/connect-delivery.ts` refuses the event. The field-by-field gap is [17-connect-compatibility.md](17-connect-compatibility.md).

| Field | Required meaning |
| --- | --- |
| `businessId` | Threadflo tenant. A mismatch with the projection state is `tenant_boundary` |
| `provider`, `providerAccountId` | Account identity, not connection id |
| `connectionId` | Sighting only. Null for `threadflo` and for a file import |
| `datasetKey`, `objectType`, `scope`, `parentKey`, `externalId` | Inputs to `completeIdentityKey` |
| `sourceRecordId`, `sourceVersionId`, `payloadHash` | The immutable evidence |
| `sourceState` | `present`, `deleted` or `cancelled` |
| `sourceCreatedAt`, `sourceUpdatedAt` | Null when the provider did not say. Never invented from `collectedAt` |
| `collectedAt` | Observation time, UTC `Z` |
| `consent` | `granted`, `revoked` or `absent` |
| `inCollection` | False when the caller is reporting “this id was not on the page” |

`inCollection: false` returns `absence_is_not_deletion` and does not change state. Tally, Razorpay and Delhivery adapters already describe absence that way.

## Idempotency

Current state is one pointer per identity and normalizer version. Two Shopify orders that share `shopify.order@1` do not share a current row. `versionNo` breaks a tie only inside one `recordId`. Ordering uses the UTC instant of `sourceUpdatedAt`, then that lineage number, then `observedAt`. A version UUID and a delivery id are not clocks. An offset timestamp is converted to UTC before comparison.

Receipt key: `businessId`, `sourceVersionId`, `normalizerId`, `normalizerVersion`, `payloadHash`.

| Event | Effect |
| --- | --- |
| Same receipt, later `collectedAt` | `freshness_only`. Version count unchanged |
| Same source version id, different hash | `source_version_conflict`. State unchanged |
| New source version, later `sourceUpdatedAt` | Stored. Becomes current |
| New source version, earlier `sourceUpdatedAt` | Stored with `outOfOrder`. Current stays on the later source time |
| Two versions, same source time, different hashes | Current becomes null, selection `ambiguous` |
| No version has `sourceUpdatedAt` | Selection `collection_order_only`. Intelligence must say so |
| Normalizer version 2 of the same evidence | A separate current pointer. Version 1 remains readable |
| Consent `revoked` or `absent` | `consent_blocked`. State unchanged |
| Worker crash, lost acknowledgement, projection failure | `planProjectionRecovery` says retry with `mutateOperations: false` |
| Consent revoked while queued | `quarantine`. No retry into canon |

A repeated observation of unchanged data updates freshness. It does not create a business transaction.

## Current state

`selectCurrent` considers one normalizer id and version:

1. If any version has `sourceUpdatedAt`, versions without it cannot win.
2. The greatest `sourceUpdatedAt` wins.
3. A tie with more than one payload hash has no current version. Both versions remain stored.
4. Collected time breaks nothing when a source time exists. It is not a business-event time.

## Recovery across databases

Connect and the operational database can commit separately.

| Failure | Canon behaviour |
| --- | --- |
| Canon write succeeds, acknowledgement is lost | The receipt makes the retry `freshness_only` or a no-op |
| Projection throws after evidence is stored | Evidence remains in Connect. The receipt was not written, so the retry applies once |
| Worker stops mid-batch | Re-read unreceipted source versions. Applied receipts stay |
| Consent revoked while queued | Quarantine. Do not project |
| Deletion requested | `planDeletion` tombstones canon and asks Connect to propagate. `operationalMutations` is empty. The draft table rejects any other value |

Projection does not update `inventory_units`, `sales_visits`, accounting balances, issued invoices, or financial postings.

## Rebuilds

A rebuild replays source versions in source-time order for one business and one normalizer version. The function is deterministic. Rule-version changes re-evaluate `candidate` links and leave `verified` links in place. A normalizer upgrade writes a new pointer and does not delete the old one.

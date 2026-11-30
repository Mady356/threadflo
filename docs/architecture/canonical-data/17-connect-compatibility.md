# Connect 1.2 compatibility

Canonical contract `1.1.0`. Connect checkpoint `647ff7a76d2c1b7452280c1b6f55e38a78966e9e`, pull request [55](https://github.com/Mady356/threadflo/pull/55).

`CONNECT_ENVELOPE_VERSION` is `1.2`. Any other `contractVersion` or `schemaVersion` is `unsupported_envelope` and is not acknowledged. The consumer is `lib/canonical/connect-delivery.ts`.

## Accepted from Connect 1.2

| Subject | Agreement |
| --- | --- |
| Envelope version | Runtime check requires `1.2` on both version fields, chronology `sourceUpdatedAt,versionNo,observedAt`, and `modelTraining: false`. |
| Scoped identity | Account, dataset, and parent. Null scope is refused. Account scope keeps `datasetKey` as a sighting. |
| Provider account | Identity uses `providerAccountId`. `connectionId` is a sighting. Reconnect keeps the account. |
| Source version and observation | `versionId` is not `observationId` and not `deliveryId`. A new observation of the same version and hash is `freshness_only`. |
| Payload read | `evidence_source(observation_id)` is the authorized read. This contract does not call it and does not import a writer. |
| Ordering | Compared as UTC instants: `sourceUpdatedAt`, then `versionNo` inside one `recordId`, then `observedAt`. Offset timestamps are converted to UTC. Version UUIDs and outbox ids are not clocks. |
| Synthetic evidence | `synthetic: true` or evidence class `synthetic` is not merchant evidence and is not acknowledged. |
| Consent | Revocation carries `consentId` and `providerAccountId`. A later observation with a different consent is a reconnection. The same consent stays blocked. |
| Cancellation and deletion | Both are `event: deletion`. `sourceState` stays `cancelled` or `deleted`. The earlier state is kept on the version. |
| Privacy purge | `privacy_purge` tombstones that provider account and refuses the purged version id. `tenant_purge` blocks only that `businessId`. Neither names an operational table. |
| Acknowledgement | Destination receipt remains `canon1:<businessId>:<versionId>:<payloadHash>:<normalizer id>:<normalizer version>`. Transport dedupe remains `deliveryId`. A failed projection returns no receipt. A lost acknowledgement replays the stored receipt. |

## Still refused

Tally rows from the pinned adapter arrive as `nativeId: ledger_1:bill_9` with `parentKey: ledger_1`. The consumer returns `qualified_native_id` and does not acknowledge them. The child id has to be `bill_9`. This contract will not split the prefixed value.

That is the remaining Adapter change. `source_records` uniqueness stays as evidence identity. Connect does not need a canonical table.

## Two levels of deletion

| Level | What it proves |
| --- | --- |
| Prototype | `acceptConnectEvent` holds and `planDeletion`. `persistence` is `prototype`. Lost on process exit. |
| Durable, not installed | `canon.transport_inbox`, `canon.privacy_tombstones`, and `canon.commit_delivery` in one transaction. A rollback leaves no receipt, so Connect is not acknowledged. A restored row cannot pass a tombstone. |

Native sales, stock, purchase, accounting, and production tables are not in either path.

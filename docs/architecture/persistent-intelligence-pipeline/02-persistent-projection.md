# Persistent projection

`ProjectionWorker` is unchanged in role. `PostgresDestination` in `lib/provider-normalizers/postgres-destination.ts` is the ordinary destination. `MemoryDestination` remains for tests.

The destination loads and saves one business through `canon.load_projection` and `canon.persist_projection` (`lib/canonical/draft-schema/002_worker_commit.sql`). That draft is not in the operational migration chain. `canon.commit_delivery` keeps its 15-argument signature. A second record of the same delivery inserts its version; the inbox row is one per delivery and does not raise when the receipt matches. A different receipt raises `delivery_receipt_conflict`.

## Acknowledgement

The worker acknowledges only after the destination transaction commits, and only when the effect carries a receipt. `source_version_conflict` returns no receipt. A thrown acknowledge is `ack_lost` and stays applied, so a restart retries it. `acknowledge_evidence` returning `missing` is `ack_missing`. It is not a successful delivery. `conflict` is `ack_conflict`.

Held and failed rows are skipped until their retry time. A held foreign or invalid delivery does not stop a later observation inside the scan window. Attempts back off by the square of the attempt count, capped at 60 seconds, and then the row is held rather than acknowledged.

## Lifecycle

Admission uses Agent 2's `deliveryBlocked` and `evidenceGrade`. This worker does not call `acceptConnectEvent` and does not keep a second copy of its rules.

- Revocation is a consent hold. A later consent id on the same account is not blocked and is not labelled `source_native` when the evidence is synthetic.
- Privacy purge deletes subjects for that account whose consent is blank or equal to the purged consent. A later consent remains. Tombstones name the removed source versions with a null provider, so a new consent can still commit and a replay of a purged version raises `purged_data_cannot_be_restored`.
- Tenant purge removes the business projection and blocks later evidence.
- Deletion matches provider, account, dataset, scope, parent, object type, and native id. An older or undated deletion does not replace a newer dated source state.
- A dateless re-collection may update consent from its observed time. It does not override a dated source time.
- The newest normalizer pointer is the only current pointer. An ambiguous newest pointer does not fall through to an older normalizer.
- A missing business id fails closed before any receipt replay.

Synthetic evidence that would have been `source_native` is stored as `file_import` with `evidence_synthetic` and `evidence_origin`. Merchant mode refuses it. `synthetic_isolated` refuses provider-origin evidence.

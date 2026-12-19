# 06 — Downstream delivery

Agent 2 defines what a normalized order or payment means. This side defines how an observation becomes available and how a failure is recovered. There is no distributed transaction between Connect and the operational database.

## Outbox

`research.evidence_outbox` is appended by triggers:

- after each `record_observations` insert (`observation`)
- after `source_records.source_state` becomes `deleted` or `cancelled` (`deletion`, with that source state)
- from `revoke_merchant_consent` (`revocation`)
- from `apply_retention` before the tenant delete (`tenant_purge`, with `businessId` already copied)
- from `apply_consent_retention` (`privacy_purge` for that consent and account)

`dedupe_key` is `deliveryId`. Observation keys use the observation id. Cancellation and deletion of the same record use different keys (`deletion:<record>:cancelled` and `deletion:<record>:deleted`). The envelope does not include the provider payload. `connect_projection` fetches that payload with `evidence_source`.

Contract version on the envelope is `1.2`. It is recorded, not frozen. See `01-contracts.md`.

## Inbox

`connect_projection` calls `pending_evidence(limit)`, `acknowledge_evidence(id, receipt)`, and `evidence_source(observation_id, business_id)`.

`ackDecision`: missing, first ack, same receipt replay, different receipt conflict. The SQL function returns those words. A consumer that loses an acknowledgement and retries the same receipt gets `replay` and must not apply the event twice. A consumer that crashes after apply and before ack will see the event again: processing has to be idempotent on the destination receipt, which is not the transport `deliveryId`.

`evidence_source` returns `payloadHash` as the stored original hash and `payloadIntegrity` as `original` or `redacted`. The redacted body is the masked payload, not the bytes that were hashed. The business id argument is the caller's independently authenticated business. It must match `tenants.operational_business_id`.

Events can arrive out of order. Consumers order by `sourceUpdatedAt`, then `versionNo`, then `observedAt`. They do not order by version UUID or outbox id. `outOfOrder` is copied from the version.

Pending observations are omitted once consent no longer allows them. Revocation sets `suppressed_at` on those rows as well. A request already sent to a provider cannot be recalled.

Partial failure leaves `delivered_at` null. The next poll retries. Unknown contract versions should be left unacked and reported, not guessed. Agent 2's current consumer does not apply `privacy_purge`.

## Credentials

The projection login is `connect_projection`. It cannot read `credential_ciphertext`, claim runs, or use the Supabase service role. Operational writes, if Agent 2 adds them, go through that role's own narrow functions in the operational database, using ids from the envelope.

Deletion and revocation events are the propagation path. Connect does not delete operational rows from here.

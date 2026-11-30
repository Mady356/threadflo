# 06 — Downstream delivery

Agent 2 defines what a normalized order or payment means. This side defines how an observation becomes available and how a failure is recovered. There is no distributed transaction between Connect and the operational database.

## Outbox

`research.evidence_outbox` is appended by triggers:

- after each `record_observations` insert (`observation`)
- after `source_records.source_state` becomes `deleted` or `cancelled` (`deletion`)
- from `revoke_merchant_consent` (`revocation`)
- from `apply_retention` before the tenant delete (`tenant_purge`)

`dedupe_key` is unique. Observation keys use the observation id, so a repeated observation of an unchanged version is a separate delivery. The envelope does not include the provider payload.

## Inbox

`connect_projection` calls `pending_evidence(limit)` and `acknowledge_evidence(id, receipt)`.

`ackDecision`: missing, first ack, same receipt replay, different receipt conflict. The SQL function returns those words. A consumer that loses an acknowledgement and retries the same receipt gets `replay` and must not apply the event twice. A consumer that crashes after apply and before ack will see the event again: processing has to be idempotent on `(event, observationId or dedupe key)`.

Events can arrive out of order. Consumers order by `versionId` and `observedAt` inside a native id, not by outbox id alone. `outOfOrder` is copied from the version.

Partial failure leaves `delivered_at` null. The next poll retries. Version compatibility is `schemaVersion: "1.1"`. Unknown versions should be left unacked and reported, not guessed.

## Credentials

The projection login is `connect_projection`. It cannot read `credential_ciphertext`, claim runs, or use the Supabase service role. Operational writes, if Agent 2 adds them, go through that role's own narrow functions in the operational database, using ids from the envelope.

Deletion and revocation events are the propagation path. Connect does not delete operational rows from here.

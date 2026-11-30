# Canonical projection implementation

Code: `lib/provider-normalizers/projection-worker.ts`. This branch owns the worker. Agent 2 owns the schema and destination semantics, and Agent 1 owns transport. The worker is an isolated, fixture-backed implementation against the published interfaces. It does not touch the operational database, and the draft canon DDL has not been installed anywhere.

## Interfaces

```ts
interface ConnectTransport {                         // Agent 1's connect_projection functions
  pendingEvidence(limit): Promise<EvidenceEnvelope[]>;           // research.pending_evidence
  acknowledgeEvidence(deliveryId, receipt): Promise<"missing"|"ack"|"replay"|"conflict">; // research.acknowledge_evidence
  evidenceSource(observationId): Promise<EvidenceSourceRow|null>; // research.evidence_source
}
class MemoryDestination { state: DestinationState; transaction(work) }   // swap-on-success
class ProjectionWorker { runBatch(limit, signal?); drain(limit, signal?) }
currentRecords(state, pinVersion?)  allVersions(state)  ambiguousSubjects(state)
```

`EvidenceSourceRow` mirrors the JSON `research.evidence_source` builds in `019_connect_enforcement.sql`. The Postgres transport is a thin adapter over those three functions, using the `connect_projection` role. It is not written yet, because there is no approved destination to pair it with (see [10](10-remaining-work.md)).

## Per-delivery algorithm

1. **Inbox check.** If the delivery is already `applied` or `acknowledged`, re-acknowledge the stored receipt and do not apply again. If it is `held`, skip it.
2. **Envelope.** Run Agent 1's `validateEvidenceEnvelope`. Require contract `1.2`. Refuse a different business. Unknown versions and invalid envelopes are held and left unacknowledged.
3. **Control events.** `revocation` quarantines (provider, account). `privacy_purge` deletes that account's subjects and issues. `tenant_purge` deletes everything and quarantines `*`.
4. **Admission.** Run Agent 2's `connectGaps`. A **merchant** destination also requires `evidenceGrade` and refuses synthetic evidence (`synthetic_not_merchant_evidence`), exactly like `acceptConnectEvent`. A **synthetic_isolated** destination refuses anything that is not synthetic. Quarantined accounts return `revocation_already_applied`.
5. **Deletion events.** `cancelled` marks every subject restated from that source record. `deleted` runs Agent 2's `planDeletion`, refuses if it names an operational mutation, and tombstones (removes the records, keeps the identity row).
6. **Payload.** Call `evidence_source(observationId)`. Refuse if its payload hash, object type or native id disagree with the envelope. `consent_revoked` holds the delivery (`consent_revoked_while_queued`, no retry), as `planProjectionRecovery` says.
7. **Normalize** with the resolved normalizer (default registry, or an explicit set for rebuilds).
8. **One transaction.** For each record: identity material via `identityKeyMaterial`, get or create the subject, then call Agent 2's `applyObservation` with the receipt fields `(business, sourceVersionId, normalizerId, normalizerVersion, recordHash)`. Store the record only on `version_stored`. Record `source_version_conflict` as an issue. Store new issues. Write the inbox entry as `applied` with the canonical receipt `canon1:<business>:<version>:<payloadHash>:<normalizer>:<version>`.
9. **Acknowledge** only after the commit. A lost acknowledgement (`ack_lost`) leaves the entry `applied`; the next poll re-acknowledges the same receipt (`ack` or `replay`).

`recordHash` excludes run-time stamps and the evidence pointer. So the same facts from a new source version agree rather than compete, and the same version re-observed is `freshness_only`.

## Required behaviour and where it is shown

| Requirement | Mechanism | Acceptance check |
| --- | --- | --- |
| At-least-once delivery | Pending until acked; inbox keyed by `deliveryId` | 3, 6 |
| Durable transport inbox | `DestinationState.inbox`, committed with the data (shortcut: in memory) | 3, 6 |
| Idempotent normalization | Deterministic normalizers + content hash | normalizer test "deterministic"; 7 |
| Atomic destination writes | `MemoryDestination.transaction` builds the next state and swaps it in on success | 3 (crash after apply) |
| Ack only after application | `acknowledge` runs after `commit` | 3 (lost ack, crash) |
| Repeated observations | `applyObservation` → `freshness_only` | 7, 7b |
| Multiple identities per normalizer | One order → order + lines + refunds | 4 |
| Out-of-order updates | Agent 2's `selectCurrent` on `sourceUpdatedAt` | out-of-order |
| Normalizer upgrades | Separate `normalizerId@version` pointer; `currentRecords` takes the newest unless pinned | normalizer upgrade |
| Replay and recovery | `ConnectSimulator.redeliver`; inbox re-ack | 7b, normalizer upgrade |
| Cancellation | `AbortSignal` between deliveries; source `cancelled` events | `runBatch` `stoppedBy: cancelled`; 9a |
| Revocation | Quarantine plus Connect suppression | 9b |
| Consent-specific purge | `privacy_purge` (Agent 2's consumer does not apply it yet; this worker does) | 9c |
| Tenant-wide purge | `tenant_purge` | 9d |

## Isolation and permissions

- Raw evidence stays in Connect. The destination stores normalized records only. The acceptance test serialises the destination and finds no description HTML, token, UTR or image URL.
- The worker needs only Agent 1's `connect_projection` functions. No table grant, no credential column, no service role.
- The persistent destination should be a dedicated role that can only call canon upsert functions, which Agent 2 will define. It must not get operational service-role access.

## Not done here, by instruction

- Installing `lib/canonical/draft-schema/001_canon_draft.sql` into the operational migration chain.
- A Postgres destination. This waits for the joint Connect/canonical acceptance and founder approval.
- Running against any hosted project.

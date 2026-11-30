# Contracts for Agents 3, 4, 5 and 6

Canonical contract `1.1.0`. Connect envelope `1.2`. Import `lib/canonical`. Do not import Supabase, the sales workspace, or an inventory writer. The draft SQL stays in `lib/canonical/draft-schema/` until the founder installs it.

## Ready now

| Agent | Use | Do not |
| --- | --- | --- |
| 3, product and inventory | `trackingModeForLegacyKind`, `transitionTrackingMode`, `linkCatalogueEntry`, quantity kinds in `measures.ts` | Create units from a catalogue link. Infer a batch from a legacy lot. |
| 4, intelligence | The measure functions. Keep `partial` and `insufficient_evidence` labels. | Treat a gateway settlement as a bank receipt. Subtract ad spend inside contribution margin. |
| 5, normalizers and projection worker | `validateNormalizedRecord`. `acceptConnectEvent` for a Connect 1.2 envelope. `applyObservation` for current state. `evidence_source` on the Connect side for the payload. | Acknowledge a refused envelope. Key current state by normalizer alone. Order by version UUID or delivery id. Write `sales_visits`, `inventory_units`, purchase, accounting, or production tables. |
| 6, vision and merchant review | Attribute schema ids as data. Candidate and conflicting links as a review queue. | Train a model. Verify a probabilistic link. Auto-adopt a match. |

## Before persistent projection

Agent 5 can implement the worker against the in-memory contract now. Installing it requires all of the following:

1. Founder approval to copy `001_canon_draft.sql` into the operational migration chain.
2. The worker calls `canon.commit_delivery` and updates `canon.projection_current` in that same transaction, using `selectCurrent`. Connect `acknowledge_evidence` runs after commit.
3. `canon_projection` is the only writer. `canon_report_reader` reads `canon.current_subjects` and the report tables. There is no service-role grant.
4. A Tally normalizer receives `parentKey` and a child `nativeId` that does not start with `parentKey:`. Prefixed ids stay unacknowledged.
5. Synthetic envelopes stay out of merchant projection.
6. Privacy purge and tenant purge go through `canon.privacy_tombstones`. They do not delete operational ledgers.

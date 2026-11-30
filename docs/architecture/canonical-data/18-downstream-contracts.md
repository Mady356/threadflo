# Contracts for Agents 3, 4, 5 and 6

Canonical contract `1.1.0`. Connect envelope `1.2`. Import `lib/canonical`. Do not import Supabase, the sales workspace, or an inventory writer. The draft SQL stays in `lib/canonical/draft-schema/` until the founder installs it.

## Ready now

| Agent | Use | Do not |
| --- | --- | --- |
| 3, product and inventory | `trackingModeForLegacyKind`, `transitionTrackingMode`, `linkCatalogueEntry`, quantity kinds in `measures.ts` | Create units from a catalogue link. Infer a batch from a legacy lot. |
| 4, intelligence | The measure functions. Keep `partial` and `insufficient_evidence` labels. | Treat a gateway settlement as a bank receipt. Subtract ad spend inside contribution margin. |
| 5, normalizers and projection worker | `validateNormalizedRecord`. `acceptConnectEvent` for a Connect 1.2 envelope. `applyObservation` for current state. `evidence_source` on the Connect side for the payload. | Acknowledge a refused envelope. Key current state by normalizer alone. Order by version UUID or delivery id. Write `sales_visits`, `inventory_units`, purchase, accounting, or production tables. |
| 6, vision and merchant review | Attribute schema ids as data. Candidate and conflicting links as a review queue. | Train a model. Verify a probabilistic link. Auto-adopt a match. |

## Persistent projection

The durable transaction is `canon.project_delivery(jsonb)`. `canon.commit_delivery` only raises. The calling contract, receipt rules, and privacy behavior are in `docs/architecture/canonical-persistence/`.

Agent 5 implements the worker against that function. This repository does not add a second worker. The SQL stays out of `supabase/migrations` until the founder approves installation. A prefixed Tally native id is still refused. Synthetic deliveries are refused and have no canon schema.

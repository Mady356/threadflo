# Persistent intelligence pipeline

Local journey from collected fixture evidence to business reports. The collector, Connect contract, and canonical normalizers are the ones already on `integration/threadflo-pilot-foundation`. This work adds the database transport, the persistent projection destination, and the report corrections required before an assisted pilot.

Nothing here talks to a live provider, applies a hosted migration, deploys, or writes to a merchant store. Fixture rows are labelled synthetic. A merchant destination refuses them.

## What runs

1. The existing research collector writes provider-shaped fixtures through the injected transports.
2. Connect migration 020 enqueues contract 1.2 evidence.
3. `PostgresConnectTransport` reads `research.pending_evidence`, `research.evidence_source`, and `research.acknowledge_evidence` only.
4. `ProjectionWorker` normalizes and commits through `PostgresDestination`.
5. `canon.project_delivery` writes the inbox, versions, current pointers, and tombstones in one transaction.
6. `readMerchantReports` reads the relational projection with `canon.read_projection` and builds the typed reports.

`MemoryDestination` and `ConnectSimulator` stay for unit tests. The acceptance in `scripts/provider-normalizers/persistent-acceptance.mts` does not use them.

## What is not in this assignment

Delhivery, Tally, Meta, Zoho, and general file import. Merchant screens. Changes to Agent 2's `acceptConnectEvent`. Installing the canon draft into the operational migration chain.

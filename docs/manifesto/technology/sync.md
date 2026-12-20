---
id: technology:sync
name: Data sync
part: Technologies
parent: infra:threadflo
status: draft
revision: dfe588aed15b020d245ee20e6437a6be89a97bd63d4781163f6c519159f8cf4a
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Keep records consistent when external systems or the network are unavailable.

## Who it serves

Shop owners and their staff. This item is in Technologies: what Threadflo built and runs underneath. No more specific audience is written yet.

## Done means

1. D1: An imported record does not change native stock twice.
2. D2: A missing integration does not block local work.

## How to check

Replay a Shopify update twice, then disconnect it and check local sales.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): Pull requests on 12 December 2026: #123 Draft, #65 Merged, #100 Draft.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): partial. Gap recorded: Replays run against fixtures. No replay against a connected shop or accounting company is recorded.

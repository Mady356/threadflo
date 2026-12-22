---
id: technology:sync
name: Data sync
part: Technologies
parent: infra:threadflo
status: draft
revision: 70bb1811a455d6fc8c376a3e78b1d7e2577e949a34d06457fe09bb7eb8396999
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

Each of these has its own manifesto and is judged there: Channel sync & variant confirmation, Offline notes & reconnect.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): Pull requests checked on 21 December 2026: #123 closed, on main through #136; #65 merged; #100 closed, on main through #136.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): partial. Gap recorded: Replays run against fixtures. No replay against a connected shop or accounting company is recorded.

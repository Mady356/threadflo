---
id: infra:background-workers
name: Leased background workers
part: Technologies
parent: module:observability
status: draft
revision: d35990087a9a128d4b6b74699b61aee5c71240d43639ee0474865d722bb4b0e7
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Resume interrupted jobs without producing duplicate results. Run invoice and garment processing in the background.

## Who it serves

Shop owners and their staff. This item is in Technologies: what Threadflo built and runs underneath. No more specific audience is written yet.

## Done means

1. D1: An interrupted job can resume under a new worker.
2. D2: Only the current worker can record the final result.

## How to check

Interrupt a test worker mid-job and inspect the recovered result.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): Jobs use time-limited ownership records and regular check-ins.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

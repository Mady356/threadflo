---
id: step:production.select-issue
name: Select issues
part: App
parent: workflow:production.job-receive
status: draft
revision: 95f8f74485536f7df9921e30225107b92a16adb0086f458a123314d96d2a12ab
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Link returned work to the correct issue slip, even when multiple jobs come back together. Find the original work slips for one delivery from a worker.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: Two jobs stay traceable after a single receipt.

## How to check

Two jobs stay traceable after a single receipt.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): A delivery can draw on multiple issues. Each issue needs its own traceable balance.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

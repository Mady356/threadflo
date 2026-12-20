---
id: entity:production-job
name: Production job
part: App
parent: module:production
status: draft
revision: a5ee4461e8d8f01c2579945fdab95ce1cd11a97d9dff5574e28b8b2d080d06fc
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Find work that is due and distinguish a worker update from a confirmed receipt. Reopen a job and inspect its work history.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: The job history retains every issue and receipt.
2. D2: Outstanding pieces match the recorded movements.

## How to check

A message saying ten pieces are ready leaves the quantity received unchanged.

Next check recorded in the Living Map: Rebuild one outstanding quantity from the job history.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The repository stores jobs and a sequence of events.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

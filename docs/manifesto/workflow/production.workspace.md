---
id: workflow:production.workspace
name: Production workspace commands
part: App
parent: module:production
status: draft
revision: 3d03a7c7cb17b9b1a705e788c88548308f08d86edffa170bbfc07c7eec75e60e
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

See open work by worker and issue pieces against a clear job. Review jobs, make amendments and track progress.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: An amendment keeps the original issue accessible.
2. D2: A second edit cannot silently overwrite a newer update.

## How to check

Staff can identify exactly which pieces are still with a worker.

Next check recorded in the Living Map: Change an order after issue and compare the original and revised work slips.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The workspace records job changes but lacks failure and retry counts.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): partial. Gap recorded: Workspace commands write production_job_events but emit no ops_events, so failure and retry rates are not measurable here.

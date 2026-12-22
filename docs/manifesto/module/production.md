---
id: module:production
name: Production
part: App
parent: infra:threadflo
status: draft
revision: db0723f061aa304d4c33b8549237747f9c97dde4d32a30097e8b2ae9ffc9b3a5
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Know who holds each piece, what work is due and what came back. Account for the full quantity at every handoff. Issue work to a karigar and follow the pieces back.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: Every piece issued has a job and worker.
2. D2: Receipts, corrections and outstanding quantities reconcile to the issue.

## How to check

Reconcile a partial receipt against the original job. The balance must still show against the right worker.

Next check recorded in the Living Map: Reconcile a correction after receipt and check what the worker and owner each see.

## Out of scope

Each of these has its own manifesto and is judged there: Production Orders, Issue job to karigar, Receive job output, Production workspace commands, Production job, WhatsApp, Karigar planner.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): A synthetic issue and receipt survived the staging update. The graph flags missing failure and retry measurements for workspace actions.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

---
id: workflow:production.job-issue
name: Issue job to karigar
part: App
parent: module:production
status: draft
revision: 4bc0429fc8ac443e76abb386c1b611784fd34c4dffa87e94f1d62b0f8e8b042d
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Give the right material to the right worker and keep a slip showing what left the shop. Send material to a karigar and issue a work slip.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: The slip names the worker and lists the pieces issued.
2. D2: The issued quantity agrees with stock movement.

## How to check

Open the issue slip and verify the worker, quantity and order.

Next check recorded in the Living Map: Reconcile a job slip against the actual pieces sent.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): A synthetic issue and receipt were included in the staging walkthrough. The worker’s physical handover still needs to be matched.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

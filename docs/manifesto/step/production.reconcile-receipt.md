---
id: step:production.reconcile-receipt
name: Check quantities
part: App
parent: workflow:production.job-receive
status: draft
revision: 0894bd603520795c37eb7e1fc9f6911ba67de4580e93bfba17be3e69cfc65664
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Account for finished output, unused material and remaining work before closing the job. Separate returned materials from finished output and work still due.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: A partial return must leave the unfinished quantity against the worker.

## How to check

A partial return must leave the unfinished quantity against the worker.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The receipt flow supports incremental output. Verify the outstanding quantity against the original issue.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

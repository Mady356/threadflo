---
id: infra:ops-events
name: Diagnostic events
part: Technologies
parent: module:observability
status: draft
revision: 6dbe2d6efeca7bdeee3621f5ea4941be868e2b1119cbeec29694b3d781f3d1d2
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Trace a failure without exposing sensitive business details. Keep a record of errors and diagnostic signals.

## Who it serves

Shop owners and their staff. This item is in Technologies: what Threadflo built and runs underneath. No more specific audience is written yet.

## Done means

1. D1: A failed operation can be traced to a useful diagnostic.
2. D2: Recording a diagnostic failure cannot undo a completed transaction.

## How to check

Simulate a logging failure in a fixture and verify that a posted transaction remains intact.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The event system records diagnostics after the business transaction.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

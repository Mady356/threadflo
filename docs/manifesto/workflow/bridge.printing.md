---
id: workflow:bridge.printing
name: Bridge label printing
part: Integrations
parent: module:bridge
status: draft
revision: 870a58b840d4620030c28a7c2525aaf6050df2ee6b64e9eb633c7940ad7663b6
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Send a label to the intended printer and make a failed job recoverable. Send labels to a selected shop printer.

## Who it serves

Shop owners and their staff. This item is in Integrations: someone else's system that can break without a Threadflo change. No more specific audience is written yet.

## Done means

1. D1: A confirmed request identifies the intended printer.
2. D2: An interrupted job can be retried without an extra print.

## How to check

Retry a failed job and account for each printed label.

Next check recorded in the Living Map: Check that a retry cannot produce an accidental duplicate.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): Print jobs record attempts. The staging check had no paired computer for a physical print test.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

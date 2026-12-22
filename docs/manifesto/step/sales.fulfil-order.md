---
id: step:sales.fulfil-order
name: Fulfil the order
part: App
parent: workflow:sales.orders
status: draft
revision: 207ebb9bb6f78bac8afd905e979d66c4c88dac4031d9009bbed574c749f99f62
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Distinguish what is ready, what has been invoiced and what the customer actually received. Take an order through preparation, billing and handover.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: Invoiced pieces awaiting handover must remain visible.

## How to check

Invoiced pieces awaiting handover must remain visible.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): Order fulfilment includes a separate handover action. Check partial billing and handover independently.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

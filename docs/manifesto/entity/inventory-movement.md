---
id: entity:inventory-movement
name: Inventory movement
part: App
parent: module:inventory
status: draft
revision: 96bd454da86b671c5d13a6d634ff9cafe6b24455a5aaf81966f9b446b0937369
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Trace a change in stock to the exact purchase, job, transfer or sale that caused it. Read the movement history for an item.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: Every movement identifies its source and location.
2. D2: Opening stock plus movements equals closing stock.

## How to check

Each movement points to an identifiable source record.

Next check recorded in the Living Map: Trace a returned item back to the original sale and location.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The staging walkthrough reconciled movements with the closing inventory.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

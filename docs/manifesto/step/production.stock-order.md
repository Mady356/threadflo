---
id: step:production.stock-order
name: For stock
part: App
parent: workflow:production.orders
status: draft
revision: 08da049b779a2741d901d5600d7fc0dfdc8615a060393205e551b2b159dd1eab
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Plan the quantity to make for the shop without counting planned pieces as available. Plan a batch of goods to replenish shop stock.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: The available quantity changes only after receipt.

## How to check

The available quantity changes only after receipt.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The direct planner records demand separately from receiving finished goods.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

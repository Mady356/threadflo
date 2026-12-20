---
id: workflow:production.orders
name: Production Orders
part: App
parent: module:production
status: draft
revision: 809607f55c2c17e915a2396847569d72ddf6972cda33771480904fc3e04fa073
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Translate customer demand or a stock requirement into work with a traceable outcome. Plan work against the original demand.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: Each work plan identifies its source demand.
2. D2: Changes preserve already issued work.

## How to check

Trace a made-to-order item back to its Sales Order and forward to receipt.

Next check recorded in the Living Map: Check how revised demand affects work that has already been issued.

## Out of scope

Each of these has its own manifesto and is judged there: For a customer, For stock.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The repository tracks order progress. The November design review includes 11 states for planning work and reopening saved orders.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

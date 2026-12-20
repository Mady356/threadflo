---
id: workflow:inventory.product-search
name: Product search
part: App
parent: module:inventory
status: draft
revision: 93e9ff704b77c5098aab3a7372061ea13df3fae1b5e94924d83e7ab63798002a
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Show the correct size, colour and location for every result. Find a product in the shop’s stock.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: Search distinguishes sizes, colours and locations.
2. D2: The available count agrees with inventory.

## How to check

Search for two variants of the same design and compare each result with movement history.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The staging Sales picker matched the stock count. The standalone search still needs its own check.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

---
id: workflow:masters.item-catalogue
name: Maintain item catalogue
part: App
parent: module:masters
status: draft
revision: 2c5397c03b8fcd41d9834c22762111285a9918efe34817e93e30eb7893b2dfd8
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Identify each design, variant and label consistently across Purchase and Sales. Find and edit products, variants and naming rules.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: Two variants remain distinct after an edit.
2. D2: Earlier transactions still refer to the intended product.

## How to check

Two colourways can be distinguished without duplicating the design.

Next check recorded in the Living Map: Trace one change across Item Master and Purchase.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The catalogue stores edits. Failure and retry counts for those edits are still missing.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): partial. Gap recorded: Catalogue operations are stored in catalogue_operations but emit no ops_events.

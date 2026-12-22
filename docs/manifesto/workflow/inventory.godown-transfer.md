---
id: workflow:inventory.godown-transfer
name: Godown transfer
part: App
parent: module:inventory
status: draft
revision: dcb9bbf6c4355cabf5671b34d5044cf3e73fecf2f20813527efcf5054538dd8c
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Move goods between locations without double counting pieces or losing track of goods in transit. Move goods between the shop and storage locations.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: The origin, destination and quantity are traceable.
2. D2: Goods in transit cannot count as available at two locations.

## How to check

If a destination receives only part of a shipment, staff can identify the balance still in transit.

Next check recorded in the Living Map: Verify dispatch, in-transit and arrival quantities.

## Out of scope

Each of these has its own manifesto and is judged there: Dispatch stock, Receive transfer.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The design set includes dispatch, arrival and exception cases. There is no completed transfer receipt linked to this page yet.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

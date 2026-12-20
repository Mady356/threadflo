---
id: step:production.dispatch-transfer
name: Dispatch stock
part: App
parent: workflow:inventory.godown-transfer
status: draft
revision: 3703e026d79a20c13428f547cb9664d719e6d11cdd12e7e59393c0100c425fc7
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Record which pieces left and where they are going. Move selected pieces into transit between two locations.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: Dispatched goods cannot be sold twice across locations.

## How to check

Dispatched goods cannot be sold twice across locations.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The transfer workspace has separate dispatch and immediate receipt paths.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

---
id: capability:stock-reservations
name: Stock reservations
part: App
parent: module:sales
status: draft
revision: 2412d1333822b58c4048f9104bb88f5f32cb2e5c65d91e38e2f3f7b3abb785c1
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Keep reserved quantities out of the available count until fulfilment or release. Hold items promised to a customer.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: Reserving one piece reduces the sellable quantity by one.
2. D2: Cancelling releases it once.

## How to check

Reserve a piece, cancel the order and verify the available count returns to its starting value.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): Reservations come from scoped sales records.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

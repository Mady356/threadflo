---
id: step:purchase.return-unavailable
name: Unavailable pieces
part: App
parent: workflow:purchase.return
status: draft
revision: 15bcfa9d3fe74ecc2c51818cf1339a2b44839061adc2cdfe182f52f82ff2f905
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Prevent an unavailable piece from changing stock or the amount owed. Handle an item that is no longer eligible to return.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: Staff can see why the piece is unavailable.
2. D2: Confirmation leaves the stock and account untouched.

## How to check

Move a piece after selection and verify that confirmation detects the change.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The historical review includes an unavailable selected piece.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

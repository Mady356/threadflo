---
id: workflow:purchase.inward
name: Receive stock
part: App
parent: module:purchase
status: draft
revision: 55a415280fa84186e7ac0b2035477faad99106786112c15252d443883e282c31
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Count only the pieces that actually arrived, in the location where staff put them. Record the items that actually arrived, by size and location.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: The invoice keeps its original quantities.
2. D2: The shop can distinguish what arrived from what remains due.

## How to check

For 30 invoiced and 28 received, the other two stay pending. Confirming twice must leave 28 available.

Next check recorded in the Living Map: Reopen a partial delivery, complete it and show that no piece was added twice.

## Out of scope

Each of these has its own manifesto and is judged there: Partial receipt by size.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): A synthetic posted purchase reached inventory. The historical design run separately covered partial receipts.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

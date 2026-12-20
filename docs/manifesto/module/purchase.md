---
id: module:purchase
name: Purchase
part: App
parent: infra:threadflo
status: draft
revision: abf199354d2def88720ab0a580b569aec2ac5522bea46290c81fe1c7bfe11753
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Record what arrived, where the goods went and what the shop owes the supplier after any returns. A supplier invoice becomes a record of what arrived, where it went and what the shop owes. Returns stay linked to that original invoice.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: A posted invoice adds only the goods received.
2. D2: Staff can reopen the original record and inspect any corrections.
3. D3: A return updates both stock and the supplier balance once.

## How to check

An invoice lists 30 pieces. Only 28 arrive. The shop can sell 28, and the missing two stay visible.

Next check recorded in the Living Map: Check the date on a supplier return just after midnight in India, then reconcile the stock and supplier balance.

## Out of scope

Each of these has its own manifesto and is judged there: Capture an invoice, Review a purchase, Receive stock, Purchase Records, Purchase Returns, Purchase Orders, New purchase.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): A synthetic purchase added stock that staff could find in Sales. A later staging check reconciled three pieces and ₹126 due to the supplier.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

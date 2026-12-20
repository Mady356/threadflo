---
id: workflow:purchase.orders
name: Purchase Orders
part: App
parent: module:purchase
status: draft
revision: 5f9e1f69f51720856edc946528877a239fb1a685996162b65fde3e7b33b6ed36
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Know what was ordered, what arrived and what is still due, without changing stock when the order is placed. Before a delivery arrives, staff could record what they asked the supplier to send. Each receipt would reduce the outstanding quantity.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: Agree who can confirm a supplier commitment.
2. D2: Ordering changes no stock.
3. D3: A split delivery leaves the undelivered quantity visible until received or cancelled.

## How to check

Decide whether staff need a supplier commitment before an invoice exists. Walk through ordering 30 pieces, receiving 28 and closing the remaining two.

## Out of scope

Each of these has its own manifesto and is judged there: Create a supplier order, Match a delivery.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): No supplier ordering flow surfaced in the reviewed routes or 595 design states. The supplier invoice flow starts later, when goods arrive.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): proposed. Gap recorded: A dedicated supplier ordering flow is still a proposal.

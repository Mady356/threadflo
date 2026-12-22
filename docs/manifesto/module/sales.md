---
id: module:sales
name: Sales
part: App
parent: infra:threadflo
status: draft
revision: 05f3d51537bbf8c3ae124dfb7a02a035ad39563a223a6cd378edaa08963e9def
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Sell available pieces, keep promises on orders and make every payment or return traceable to the right invoice. Take an order, issue an invoice or bring a sale back.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: Each invoice reconciles with its payment and stock movement.
2. D2: Returns preserve a traceable credit balance.

## How to check

Complete one sale and one exchange. The shop can explain which pieces and how much credit the customer now has.

Next check recorded in the Living Map: Trace one customer order through Production, fulfilment and collection.

## Out of scope

Each of these has its own manifesto and is judged there: Sales Orders, Stock reservations, Post sale, Post sales return, Sale, Wholesale catalogue, Buyer follow-up, Returns & quality insight.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The staging exercise matched the synthetic sale and its return to ₹75 in spendable credit. Sales Orders have separate evidence.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

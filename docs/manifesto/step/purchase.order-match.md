---
id: step:purchase.order-match
name: Match a delivery
part: App
parent: workflow:purchase.orders
status: draft
revision: 110ecf8643fc4cfe032f04854b93546df93a6a2b7ba8889b32bd7f58ba576f81
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Match a receipt against an order and explain any difference. Use the original order to review differences between expected and delivered items.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: A receipt identifies the original supplier order.
2. D2: Staff can explain every remaining or cancelled quantity.

## How to check

Decide how split shipments and cancelled quantities affect the open order.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The partial receipt example starts with an invoice. The link to an earlier order is proposed.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): proposed. Gap recorded: The invoice receipt flow does not establish a link to an earlier order.

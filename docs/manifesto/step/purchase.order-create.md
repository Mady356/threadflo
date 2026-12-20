---
id: step:purchase.order-create
name: Create a supplier order
part: App
parent: workflow:purchase.orders
status: draft
revision: 8f3b11710bd018a545831c4ff78935e67f9226d6cc90159a6236be3a24eca755
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Record the supplier, variants, quantities and promised date without adding stock. Proposed step before receipt.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: An order names the supplier, variants, quantities and promised date.
2. D2: Confirming it has no effect on stock.

## How to check

Decide who can confirm the order and how changes reach the supplier.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The draft requires a supplier commitment. The reviewed branch has purchase entry and invoice records only.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): proposed. Gap recorded: Who can confirm or revise the order is undecided.

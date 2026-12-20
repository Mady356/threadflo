---
id: workflow:sales.orders
name: Sales Orders
part: App
parent: module:sales
status: draft
revision: d850fa7c890be4e1b557235907c8b339c6bd7410b3db6b49c75a748ce44b9d0d
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Track what the customer was promised from order through production, invoicing and handover. Track demand, fulfilment and any work required from Production.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: A customer promise links to reserved stock or planned production.
2. D2: Fulfilment clears the outstanding quantity once.

## How to check

A mixed order keeps its ready pieces and custom work traceable across partial handovers.

Next check recorded in the Living Map: Map one accepted order through to fulfilment and link the evidence to a dedicated goal.

## Out of scope

Each of these has its own manifesto and is judged there: Take the order, Fulfil the order.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The repository contains an order page, API and tests. The 45 design states cover the intended experience. End-to-end fulfilment still needs a walkthrough.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

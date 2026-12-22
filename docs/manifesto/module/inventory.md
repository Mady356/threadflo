---
id: module:inventory
name: Inventory
part: App
parent: infra:threadflo
status: draft
revision: 1f58a5b99d7436d8a6c3fc59a24a6fbfce66c44e6c4801e7a5cbad40d839c58a
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Explain where every piece is, what is available and why stock changed. Find each item and see where the available stock sits.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: The stock history agrees with the Sales picker.
2. D2: Reservations and transfers never count a piece twice.

## How to check

A transfer moves a piece without increasing the total held by the business.

Next check recorded in the Living Map: Trace colour, size and location through a transfer and a return on the same release.

## Out of scope

Each of these has its own manifesto and is judged there: Godown transfer, Product search, Inventory movement, Godowns.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): Three pieces agreed across the stock history, active inventory and Sales picker in the staging exercise.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

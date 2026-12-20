---
id: workflow:sales.sale
name: Post sale
part: App
parent: module:sales
status: draft
revision: cb2a182844815e6ee5d25071c8173759edf88bf413a7aa3b3dbd36c776bd52e0
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Turn the right pieces into a correct invoice with a clear amount paid and balance due. Take payment and issue the customer’s invoice.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: Stock changes only for the confirmed pieces.
2. D2: A retry returns the same invoice without collecting twice.

## How to check

The last available piece can be sold only once.

Next check recorded in the Living Map: Compare a retry with the original invoice and stock movement.

## Out of scope

Each of these has its own manifesto and is judged there: Select pieces, Issue invoice.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): One synthetic sale reduced inventory on staging. Retry behaviour still needs a separate check.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

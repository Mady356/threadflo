---
id: capability:insight.unsold-stock
name: Unsold stock insight
part: Intelligence
parent: workflow:intelligence.insight-evaluation
status: draft
revision: 0b5e022f99175161d8e5dd77712f7bd5d87995a95cc9db4dbe01e2b5fab03957
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Separate genuinely unsold stock from recent arrivals. Identify items held throughout the selected period.

## Who it serves

Shop owners and their staff. This item is in Intelligence: what the business data and outside evidence can explain. No more specific audience is written yet.

## Done means

1. D1: Stock was available for the entire period.
2. D2: A sale during the period removes the item from this list.

## How to check

Compare a new arrival with an older unsold item.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The rule looks for stock held for the full period without a sale.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

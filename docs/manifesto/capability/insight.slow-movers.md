---
id: capability:insight.slow-movers
name: Slow movers insight
part: Intelligence
parent: workflow:intelligence.insight-evaluation
status: draft
revision: c9d634ba9319f94ace34745288d7eb121a81078e2c925f01eef26c83cf9caee6
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Find slow-moving stock without mixing units of measure. Spot products with very little demand.

## Who it serves

Shop owners and their staff. This item is in Intelligence: what the business data and outside evidence can explain. No more specific audience is written yet.

## Done means

1. D1: Apply the stock and sales limits in the same unit.
2. D2: The first sale outside the window is excluded.

## How to check

Test the quantity threshold and the first sale outside the sixty-day window.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The rule looks for at least ten in stock and no more than two sold in sixty days.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

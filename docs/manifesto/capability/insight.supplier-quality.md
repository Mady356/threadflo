---
id: capability:insight.supplier-quality
name: Supplier quality insight
part: Intelligence
parent: workflow:intelligence.insight-evaluation
status: draft
revision: 8338a271092ced3c152a586520d8791e83151116c1fc54ba168b3ff6137ade89
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Compare suppliers only when delivered and affected quantities are known. Consider product quality across supplier deliveries.

## Who it serves

Shop owners and their staff. This item is in Intelligence: what the business data and outside evidence can explain. No more specific audience is written yet.

## Done means

1. D1: Each affected piece links to the correct supplier delivery.
2. D2: Exclude comparisons with an unknown quantity received.

## How to check

Agree which receipts and returns count before evaluating a sample.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The rule is disabled because the comparison quantities have not been validated.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): disabled. Gap recorded: No validated denominators for supplier quality.

---
id: capability:insight.customer-balances
name: Customer balances insight
part: Intelligence
parent: workflow:intelligence.insight-evaluation
status: draft
revision: b45d126b92c46158ad7d5429c5416f656f83a1cfe67d11e28713e90c397b6801
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Explain the amount due using invoices, credits and payments. Find customers who still have an outstanding balance.

## Who it serves

Shop owners and their staff. This item is in Intelligence: what the business data and outside evidence can explain. No more specific audience is written yet.

## Done means

1. D1: Invoices less payments and credits match the remaining amount.
2. D2: A settled customer clears from the list.

## How to check

Settle one test customer’s balance and confirm that the finding clears.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): There is a balance rule in the repository. A settled example still needs review.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

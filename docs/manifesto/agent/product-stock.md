---
id: agent:product-stock
name: Product & Stock
part: Agents
parent: infra:threadflo
status: draft
revision: 7ea59271ae97c93149cf3b8f9cc4f7b76b8bdffb8e8629869bc66f9fafadacbb
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Help the owner decide what to replenish and which slow-moving items need attention. Help staff decide what to buy using verified stock and demand.

## Who it serves

Shop owners and their staff. This item is in Agents: what proposes or acts for a staff member. No more specific audience is written yet.

## Done means

1. D1: Available quantities account for current reservations.
2. D2: A recommendation explains how incoming stock changes the amount to buy.

## How to check

Show stock, demand and uncertainty behind each recommendation, then check the outcome.

Next check recorded in the Living Map: Prove one recommendation with current reservations and incoming supply.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The agent's forecasting, worker and three migrations are on main (#85, #87 and #89 through #136) with local tests. A complete buying recommendation still needs comparison with stock and expected deliveries. The pilot switch is draft #137.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): partial. Gap recorded: Agent-level acceptance is not recorded. The per-business pilot switch (#137) and finance safety tests (#148) are open pull requests.

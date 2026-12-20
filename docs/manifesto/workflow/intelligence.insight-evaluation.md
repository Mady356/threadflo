---
id: workflow:intelligence.insight-evaluation
name: Insight evaluation
part: Intelligence
parent: module:intelligence
status: draft
revision: cd96eeffc9c9e7939728e3a6d8836b4788c2cf53dce301a81239002c4bff6dcd
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Show actionable findings only when the underlying records support them. Look for patterns that deserve the owner’s attention.

## Who it serves

Shop owners and their staff. This item is in Intelligence: what the business data and outside evidence can explain. No more specific audience is written yet.

## Done means

1. D1: Conditions qualify only when a rule is enabled and its inputs are present.
2. D2: A resolved condition clears on re-evaluation.

## How to check

Compare every enabled rule against examples just above and below its threshold.

## Out of scope

Each of these has its own manifesto and is judged there: Insight engagement, Overdue jobs insight, Unsold stock insight, Slow movers insight, Customer balances insight, Supplier quality insight, Return rate insight.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The repository runs enabled rules on a schedule tied to reads. Two rules remain disabled.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

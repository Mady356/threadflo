---
id: capability:insight.jobs-overdue
name: Overdue jobs insight
part: Intelligence
parent: workflow:intelligence.insight-evaluation
status: draft
revision: 5df708f9446dbdd7ab792aaec9b195a7ade78ee6d9fd3ab475398be2de416a07
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Flag only overdue work that a worker still needs to return. Find work still outstanding after the promised date.

## Who it serves

Shop owners and their staff. This item is in Intelligence: what the business data and outside evidence can explain. No more specific audience is written yet.

## Done means

1. D1: A late job with outstanding pieces appears.
2. D2: A fully received job clears.

## How to check

Compare a late partial return with a completed job on the same date.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The rule checks the recorded due date and outstanding output.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

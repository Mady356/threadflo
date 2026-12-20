---
id: workflow:production.job-receive
name: Receive job output
part: App
parent: module:production
status: draft
revision: a8eb74e2e95e1a157030500414da3a5f2e83168a87f15c47482f64ecde398988
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Record the finished pieces and unused material that came back from each job. Record the pieces and materials the worker brings back.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: A partial receipt preserves outstanding work.
2. D2: Finished pieces and unused materials reconcile with the original issue.

## How to check

Distinguish a worker saying the job is ready from staff actually receiving it.

Next check recorded in the Living Map: Verify the issue, receipt and closing balance together.

## Out of scope

Each of these has its own manifesto and is judged there: Select issues, Check quantities.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): Staging included a synthetic receipt. Partial and material-only returns have their own design states.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

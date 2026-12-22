---
id: infra:intelligence-eval
name: Intelligence planner evaluation
part: Technologies
parent: module:observability
status: draft
revision: f0f1b1bf5a969518e073178048e44bcebfbc539165e3bd0e775ccf0f5ecde885
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Catch regressions in supported questions and unsupported requests. Check how the question planner chooses a calculation.

## Who it serves

Shop owners and their staff. This item is in Technologies: what Threadflo built and runs underneath. No more specific audience is written yet.

## Done means

1. D1: Each supported question selects the expected operation.
2. D2: Unsupported requests produce no invented result.

## How to check

Compare plans with expected operations on a held-out set of questions.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The repository includes fixture checks for the planner. Live model accuracy needs different evidence.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

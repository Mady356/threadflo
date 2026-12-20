---
id: module:observability
name: Observability
part: Technologies
parent: infra:threadflo
status: draft
revision: fd0d86c1fb431376de1df10e178b68a3085313908c316c4b3d141e983403167f
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Review errors, signals and support issues. See failures and follow a support report to its source.

## Who it serves

Shop owners and their staff. This item is in Technologies: what Threadflo built and runs underneath. No more specific audience is written yet.

## Done means

1. D1: Support can identify a failed operation.
2. D2: A successful retry remains linked to the failure.

## How to check

Reproduce one failure, link it to a fix and show a successful retry with the same context.

## Out of scope

Each of these has its own manifesto and is judged there: Need help? report, Diagnostic events, Operational commit boundary, Leased background workers, Supabase auth and tenancy, Intelligence planner evaluation, Vision benchmark, Outcome assessments.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): Diagnostics and support paths exist. The graph records gaps in catalogue, job workspace and insight engagement signals.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

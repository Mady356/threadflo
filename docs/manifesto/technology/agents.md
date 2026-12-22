---
id: technology:agents
name: Agent coordination
part: Technologies
parent: infra:threadflo
status: draft
revision: e7e0e44bccc88a129d992a2495e7c16680607c4e0de837c85937c5f171a94657
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Give each agent a clear task and keep its actions inside the approved scope.

## Who it serves

Shop owners and their staff. This item is in Technologies: what Threadflo built and runs underneath. No more specific audience is written yet.

## Done means

1. D1: A duplicate request cannot create a second action.
2. D2: A draft does not approve itself.

## How to check

Trace a single task from the founder request through review and a retry.

## Out of scope

Each of these has its own manifesto and is judged there: Agent network.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): Pull requests checked on 21 December 2026: #101 closed, on main through #136; #116 closed, on main through #136.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): partial. Gap recorded: Founder-approved sessions are recorded. Automatic pickup, retries and handoffs between agents are unverified.

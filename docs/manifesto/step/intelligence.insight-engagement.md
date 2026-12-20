---
id: step:intelligence.insight-engagement
name: Insight engagement
part: Intelligence
parent: workflow:intelligence.insight-evaluation
status: draft
revision: 11d818b540042d39e9b0fb39ffccbadc82d6b58c327a01290ab3d9f7e9c61406
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Distinguish a suggestion someone saw from one they opened or acted on. Follow what happens after a suggestion appears.

## Who it serves

Shop owners and their staff. This item is in Intelligence: what the business data and outside evidence can explain. No more specific audience is written yet.

## Done means

1. D1: Showing a suggestion does not count as opening it.
2. D2: Repeated events for the same action are counted once.

## How to check

Show, open and dismiss one suggestion and reconcile all three events.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): Dismissal and snoozing are recorded. The cards still need to report display and open events.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): partial. Gap recorded: The server records dismiss and snooze. Display and open need the insight cards to post action insight-engagement, which is not wired yet.

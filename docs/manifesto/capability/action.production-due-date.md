---
id: capability:action.production-due-date
name: Production due-date change
part: Intelligence
parent: entity:proposal
status: draft
revision: ac24cacd7d597fefb14938dfdfe66b14d24e56d148bd30951f224ce6b5e11cdc
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Update the intended job once after an authorised decision. Review a proposed revision to a job’s due date.

## Who it serves

Shop owners and their staff. This item is in Intelligence: what the business data and outside evidence can explain. No more specific audience is written yet.

## Done means

1. D1: Staff can review the old and new due dates.
2. D2: The history shows one authorised change after a retry.

## How to check

Compare the original job, revised date and audit record after a retry.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The change uses the Production revision command and its retry protection.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

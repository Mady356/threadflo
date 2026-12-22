---
id: agent:order-operations
name: Order Operations
part: Agents
parent: infra:threadflo
status: draft
revision: fbd1db40948b68338712376ebf2d2e4b126999829e78a7f72267fa61c18ec85d
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Follow an accepted order through dispatch, delivery and any exception that still needs attention. Help staff identify and resolve an order exception.

## Who it serves

Shop owners and their staff. This item is in Agents: what proposes or acts for a staff member. No more specific audience is written yet.

## Done means

1. D1: A flagged order explains what changed and links to the right record.
2. D2: Staff can resolve the issue and see the alert clear.

## How to check

A printed courier label never counts as proof that a parcel was handed over.

Next check recorded in the Living Map: Trace one hosted exception from the source order to its resolution.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The agent's profile, server code and three migrations are on main (#90 through #136) with local tests. A hosted order exception has not been verified. The pilot switch is draft #137.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): partial. Gap recorded: A hosted order exception has not been verified. The pilot switch (#137), finance safety tests (#148) and RTO risk and alteration tracking (#158) are open pull requests.

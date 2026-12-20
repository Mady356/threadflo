---
id: agent:cash-reconciliation
name: Cash & Reconciliation
part: Agents
parent: infra:threadflo
status: draft
revision: 6347829df8c7f229b10916f9b720654b61972ff0e991f13263d36ec40a10067d
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Match what the business should receive or refund against what actually happened. Follow collections, settlement differences and unresolved amounts.

## Who it serves

Shop owners and their staff. This item is in Agents: what proposes or acts for a staff member. No more specific audience is written yet.

## Done means

1. D1: A discrepancy identifies its settlement and amount.
2. D2: Outstanding amounts reconcile with the source statement.

## How to check

A refund without evidence of payment stays open.

Next check recorded in the Living Map: Review one settlement difference against a labelled statement.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The reviewed branch includes a reconciliation endpoint and tests. A documented settlement difference still needs a walkthrough.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): partial. Gap recorded: A labelled statement still needs to be reconciled against a real discrepancy.

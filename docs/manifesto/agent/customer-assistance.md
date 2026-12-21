---
id: agent:customer-assistance
name: Customer Assistance
part: Agents
parent: infra:threadflo
status: draft
revision: 477109d09f73e3be4c2088663cae83b97364708bd923457557b1e9c4eb49b82a
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Help a staff member answer a customer from verified product or order information. Help staff answer a customer with evidence from the right product or order.

## Who it serves

Shop owners and their staff. This item is in Agents: what proposes or acts for a staff member. No more specific audience is written yet.

## Done means

1. D1: An answer refers to the correct product or order.
2. D2: When evidence is missing, staff see what they still need to check.

## How to check

The suggested reply distinguishes a confirmed handover date from an estimate. Staff choose what to send.

Next check recorded in the Living Map: Compare a staff answer with the underlying order, product and stock records.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): Customer replies from reviewed product evidence are on main (#79 through #136) with local tests. A staff answer still needs a trace back to the product record. Help with one pasted message is draft #144.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): partial. Gap recorded: Agent-level acceptance is not recorded. Help with one pasted customer message is an open pull request (#144).

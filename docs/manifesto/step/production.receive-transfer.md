---
id: step:production.receive-transfer
name: Receive transfer
part: App
parent: workflow:inventory.godown-transfer
status: draft
revision: b2aa558e20daeaf4ace578132aa77584bd112be91e578f177497e7b651ebb03c
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Record what arrived and keep shortages visible for follow-up. Accept goods at the destination or record a shortage.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: A partial transfer retains a traceable outstanding quantity.

## How to check

A partial transfer retains a traceable outstanding quantity.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The arrival screen records selected pieces. A complete transfer must account for any earlier partial receipts.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

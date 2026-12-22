---
id: entity:accounting-sync-event
name: Accounting sync event
part: App
parent: module:accounting
status: draft
revision: 0f7d2598e3a77a2d6addaa24a7bd45f916ac6866d50c27ae3f0608b0fbaa65fe
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Explain whether the document reached its intended company. Inspect the delivery attempts for one accounting document.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: The history shows each attempt and its result.
2. D2: Confirmed delivery has an acknowledgement for the correct document.

## How to check

Compare an attempted delivery with its external acknowledgement.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): Delivery attempts are stored separately from source transactions.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

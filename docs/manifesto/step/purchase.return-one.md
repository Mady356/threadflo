---
id: step:purchase.return-one
name: Return one piece
part: App
parent: workflow:purchase.return
status: draft
revision: 77d8020359c420088ec16d04c3516a9a9982775958eb5af84c98ffd824258a65
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Reduce stock by one only after staff confirm the return. Select one eligible piece and check the resulting return document.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: Staff see the source invoice and amount before confirming.
2. D2: A retry leaves exactly one return and one stock movement.

## How to check

Replay the confirmation after an interruption and verify one movement and one supplier adjustment.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The November evidence includes selection, review and a recorded return.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

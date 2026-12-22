---
id: step:purchase.return-confirm
name: Confirm return
part: App
parent: workflow:purchase.return
status: draft
revision: d5360b8b001b6ab2ff1b1a20a56c04541b859762aebb572090d75668ee9c8a81
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Show the exact stock and balance change before saving the return. Check the amount and quantities before committing a supplier return.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: Verify that retrying the confirmation cannot deduct the same pieces again.

## How to check

Verify that retrying the confirmation cannot deduct the same pieces again.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The return form submits against an original purchase. Verify the dated document and final balances on the target release.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

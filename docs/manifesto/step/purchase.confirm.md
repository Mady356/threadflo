---
id: step:purchase.confirm
name: Confirm purchase
part: App
parent: workflow:purchase.new
status: draft
revision: 2c500e4fe6389387a9689f941b5ab10c5439dbae5a8255366a54c5a07d0481be
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Save the purchase once and keep the original invoice available for corrections and returns. Save the reviewed purchase and reopen its record.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: Reopen the saved purchase and match the supplier balance and the change in available stock.

## How to check

Reopen the saved purchase and match the supplier balance and the change in available stock.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The posting operation commits stock and the purchase record together. A visible success message alone cannot prove the balances agree.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

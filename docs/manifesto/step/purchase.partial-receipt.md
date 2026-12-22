---
id: step:purchase.partial-receipt
name: Partial receipt by size
part: App
parent: workflow:purchase.inward
status: draft
revision: 1ce555ec805a1a9db2836cdfad2eb45f453cd3b996c76b0e23147a25de337b6d
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Keep the original 30 on the invoice, add only 28 to stock and account for the final two exactly once. An invoice lists 30 pieces. Staff receive 28 and leave two size L pieces outstanding.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: The invoice retains all 30 pieces.
2. D2: Only 28 enter stock at first. Two size L pieces remain due.
3. D3: Receiving the balance twice still leaves 30 pieces in stock.

## How to check

Receive the last two after reopening the purchase. Retry the confirmation and check for duplicate movements.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The November review recorded 28 received and two pending. Later receipt of the balance needs separate evidence.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

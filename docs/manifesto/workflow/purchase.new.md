---
id: workflow:purchase.new
name: New purchase
part: App
parent: module:purchase
status: draft
revision: 464355b18f1ef9d93be55b7e7f143ac010d67dd00134cdda44e494d32c936f1c
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Turn a supplier invoice into an accurate record of the goods received, even when the delivery is incomplete. Start with a supplier invoice or enter the goods by hand, then review and record the receipt.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: Compare the original invoice, the actual quantities received and the stock visible in Sales.

## How to check

Compare the original invoice, the actual quantities received and the stock visible in Sales.

## Out of scope

Each of these has its own manifesto and is judged there: Confirm purchase.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The purchase entry screen has capture and review paths. A complete receipt still needs a stock and supplier balance check.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

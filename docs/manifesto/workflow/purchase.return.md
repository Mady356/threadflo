---
id: workflow:purchase.return
name: Purchase Returns
part: App
parent: module:purchase
status: draft
revision: da0d01074c4e7288a51d7d755dbfc4d81a30a73108b35378301ed13dce3b0bbb
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Send eligible goods back against their original invoice and update the stock and supplier balance once. Choose the original invoice, select eligible goods and review the amount before confirming a return.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: The original invoice and eligible quantities are clear.
2. D2: Confirmation records the shop’s local business date.
3. D3: Stock, the return document and the supplier balance agree after a retry.

## How to check

Return one piece from each of two locations. The original invoice shows both pieces and each location loses one.

Next check recorded in the Living Map: Repeat a supplier return just after midnight on the intended release. Check the invoice, stock and supplier account together.

## Out of scope

Each of these has its own manifesto and is judged there: Find the original invoice, Return one piece, Return from two locations, Unavailable pieces, Link a supplier credit note, Choose pieces, Confirm return.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The #114 database calendar checks passed. The form on #124 still defaults to the device calendar. In a local check, a UTC device showed the previous date at 00:15 IST.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

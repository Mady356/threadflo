---
id: step:purchase.return-credit
name: Link a supplier credit note
part: App
parent: workflow:purchase.return
status: draft
revision: e98790e09861eaeafe71936eb137a2caa1d7d4a6954b7cba207e10e233237ce6
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Preserve the source of the credit without creating an extra stock movement. Attach the supplier document to the recorded return.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: The supplier document reopens from the return.
2. D2: Attaching it again creates no additional financial or stock entry.

## How to check

Verify that attaching the credit note twice cannot create a second financial adjustment.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The design includes a contextual sheet, attachment and linked document.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

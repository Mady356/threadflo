---
id: step:purchase.return-two-locations
name: Return from two locations
part: App
parent: workflow:purchase.return
status: draft
revision: f87f15a154748f769fbac0d906bbbda95983d4339fa2ff460545759dd7392b24
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Show both locations and the correct total before staff commit the return. One piece is in Main Godown and one in the Showroom. Both belong to the same original purchase.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: The review shows one piece from Main Godown and one from the Showroom.
2. D2: The example totals ₹1,050 including ₹50 tax.
3. D3: Each location loses one piece, even if confirmation is retried.

## How to check

Check both locations, the original document and ₹1,050 in the supplier account after a retry.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The historical example shows ₹1,000 of goods and ₹50 tax. Two pieces should leave stock only on confirmation.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

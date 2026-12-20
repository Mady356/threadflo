---
id: step:masters.business
name: Business details
part: App
parent: workflow:masters.settings
status: draft
revision: dedd5b9dc7a256d07b890e9ca22c61dbd2fe78194962f23ff6f717cc2c3f9466
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Update the correct business without affecting another location or company. Review or edit details of the selected business.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: Saved fields survive refresh.
2. D2: Cancelling an edit preserves the original record.

## How to check

Edit one synthetic business and compare its details with a second business after refreshing.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The business details screen reads and saves a selected entity through the workspace API.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

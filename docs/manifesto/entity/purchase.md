---
id: entity:purchase
name: Purchase Records
part: App
parent: module:purchase
status: draft
revision: 4b9006027ac357d5251640eb6c6b3a9d388c436eba2aaec3becd2e58fa17308e
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Find a supplier invoice, its receipts and any related returns. Reopen invoices, trace corrections and find supplier credit notes.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: The original and corrected values remain legible.
2. D2: The record links to each return and credit note.

## How to check

The recorded purchase remains available after a return.

Next check recorded in the Living Map: Open a previously corrected invoice through both paths and confirm the same return and balance.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The register lives in More. Its purchase detail also belongs in the Purchase story.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

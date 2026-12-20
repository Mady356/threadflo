---
id: step:invoice.processing
name: Read invoice fields
part: App
parent: workflow:purchase.invoice-capture
status: draft
revision: b9e7ed75c89fe3c6b0b71d27453ca192ea4947814439ddd0e56bb80081c58757
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Read each supplier line and flag uncertain details for review. Extract items and amounts from a document that staff can revisit.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: Every amount can be checked against the image.
2. D2: A failed read keeps the original file available.

## How to check

Compare a difficult invoice with the extracted quantities and prices.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The extraction pipeline records its provider and version. Field accuracy still needs comparison with the original document.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

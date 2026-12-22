---
id: model:invoice-extraction
name: Invoice extraction
part: Technologies
parent: infra:threadflo
status: draft
revision: 5930b8aa844e2d60ec609bf5c0f7da1d1ba3dc04765b6a9755fd74e9d0c2d10e
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Turn a supplier invoice into editable lines while keeping the original image available for review. Read the supplier, amounts and items from an uploaded document.

## Who it serves

Shop owners and their staff. This item is in Technologies: what Threadflo built and runs underneath. No more specific audience is written yet.

## Done means

1. D1: Supplier, quantity, tax and total match a reviewed source document.
2. D2: Uncertain fields stay visible until a person reviews them.

## How to check

A hard-to-read quantity remains editable before stock is posted.

Next check recorded in the Living Map: Compare extracted quantities, taxes and totals against manually checked invoices from multiple suppliers.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): Each result records its provider, model, schema and prompt version. Accuracy on difficult invoices still needs a labelled comparison.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

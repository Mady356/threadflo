---
id: step:purchase.return-source
name: Find the original invoice
part: App
parent: workflow:purchase.return
status: draft
revision: 720b3f1af8d9693d1e3b73dd81f9f409b66c35347f76cbda536caefe6c57f93f
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Identify the original purchase and show only goods that can still be returned. Scan a barcode or search recorded purchases.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: A shared barcode opens a choice of invoices.
2. D2: Cancelling changes no quantities.

## How to check

Scan an item code shared by two invoices. Staff must choose the original invoice before continuing.

Next check recorded in the Living Map: Use a barcode shared by two invoices, cancel the selection and confirm that stock is unchanged.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): Supplier and invoice searches worked in a fixture. A scan of the code shared by both invoices returned no choices.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

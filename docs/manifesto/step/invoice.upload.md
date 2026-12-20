---
id: step:invoice.upload
name: Add an invoice
part: App
parent: workflow:purchase.invoice-capture
status: draft
revision: 85f10664b8c11f6f6e3b0ab4366a85cb9a591914539a0faeda2abe49b023fadb
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Let staff scan, upload or enter a supplier invoice, then check what Threadflo read. Add a photo or file to the supplier invoice.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: Staff can reopen all pages in their original order.
2. D2: A failed upload can resume without creating two copies.

## How to check

If a scan is interrupted, staff can still enter the invoice without losing the photo.

Next check recorded in the Living Map: Retry a failed upload without duplicating the invoice.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The November review includes upload and recovery screens. A live network interruption still needs a check.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

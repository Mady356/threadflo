---
id: workflow:purchase.invoice-capture
name: Capture an invoice
part: App
parent: module:purchase
status: draft
revision: 1251eb2bbaa5a773a5eccd7812b5fb3fd9425a5f0df6f67f83d63ccc08b4ebe2
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Keep the original invoice available and let staff correct every uncertain field before posting. Photograph or upload a supplier invoice and review what the system reads.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: Reopen the original document after a failed upload.
2. D2: Review low-confidence quantities before anything posts.

## How to check

Try a multi-page invoice with one unreadable line and recover from an interruption.

## Out of scope

Each of these has its own manifesto and is judged there: Add an invoice, Read invoice fields, Review the invoice.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The November review included upload recovery and interruptions. Live provider quality requires a separate check.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

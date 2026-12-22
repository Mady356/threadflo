---
id: workflow:purchase.review
name: Review a purchase
part: App
parent: module:purchase
status: draft
revision: a5c5b89f9826cd27f6affa2445d52717d7f37b799e6dccb1d17bd0319b520cd9
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Match the supplier, items, sizes, quantities and prices before anything changes in stock. Match the supplier and items, check quantities and correct taxes.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: A duplicate invoice is visible before posting.
2. D2: Corrections to size, quantity and tax survive a round trip through review.

## How to check

Split a line into sizes and check that the total still agrees with the invoice.

Next check recorded in the Living Map: Verify the duplicate warning against a previously posted invoice and preserve the draft on return.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The design set includes manual entry, scanned items, tax validation and a possible duplicate.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

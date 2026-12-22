---
id: entity:sale
name: Sale
part: App
parent: module:sales
status: draft
revision: bf11cf712e8f74e6dba26358a89e4b6cd48331b9078ff87537225001de52e7ec
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Find issued invoices, outstanding payments and linked returns. Reopen a customer transaction and follow its payments.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: Payment history reconciles with the outstanding amount.
2. D2: A refund remains linked to its original sale.

## How to check

Open a partly paid invoice and identify the amount still due.

Next check recorded in the Living Map: Trace a partial payment and refund back to the same invoice.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): Sales and connected visits have separate recorded entries.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

---
id: module:accounting
name: Accounting
part: App
parent: infra:threadflo
status: draft
revision: d07b6d05b2301ef093188dcfcb4cfee43a108b20982c1c6eca8a809a1616eb6e
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

See which accounts receive records and whether delivery succeeded. Follow a transaction from its source document into the books.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: Each voucher links back to an approved document.
2. D2: Debits and credits reconcile with the test company.

## How to check

A connected company can still show a failed delivery.

Next check recorded in the Living Map: Post to a designated test company and compare vouchers, debits, credits and trial balance.

## Out of scope

Each of these has its own manifesto and is judged there: Accounting sync, Zoho Books, Accounting sync event, Tally.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): Four operational export events matched documents. The test company was not configured.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

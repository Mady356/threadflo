---
id: integration:accounting.sync
name: Accounting sync
part: App
parent: module:accounting
status: draft
revision: d6d5556593294084c17c423af9929e7400062268aa4d936db698a007adf493b1
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Make every document traceable from posting to a matching accounting entry. Follow posted documents waiting for delivery to the books.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: Posted documents appear in the delivery history.
2. D2: A failed export remains recoverable without posting the original again.

## How to check

Reconcile the four test documents with vouchers in an isolated accounting company.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): Four staging events matched source documents. External delivery remained unverified.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

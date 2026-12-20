---
id: step:sales.checkout
name: Issue invoice
part: App
parent: workflow:sales.sale
status: draft
revision: d44143d12df30ed2a17579032ec988d1c30e3486dd7948f7c022f357d0a232ba
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Show what was sold, how much was paid and what is still due. Record payment or credit and give the customer an invoice.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: Reopen the issued invoice and reconcile it to the customer account.

## How to check

Reopen the issued invoice and reconcile it to the customer account.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): Checkout includes an invoice review and recovery flow. Reopen the saved record to confirm the result.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

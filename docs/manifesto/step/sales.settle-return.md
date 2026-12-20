---
id: step:sales.settle-return
name: Refund or replace
part: App
parent: workflow:sales.return
status: draft
revision: dc91c301b95cc656df6399c0b43a4ba6d4784c7f61db1ba3e7e1bf04290cb176
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Record the replacement invoice, credit or actual refund against the return. Settle a return with a replacement, credit or payment.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: Show whether the refund is still due or has been paid.

## How to check

Show whether the refund is still due or has been paid.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The settlement screen records the chosen outcome. Check the refund and any replacement against the source invoice.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

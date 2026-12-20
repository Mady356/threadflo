---
id: workflow:sales.return
name: Post sales return
part: App
parent: module:sales
status: draft
revision: 2b47330058e74fc478a143196fa1fd8c4b56628584c2a6c0fff50893f092bcca
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Resolve a return against the original invoice, including the condition of each piece and any money owed. Accept returned items against a recorded sale and explain the credit.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: Each returned item links to its original sale.
2. D2: A credit can be used only up to its remaining balance.

## How to check

An item on quality hold stays out of saleable stock. The customer’s refund remains traceable.

Next check recorded in the Living Map: Trace a credit through to its next use.

## Out of scope

Each of these has its own manifesto and is judged there: Inspect pieces, Refund or replace.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The staging walkthrough reconciled one synthetic return and ₹75 of spendable credit.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

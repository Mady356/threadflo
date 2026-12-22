---
id: capability:tax-eligibility
name: Tax & GST eligibility
part: App
parent: module:masters
status: draft
revision: dd33185b2ba2ced17fba2b261cb0a3236201557e5f654d93472904f7a3a0ab6b
---
> Draft generated from the Living Map on 2026-12-21. Not founder-approved.

## Purpose

Apply GST only from reviewed item tax profiles and stop when a rate cannot be determined. Review each item's tax profile and apply GST only from reviewed rates.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: Sell an item with no reviewed tax profile. The sale must stop and say which review is missing.

## How to check

Sell an item with no reviewed tax profile. The sale must stop and say which review is missing.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-21 · Living Map review (`lib/living-map/atlas.ts`): Reviewed tax profiles and the sale and purchase GST calculations are on main with tests. No return has been prepared from them.
- 2026-12-21 · Code status (`lib/living-map/graph.ts`): partial. Gap recorded: Reviewed profiles and sale and purchase calculations are on main. A filed return has never been prepared from them; the GSTR-1 draft is an open pull request (#155).

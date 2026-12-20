---
id: entity:product
name: Product / item
part: App
parent: module:masters
status: draft
revision: 851e4c505100e54df3434aeb59108bdca604da040cda362c2313c1b36a96141b
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Keep product identity stable across corrections and sales. Review an item and its variants.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: An edit preserves the item identifier.
2. D2: Historical documents still resolve to the intended variant.

## How to check

Rename an item and follow it back to an earlier purchase.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): Product and catalogue records have separate source definitions.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

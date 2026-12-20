---
id: step:sales.inspect-return
name: Inspect pieces
part: App
parent: workflow:sales.return
status: draft
revision: af4782903cc614d717e296557797b17c09989f5d7ef3f459341926206df6fbd8
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Separate items that can return to sale from those that need inspection. Check each returned piece before putting it back on sale.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: A quality hold never increases available stock.

## How to check

A quality hold never increases available stock.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): Sales Returns has a source selection flow. Test both saleable and held items against available stock.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

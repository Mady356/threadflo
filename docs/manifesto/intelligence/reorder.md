---
id: intelligence:reorder
name: Reordering
part: Intelligence
parent: intelligence:decisions
status: draft
revision: f9cd4d1ed748f5eeb34e0c265009c9fc662c64533e2a9a2ce2f75f95044b9073
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Tell the owner when to consider ordering more of a product.

## Who it serves

Shop owners and their staff. This item is in Intelligence: what the business data and outside evidence can explain. No more specific audience is written yet.

## Done means

1. D1: Already ordered units count once.
2. D2: A stockout is distinguished from slow demand.

## How to check

Compare sales, remaining stock, pending deliveries and demand for one colourway.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): Pull requests checked on 21 December 2026: #125 closed, on main through #136; #136 merged. The reorder question is on main and runs on synthetic merchants only.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): partial. Gap recorded: The reorder question runs on synthetic merchants in the committed decision pack. No real shop's sales or lead times have been used.

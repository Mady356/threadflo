---
id: entity:insight
name: Intelligence insight
part: Intelligence
parent: module:intelligence
status: draft
revision: 6f9d51fa5a9b911292ec4546cca8bf1b23c6f4ecf17d23d8fd351cec0495e3f1
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Keep a separate history for each occurrence of a finding. See when a condition appeared or returned.

## Who it serves

Shop owners and their staff. This item is in Intelligence: what the business data and outside evidence can explain. No more specific audience is written yet.

## Done means

1. D1: Each finding records its rule version.
2. D2: A recurring condition preserves the earlier history.

## How to check

Resolve a test condition and recreate it to check that its history is preserved.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): Each finding records its rule version and occurrence.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

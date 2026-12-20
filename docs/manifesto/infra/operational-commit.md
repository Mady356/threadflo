---
id: infra:operational-commit
name: Operational commit boundary
part: Technologies
parent: module:observability
status: draft
revision: e8917229827975263d7aaf7adc190308add0b4369d854e226833bd90f36291af
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Keep each document and its stock changes consistent, including after retries. Save related business changes together.

## Who it serves

Shop owners and their staff. This item is in Technologies: what Threadflo built and runs underneath. No more specific audience is written yet.

## Done means

1. D1: A retry creates only one source record.
2. D2: Quantities remain unchanged after an unsuccessful posting.

## How to check

Repeat a synthetic posting and count resulting documents and stock movements.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The repository uses request keys and a mutation log to recognise repeated operations.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

---
id: workflow:vision.garment-analysis
name: Garment image analysis
part: Intelligence
parent: module:vision
status: draft
revision: 7723096e2f26d36da3bc563ccba4487710b29f8eacca3805d2f19e60b239e936
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Give staff useful suggested attributes and make uncertain details easy to review. Analyse a garment photo for visible design details.

## Who it serves

Shop owners and their staff. This item is in Intelligence: what the business data and outside evidence can explain. No more specific audience is written yet.

## Done means

1. D1: Staff can compare each suggestion to the source photo.
2. D2: Uncertain attributes remain available for review.

## How to check

Run the same garment through several lighting conditions and inspect each mismatch.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The photo processing worker and its tests are linked in the repository. Quality still depends on the images.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

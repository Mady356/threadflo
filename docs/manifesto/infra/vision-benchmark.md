---
id: infra:vision-benchmark
name: Vision benchmark
part: Technologies
parent: module:observability
status: draft
revision: 08b5c804f4a4f0819b25981ffddf8e6b527c153b0f2ec2763a82e7b1f32d7b4e
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Make image quality results comparable across model versions. Measure image analysis against labelled examples.

## Who it serves

Shop owners and their staff. This item is in Technologies: what Threadflo built and runs underneath. No more specific audience is written yet.

## Done means

1. D1: Reruns identify the exact model and labelled dataset.
2. D2: Results separate failure types for each task.

## How to check

Record the dataset version, model and errors for a reproducible comparison.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The repository includes benchmark tools. A reviewed result for each target task is still needed.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

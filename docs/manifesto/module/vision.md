---
id: module:vision
name: Vision
part: Intelligence
parent: infra:threadflo
status: draft
revision: 0119701138f0c154b202a5a418abdbb53c1292c6edd0eae73c6536d6839f99d2
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Compare product photos and describe visible details while making uncertain matches easy to review. Read invoices and compare product photos.

## Who it serves

Shop owners and their staff. This item is in Intelligence: what the business data and outside evidence can explain. No more specific audience is written yet.

## Done means

1. D1: Each suggestion can be checked against the original photo.
2. D2: Measure extraction, matching and classification errors separately.

## How to check

Check similar designs, different colourways and inconclusive photos separately.

Next check recorded in the Living Map: Review labelled examples, including similar designs that must stay distinct. Track errors separately for each task.

## Out of scope

Each of these has its own manifesto and is judged there: Garment image analysis, Invoice document and extraction, Barcode scanning, Smart capture, Cap categories.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The release matrix describes supervised checks. A separate draft covers cap attributes. Extraction and visual matching have different success criteria.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

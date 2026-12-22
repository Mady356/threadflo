---
id: model:visual-matching
name: Visual matching
part: Intelligence
parent: infra:threadflo
status: draft
revision: 46f3350ef104920763d1c1dad09e4e37e292d298c00e344af04dd7111ab2ec85
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Find an existing design across photos without treating a similar item as an exact match. Connect photographs that show the same design even when the camera angle or background changes.

## Who it serves

Shop owners and their staff. This item is in Intelligence: what the business data and outside evidence can explain. No more specific audience is written yet.

## Done means

1. D1: The review includes the full set of 27 labelled pairs.
2. D2: Mistaken matches and missed matches are recorded separately.

## How to check

Measure correct matches and false matches on an independent set of photos.

Next check recorded in the Living Map: Review the labelled pairs and separate mistaken matches from missed ones.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The cap vision experiments and their scripts reached main through #150. Exploratory checks do not verify the 27-pair benchmark.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): partial. Gap recorded: Exploratory checks do not verify the 27-pair benchmark.

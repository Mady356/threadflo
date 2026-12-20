---
id: model:garment-attributes
name: Garment attributes
part: Intelligence
parent: infra:threadflo
status: draft
revision: 5d50d624de71fbf1deeb38249389d84ddd405b7ed77a2b7bcf664b6f30890955
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Suggest only the details a reviewer can verify from the garment image. Identify visible attributes of a garment from its photos.

## Who it serves

Shop owners and their staff. This item is in Intelligence: what the business data and outside evidence can explain. No more specific audience is written yet.

## Done means

1. D1: Compare each predicted attribute against independent labels.
2. D2: Review errors across lighting and angles for the same garment.

## How to check

If the back of the garment is hidden, leave those details unknown.

Next check recorded in the Living Map: Compare predictions with labelled examples and report errors by attribute and lighting.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The reviewed code tracks candidate versions, fixed datasets and approvals. Those records alone give no accuracy estimate.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

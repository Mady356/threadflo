---
id: capability:action.purchase-delivery
name: Purchase delivery correction
part: Intelligence
parent: entity:proposal
status: draft
revision: 882d74bed19cdebf561907d131772cb93cd2fea72483c734891878985f0f5d64
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Apply exactly one approved correction and preserve the original record. Review a proposed change to a delivery charge.

## Who it serves

Shop owners and their staff. This item is in Intelligence: what the business data and outside evidence can explain. No more specific audience is written yet.

## Done means

1. D1: Rejecting a proposal leaves the original charge unchanged.
2. D2: An approved correction changes the intended record once.

## How to check

Reject one correction, approve another and confirm a retry only applies the approved change once.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The repository includes an approval path and a transaction for correcting the charge.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

---
id: module:masters
name: Masters
part: App
parent: infra:threadflo
status: draft
revision: dfeda98112494b681241fcc530ced3079c757c10e4aabef19b4946b82921668e
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Use the same item and party details everywhere without creating duplicate records. Keep products, suppliers, staff and customer records consistent.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: A product keeps its identity across edits.
2. D2: Each transaction can be traced to its original party.

## How to check

A change to a supplier’s contact details keeps historical purchases intact.

Next check recorded in the Living Map: Confirm a product retains its identity and price history after an import and edit.

## Out of scope

Each of these has its own manifesto and is judged there: Business settings, Maintain item catalogue, Product / item, Customers, Employees, Job workers, Suppliers.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The staging run reported supplier and customer import. Catalogue operations still have a measurement gap in the graph.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

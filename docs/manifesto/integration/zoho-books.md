---
id: integration:zoho-books
name: Zoho Books
part: Integrations
parent: module:accounting
status: draft
revision: 4255f84f24c6900954f2695b423502850579772d6cc7de104a1c2ab9e3ae81b9
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Keep accepted documents consistent with the connected books. Send accounting documents to the selected Zoho Books company.

## Who it serves

Shop owners and their staff. This item is in Integrations: someone else's system that can break without a Threadflo change. No more specific audience is written yet.

## Done means

1. D1: The receiving company matches the intended account.
2. D2: Voucher lines and totals agree with the original document.

## How to check

The receiving company matches the intended account. Read back a test voucher and reconcile amounts.

Next check recorded in the Living Map: Read back a test voucher and reconcile amounts.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The integration exists in the repository. The staging check had no test company configured.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.
- 2026-12-20 · Connection, Staging check: No test company configured

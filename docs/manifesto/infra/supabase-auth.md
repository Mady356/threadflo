---
id: infra:supabase-auth
name: Supabase auth and tenancy
part: Technologies
parent: module:observability
status: draft
revision: a4ae1deb60eafabd8c32200e91ba7cd26f6dcfff0122b7e6605f37709c700587
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Keep each business’s information available only to authorised members. Identify the signed-in user and the business they can access.

## Who it serves

Shop owners and their staff. This item is in Technologies: what Threadflo built and runs underneath. No more specific audience is written yet.

## Done means

1. D1: An authorised member can open their business.
2. D2: The same account cannot access an unrelated business.

## How to check

Verify that users in two isolated test businesses see only their own records.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): Membership checks and database access policies are part of the repository.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

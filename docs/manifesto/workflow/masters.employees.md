---
id: workflow:masters.employees
name: Employees
part: App
parent: module:masters
status: draft
revision: 5ca7a28bb00f960381df72aef7b33ffb5e9746f0d58eb579a9d2395cbc0bb656
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Keep each employee’s role and location up to date, with sign-in access managed separately. Maintain staff records separately from sign-in permissions.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: Changing an employee’s role label alone must never grant access to an account.

## How to check

Changing an employee’s role label alone must never grant access to an account.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The staff directory and access administration use different routes. Role labels describe employees without granting account access.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

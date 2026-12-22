---
id: capability:channel-sync
name: Channel sync & variant confirmation
part: Technologies
parent: technology:sync
status: draft
revision: 43425b8433f663367affceca30b229ca24c063558996e30774e72c7b15c31608
---
> Draft generated from the Living Map on 2026-12-21. Not founder-approved.

## Purpose

Let the owner confirm which Shopify variant matches each Threadflo item before any sync relies on it. Confirm how each Shopify variant maps to a Threadflo item before a sync relies on it.

## Who it serves

Shop owners and their staff. This item is in Technologies: what Threadflo built and runs underneath. No more specific audience is written yet.

## Done means

1. D1: Confirm one mapping, change the Shopify variant and check that the mapping returns to review.

## How to check

Confirm one mapping, change the Shopify variant and check that the mapping returns to review.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-21 · Living Map review (`lib/living-map/atlas.ts`): Pull requests checked on 21 December 2026: #112 closed, on main through #136; #123 closed, on main through #136. Variant review, its API and screen are on main with fixture and local database tests. No connected store has confirmed a mapping.
- 2026-12-21 · Code status (`lib/living-map/graph.ts`): partial. Gap recorded: Mappings, history and sync observations are tested against fixtures and a local database. No connected Shopify store has confirmed a mapping.

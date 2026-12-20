---
id: workflow:bridge.erp-sync
name: Bridge ERP sync
part: App
parent: module:bridge
status: draft
revision: 8428919f62beb9dcf12483e3a4a6c021a83c78eec79d966cdbb9e4d5d0c8dbfd
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Deliver a record to the correct accounting company and reconcile exceptions. Exchange operational records with desktop accounting software.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: The receiving company is identifiable before delivery.
2. D2: A recovered job leaves a single matching document.

## How to check

A retry cannot create a duplicate accounting entry.

Next check recorded in the Living Map: Interrupt delivery to a test company and compare the retry with the source document.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The Bridge assigns sync jobs to paired computers. No paired device was available during the staging check.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

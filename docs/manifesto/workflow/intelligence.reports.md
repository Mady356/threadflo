---
id: workflow:intelligence.reports
name: Reports
part: Intelligence
parent: module:intelligence
status: draft
revision: f78d3a1da2292339a1ca92ab89ba312a7bbc2372bc9cd219417a8324b07266fb
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Keep report totals reproducible for a fixed date range. Open a report and export the same figures.

## Who it serves

Shop owners and their staff. This item is in Intelligence: what the business data and outside evidence can explain. No more specific audience is written yet.

## Done means

1. D1: Reopened totals agree with the saved snapshot.
2. D2: Exported rows reconcile with the displayed total.

## How to check

Reopen a saved report after another sale and compare its export with the original.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): Reports and CSV exports share a calculator and can retain a snapshot.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

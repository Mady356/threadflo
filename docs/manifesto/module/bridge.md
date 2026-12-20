---
id: module:bridge
name: Bridge
part: Integrations
parent: infra:threadflo
status: draft
revision: 8adab66a38ab321e3fb4731a6610ec429d5a30a9ad3e90b454aa60d53e42c86b
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Connect the shop’s desktop, printers and accounting system so staff can trace every print or sync request. Connect a shop computer, printer or accounting system.

## Who it serves

Shop owners and their staff. This item is in Integrations: someone else's system that can break without a Threadflo change. No more specific audience is written yet.

## Done means

1. D1: A retry delivers only one print or sync job.
2. D2: Staff can see and recover failed jobs.

## How to check

Prove a print and an accounting delivery on the intended setup, then retry without duplication.

Next check recorded in the Living Map: Pair a test device and confirm a retry produces only one job.

## Out of scope

Each of these has its own manifesto and is judged there: Bridge ERP sync, Bridge label printing.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The staging check found no paired computers or connections there. The desktop preview leaves native setup disabled.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): partial. Gap recorded: Desktop setup, printing and accounting delivery still need a complete review on the intended devices.

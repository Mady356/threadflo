---
id: workflow:more.connections
name: Connections
part: App
parent: module:more
status: draft
revision: 7ec05f33cd067465e865afa6acf2f6e2d596065d4fea2e9eb216a7aa3f2f06df
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Show which services are connected, what is waiting and where a failure needs attention. Inspect connection settings and follow up on disconnected services.

## Who it serves

Shop owners and their staff. This item is in App: what a shop can do. No more specific audience is written yet.

## Done means

1. D1: An owner can distinguish an active connection from successful delivery of a specific record.

## How to check

An owner can distinguish an active connection from successful delivery of a specific record.

## Out of scope

Each of these has its own manifesto and is judged there: Bridge status, Shopify, Razorpay, WhatsApp.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): More shows a service’s connection state. A connected service can still have documents awaiting delivery.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): implemented.

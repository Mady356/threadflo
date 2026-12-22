---
id: capability:smart-capture
name: Smart capture
part: Technologies
parent: module:vision
status: draft
revision: 22da9f51c50e27509cf3ee596b2402e19f79c14d55346a4b3797b80c0ebafac9
---
> Draft generated from the Living Map on 2026-12-21. Not founder-approved.

## Purpose

Check photo and document quality at capture and guide staff to a usable picture before analysis. Check a photo or document before it is analysed.

## Who it serves

Shop owners and their staff. This item is in Technologies: what Threadflo built and runs underneath. No more specific audience is written yet.

## Done means

1. D1: Take a blurred invoice photo and a dark product photo. Each is flagged before analysis starts.

## How to check

Take a blurred invoice photo and a dark product photo. Each is flagged before analysis starts.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-21 · Living Map review (`lib/living-map/atlas.ts`): Quality checks, upload recovery and the capture API are on main with tests. Behaviour on shop phones is not recorded.
- 2026-12-21 · Code status (`lib/living-map/graph.ts`): partial. Gap recorded: Capture checks run in tests and a local test page. Camera behaviour on shop phones is not recorded here.

---
id: agent:release-steward
name: Release Steward
part: Technologies
parent: technology:founder-hq
status: draft
revision: 9134b9139a260ffa1368c6c2cf8b1620975e6276e4c26952770657b0cf5cd51f
---
> Draft generated from the Living Map on 2026-12-21. Not founder-approved.

## Purpose

Show each environment's deployed revision, unapplied migrations and the evidence every release gate still needs.

## Who it serves

Shop owners and their staff. This item is in Technologies: what Threadflo built and runs underneath. No more specific audience is written yet.

## Done means

1. D1: With applied migrations unknown, it reports unverified, never zero pending.

## How to check

With applied migrations unknown, it reports unverified, never zero pending.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-21 · Living Map review (`lib/living-map/atlas.ts`): Pull requests checked on 21 December 2026: #145 draft; #161 open. Propose-only. Its code and tests are on the HQ branch, not on main.
- 2026-12-21 · Code status (`lib/living-map/graph.ts`): partial. Gap recorded: Propose-only, on the HQ branch (#161), not on main. It never marks a gate passed.

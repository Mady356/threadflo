---
id: agent:cash-reconciliation
name: Cash & Reconciliation
part: Agents
parent: infra:threadflo
status: draft
revision: 78a667b320c3af4bbafa5c9185c6704cfd89a82f7d8703fa903752d6fc853880
---
> Draft generated from the Living Map on 2026-12-20. Not founder-approved.

## Purpose

Match what the business should receive or refund against what actually happened. Follow collections, settlement differences and unresolved amounts.

## Who it serves

Shop owners and their staff. This item is in Agents: what proposes or acts for a staff member. No more specific audience is written yet.

## Done means

1. D1: A discrepancy identifies its settlement and amount.
2. D2: Outstanding amounts reconcile with the source statement.

## How to check

A refund without evidence of payment stays open.

Next check recorded in the Living Map: Review one settlement difference against a labelled statement.

## Out of scope

Nothing is written yet.

## Evidence so far

- 2026-12-20 · Living Map review (`lib/living-map/atlas.ts`): The reconciliation endpoint, COD payout and settlement engines are on main (#91, #92 and #98 through #136) with tests. A documented settlement difference still needs a walkthrough. Drafts #137, #148 and #158 extend it.
- 2026-12-20 · Code status (`lib/living-map/graph.ts`): partial. Gap recorded: A labelled statement still needs to be reconciled against a real discrepancy. The 38-case evaluation (#137), finance safety tests (#148) and COD calendar and payment-claim matching (#158) are open pull requests.

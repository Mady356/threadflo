# Relationships and reconciliation

Implementation: `lib/canonical/links.ts`. Storage: `canon.entity_links`, `canon.link_allocations`, `canon.match_rules`.

Identity and relationship are different claims. `same_as` says two records denote one object. `pays_for`, `fulfils`, `settles`, `tracks`, `returns`, `invoices`, `summarizes` and `represents` say two objects are connected. A payment and an order can be `pays_for`. They are not `same_as`.

## Status

| Status | Meaning |
| --- | --- |
| Unmatched | No active link. This is a query result, not a stored status |
| `candidate` | A proposed link. Excluded from money totals |
| `verified` | A deterministic rule whose semantics are established, a human decision, or an imported legacy decision |
| `conflicting` | Verified claims disagree. Both rows remain |
| `rejected` | A person or a rule refused the link. The evidence stays |
| `superseded` | A later decision replaced this one. `superseded_by` points at the replacement |

`proposeLink` refuses `verified` when the method is `probabilistic`, including when confidence is 0.91. PostgreSQL check `entity_links_check` also rejects a verified probabilistic row. A probabilistic link can be stored as `candidate` and becomes `verified` only by a later `human_review` link that records `actor_id` and `decided_at`.

A deterministic method is refused unless `semanticsEstablished` is true. A rule whose keys are only `amount`, `amount_minor`, `timestamp`, `occurred_at` or `currency` is `insufficient_proof`, even if a caller sets `semanticsEstablished`. The draft `match_rules` check rejects that row. A rule that marks `sku` as semantics-established is `sku_is_not_identity` and is rejected by `match_rules_check`.

## Cardinality and allocations

Links are pairwise. Cardinality comes from how many verified links share an endpoint, plus allocations.

| Case | Model |
| --- | --- |
| One order, many shipments | Several `fulfils` links. Quantity allocations may sum to less than the order (a partial shipment) and must not exceed it |
| One order, many payment attempts | Several `pays_for` links. Failed and pending captures are not allocatable. Captured amounts are |
| One settlement, many payments | `settles` plus money allocations on the settlement |
| One voucher, many orders | `summarizes`. The voucher is not `same_as` any order. `combineSalesEvidence` refuses a total when a summary and atomic records are both present and the coverage list is null |
| Split shipment | Two quantity allocations against one order |
| Refund or chargeback | A separate money movement, subtracted once by `netCaptured`. The same id used as both refund and chargeback is `duplicate_money_identity` |
| Daily summary | `summarizes` with allocations that sum to the voucher. The orders, not the voucher plus the orders, are the sales total |

`addAllocation` requires a verified link, a positive amount, the same business, and `used + amount <= cap` for that source and dimension (`money` or `quantity`). A second active allocation with the same key is `duplicate_allocation`. Candidate links cannot allocate money. The draft partial unique index `link_allocations_active_key` blocks a duplicate active key. The sum cap is enforced in `addAllocation` and must be enforced again inside any future adoption transaction. The draft does not pretend a trigger has been installed for the sum.

## Same object, without transitive collapse

`identitiesEqual` is true only for a direct verified `same_as` that has not been superseded.

A Shopify product `same_as` design D, and a Tally item `same_as` design D, does not make the Shopify product equal to the Tally item. Callers that want that conclusion create their own verified link, with its own evidence.

`externalSameAsConflicts` reports one external id verified `same_as` two canonical ids. It does not pick a winner and it does not delete either link. A canonical id may have many external `same_as` links. That is not a conflict.

## What every link stores

Evidence ref, method, rule id, rule version, confidence (required for probabilistic candidates, otherwise null), verification status, actor (required for human verification), decision time, and supersession. A rule change re-evaluates candidates. It does not rewrite verified links.

## Human review

The review contract is the same decision shape as identity corrections: an actor, a time, and a resulting status of `verified`, `rejected` or `conflicting`. `bridge_source_records` already has `pending / linked / excluded` for Bridge masters. That workflow stays. New review items are links in `candidate` or `conflicting`. Approving one does not delete the other candidate or the original source version.

## Guards

| Failure | Result |
| --- | --- |
| Endpoints in different businesses | `tenant_boundary` |
| Probabilistic requested as verified | `probabilistic_not_verified` |
| Deterministic without established semantics | `semantics_not_established` |
| Only amount and time | `insufficient_proof` |
| SKU used as established identity | `sku_is_not_identity` |
| Allocation above the source | `allocation_exceeds_source` |
| Duplicate active allocation | `duplicate_allocation` |
| Two verified canonical targets for one external id | Reported as a conflict. No merge |
| Stale verified link contradicted by new evidence | The new evidence creates a `conflicting` or `candidate` link. The verified link stays until a person supersedes it |

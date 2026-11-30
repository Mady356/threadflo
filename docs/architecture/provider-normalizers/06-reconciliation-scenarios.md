# Reconciliation scenarios

Code: `lib/provider-normalizers/reconciliation.ts`. Links use Agent 2's `proposeLink`, and allocations use `addAllocation`. Fixture: `lib/provider-normalizers/fixtures/scenario.ts`. Every figure is synthetic.

## Rules

| Rule id | Relation | Keys | Semantics | Result |
| --- | --- | --- | --- | --- |
| `razorpay.refund.payment_id@1` | refund `returns` payment | Razorpay's own foreign key, same account | established | verified |
| `razorpay.settlement_entry.settlement_id+entity_id@1` | settlement `settles` payment or refund | Same | established | verified |
| `shiprocket.shipment.order_id@1` | shipment `fulfils` Shiprocket order | Same | established | verified |
| `shiprocket.tracking.parent_shipment@1` | scan or RTO `tracks` shipment | Parent identity | established | verified |
| `razorpay.notes.shopify_order_id@1` | payment `pays_for` Shopify order | A note the merchant's integration writes | **not established** | candidate per possible shop (confidence 0.9 if one shop has the id, 0.5 if several) |
| `shiprocket.channel_order_id@1` | shipment `fulfils` Shopify order | Channel order id copied by Shiprocket | **not established** | candidate, same way |
| `human.review@1` | any | A person's decision, with actor and time | — | verified or rejected; supersedes the reviewed candidate only |

Amount and time are never inputs to a rule. A candidate from an unproven key uses method `probabilistic` with a confidence, because Agent 2's contract refuses `deterministic_key` without established semantics (C4).

## Scenarios

| Scenario | Fixture | Outcome |
| --- | --- | --- |
| Shopify order and Razorpay payment | `pay_B1` note → `#1002` | Candidate until review; verified by the synthetic reviewer; money allocation 120000 against the order |
| Multiple payments for one order | `pay_A1` 300000 + `pay_A2` 160000 → `#1001` | Two verified `pays_for`; net captured 460000 = current total |
| Multiple shipments for one order | `6001` + `6002` → Shiprocket `5001` → `#1001` | Both `fulfils` Shiprocket order (verified); both `fulfils` `#1001` after review |
| Partial refund | `#1002` 500.00 refund; `rfnd_B1` 50000 on `pay_B1` | Shopify and gateway refunds equal; net 70000 = current total 700.00 |
| Failed payment | `pay_C1` failed, note → `#1003` | Candidate only. Not cash. `#1003` unpaid |
| Settlement covering multiple payments | `setl_1` covers `pay_A1`, `pay_A2`, `pay_B1`, minus `rfnd_B1` | Four verified `settles`; expected 516312 = reported |
| Gateway settlement discrepancy | `setl_2` covers `pay_E1` 50000, fee 1180; reports 48000 | Expected 48820; difference −820; `discrepancy_found` |
| RTO shipment | `6006` RTO DELIVERED, COD | `return_record` (rto); outcome `rto`; COD `not_collected` |
| COD order with missing remittance | `6004` delivered COD 240000 | `codRemittance` → `insufficient_evidence`. Not zero remitted, not received |
| Duplicate SKU | `SAR-RED` on Silk saree/Red and Dupatta | `duplicateSkuGroups` → one group of 2. Not merged |
| Duplicate source ids across accounts | `gid://shopify/Order/7001` in shops A and B; Shiprocket `5001` in companies A and B | Two identities each. Every Razorpay note naming `Order/7001` yields a candidate for both shops (0.5) |
| Same order observed repeatedly | Second full collection | `freshness_only`; zero new versions |
| Out-of-order version | `#1002` older version delivered after the newer one | Stored `outOfOrder`; current stays on the newer `sourceUpdatedAt` |
| Contradictory stock | Item 5011 at Warehouse reports available 10 and 9 at the same instant | `compareQuantityObservations` → conflict; projection selection `ambiguous`; inventory report `stock_conflict`, cover `insufficient_evidence` |
| Authorized-only payment | `pay_G1` authorized, note → `Order/7001` | Not cash; listed as unmatched with stage `authorized` and two candidate orders |
| Unmatched captured payment | `pay_E1`, no note | Listed as unmatched |

## Allocations

Captured payments with a verified `pays_for` get a money allocation against the order, capped at the order's `money.total`. The fixture has 4 (`pay_A1`, `pay_A2`, `pay_B1`, `pay_D1`). If a payment were to exceed the order total, `allocation_exceeds_source` would be listed under `refusals` and no allocation stored. Candidates never allocate.

## Review state for Agent 6

Each `EntityLink` carries `status`, `method`, `ruleId@ruleVersion`, `confidence`, `evidenceRef` (both source versions), `actorId` and `decidedAt`. `supersededBy` points from a reviewed candidate to its decision. Open review items are links whose `status` is `candidate`. They appear in each report's `unresolvedLinkIds`.

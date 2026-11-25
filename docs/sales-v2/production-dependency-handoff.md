# Sales → Production dependency handoff

**Current continuation:** the owner has now approved the six-screen protected
Edit / Request Change contract. Its Production implementation, controlled
merge, actual Sales-allocation reconciliation and connected proof are documented
in [the amendment checkpoint](production-amendments-checkpoint-2026-11-24.md).
The older table below is historical missing-contract context, not a claim that
all Edit semantics remain undefined. On 25 November the owner explicitly chose
**C01 for all linked Production Order details**, superseding F33/O38. The actual
entry and Back verification is in [the C01 checkpoint](production-c01-entry-2026-11-25.md).
Only the separate Sales impact-record resolution association remains open.

This is the boundary on the Sales PR, not permission to change PR23, apply
hosted migrations, rewrite issued jobs or infer finished inventory.

## Implemented and independently exercised

- SO edits compare the requested line revision, quantities, instructions and
  reference assets with original Production allocations. O17–O19 use the actual
  issued JI versions and require an explicit impact review before saving.
- The same atomic SO revision records an immutable
  `sales_order_production_impacts` obligation, linked to the exact allocation,
  old/new revisions, original/requested snapshots and actor. Cancellation also
  records review obligations and releases only eligible unconsumed holds.
- Original PRD/JI/JR snapshots, worker custody and issued quantities are not
  edited by these Sales operations. Existing history is retained.
- Planning remains demand. Sales accepts only actual received stock with
  Purchase/JR lineage, exact order/line allocation and original unit identity;
  no plan, quote or expected output is invoiceable stock.
- Two distinct SOs → batch PRD → JI → partial/final JR → two SIs → separate
  handovers has real local API/browser/native evidence in
  `production-bridge/reviewed-connected/connected-results.json`. Five exact
  finished identities were consumed once, no finished output remained
  available, raw material remained15m and actual payments totalled₹5,250.
  These are fictional local fixture records, not hosted merchant acceptance.

## Open, exact contract decisions

| Entry / approved frame                               | Operational destination                       | Missing contract                                                                                                                                                                            | Safe current behavior                                                                                                      |
| ---------------------------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| O29 `2464:15066`                                     | `/sales/orders?id=:id&actions=1`              | Owner-approved entry from Order details. The owner explicitly rejected a new header overflow/Other actions.                                                                                 | Destination is implemented and tested directly. No invented entry; navigation parity remains unresolved.                   |
| O18 `2464:14523`, O19 `2464:14557`                   | `/sales/orders`, revision review              | Production's explicit resolution operation after an issued job is affected: authorized dispositions, retained worker custody, version/CAS rules, quantity reconciliation and audit outcome. | Sales records and shows `needs_production_review`; it cannot mark the obligation resolved or silently rewrite issued work. |
| O28 `2464:15042`, O38 `2464:15759`, O43 `2464:15988` | `/production?section=orders&order=:actual-id` | **Resolved for linked-detail entry:** C01 `2774:6085` and the approved six-screen protected Edit / Request Change contract supersede F33/O38. | Actual C01 is mounted from Sales and Production. Issued work remains locked; source-aware Back creates no new action entry. |

The current impact table deliberately permits only
`status='needs_production_review'`. Closing it requires an additive, reviewed
Production contract; changing that check to accept an arbitrary “resolved” flag
would not implement reconciliation.

## Required acceptance for a future Production resolution command

1. Authorize the business/entity/actor and exact original allocation and issued
   snapshots. Refuse stale SO, plan and job versions.
2. Preserve every issued JI, actual JR, material movement and worker-custody
   event. Reconcile explicitly rather than mutating historical instructions.
3. Record the authorized disposition, affected quantities/instructions/assets,
   source review obligation, old/new versions and actor in one atomic operation.
4. Prove operation replay, changed-payload refusal, competing actors, partial
   receipts, two-source allocations, cancellation and lost-response recovery.
5. Do not convert planning or an administrative resolution into completed stock,
   a customer handover, a payment or a Sales invoice.

Sales-owned implementation and local tests do not close these design and
cross-module contracts. PR23 and the separate PR37 production-security
remediation remain independent merge/release dependencies.

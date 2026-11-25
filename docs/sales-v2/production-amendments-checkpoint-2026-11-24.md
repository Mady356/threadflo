# Connected Production amendment checkpoint — 24 November 2026

**25 November continuation:** the owner chose C01 for all linked details. The
former F33/O38 entry conflict below is now resolved and the actual operational
Sales entries use C01. See [the dated C01 checkpoint](production-c01-entry-2026-11-25.md)
for current tests, screenshots, exact code inventory and remaining exceptions.
The older functional commit and counts in this report remain historical.

Current PR29 continuation. Controlled merge parents are Sales `44282d6` and
Production `290ef97be70e053fd215826638da745899c7a980`. PR29 remains based on
`codex/production-consolidated-figma`; neither PR is merged to main. No hosted
migration, manual deployment, Purchase/More change or dirty Vision-worktree
change was made.

The tested functional integration is `12801d6970dd7afc2dffbf3648baa963478f9e74`.
Subsequently merged Production `5aefad75e7440f4980de7443eec7bfacf4bffefe` adds
only the native sequential-stage regression, its log, npm command and report;
it does not change operational UI/API/SQL. Final evidence head is on PR29.

## Approved implementation and exact entry conflict

The [six-screen Production implementation](../production-order-amendments-2026-11-24.md)
and [native-left/application-right comparisons](../design-review/production-amendments/README.md)
are retained from the tested Production checkpoint. They use the existing
Manrope/Ajrakh components, not new screen mocks. Main-agent review inspected all
six pairs, including the final ready-state request, explicit response buttons,
native line boxes, date presentation and selected-piece typography.

Operational routes are `/production?section=orders&order=:original-id`,
`GET/POST /api/production/orders/amendments`, and the existing protected Job slip
route. Unissued work can change; issued garments, worker and original JI cannot.
Explicit selected permanent piece identities, immutable request/response
records, actual staff-recorded acceptance and return-before-reissue enforce the
owner's behavioral contract. Neither requests nor responses post stock/money.

**Resolved 25 November:** C01 `2774:6085` is now authoritative for every linked
Production Order detail, including Sales entry. F33 `2471:9974` and O38
`2464:15759` are superseded detail references, not alternative runtime layouts.
PR29 mounts the real protected C01 component; the historical implementation
remains unmounted for traceability. Separate source planning editors and
unrelated creation confirmations are not replaced.

O18/O19's existing `needs_production_review` Sales impact records are also not
automatically marked resolved by an unrelated amendment. The new contract does
not define that impact-to-request association or approve an arbitrary resolved
flag. Original SO and issued instruction snapshots remain retained.

## Integration fix discovered by the actual connected test

The first merged actual edit failed because the older Sales allocation trigger
raised `linked_plan_requires_impact_review` for every linked item change. Merely
passing Production-only tests would have missed this conflict.

Additive local-only migration
`20261125061724_sales_v2_approved_production_edits.sql` reconciles quantities
**only** for an exact original-before/new-after immutable Production revision,
the authorized actor and the protected RPC's original source/plan locks.

- Ordinary and legacy linked-plan updates still fail. A session flag alone is
  insufficient; the exact scoped revision pair and actor must exist.
- Only allocation quantity changes. Original source identity, customer snapshot,
  source revision, invoiced baseline, creator, date and attachment claims remain.
- An unissued item removed from the current plan retains its original allocation
  as a zero-quantity historical row. It is not deleted or reassigned.
- Split-off unissued work receives a new plan-item allocation inheriting the
  exact original source snapshot. The issued item/JI remains unchanged.
- Another plan's claimed demand cannot be overwritten. Over-allocation, foreign
  actor, stale revision, snapshot mutation and history deletion fail closed.
- The table's potentially inherited broad service-role UPDATE/DELETE is revoked;
  only quantity UPDATE is granted. Invoker helpers have empty search paths and
  no anonymous/authenticated execution. RLS remains enabled.

This is on PR29 only because the original allocation junction is Sales-owned.
PR23 remains independently reviewable and does not import Sales migrations.

## Connected proof, not frontend-only simulation

[Evidence packet](evidence/production-amendments-connected/README.md) includes
31 named actual 390 × 844 captures, original fictional operation/result traces
and final logs. The same retained operations were resumed after failures; no
workflow history was reset or pre-seeded to manufacture success.

Actual browser → Next API → native PostgreSQL completed:

1. Create two original Sales Orders in the real UI.
2. Select both actual source lines and create one shared Production Order.
3. Protected actual endpoint decreases unissued source quantity 2 → 1, then
   restores 1 → 2. Source SO documents stay byte-identical and movements stay 0.
4. Issue one real JI with two explicit source allocations from the same raw lot.
   Five metres move to worker custody, 15 metres remain available.
5. Actual partial and final JR produce five distinct reviewed permanent pieces
   bound to their original SO/line. The final committed reply is deliberately
   lost; original-operation recovery records exactly two receipts, not three.
6. Allocate the exact produced identities to each original order, set the actual
   manager-approved invoice rate, review GST and create two SIs.
7. Record actual UPI payments of ₹2,100 and ₹3,150 in the fictional local ledger,
   then acknowledge both physical handovers. Five sold pieces, no remaining
   output, no duplicate stock deduction or cash receipt.

`connected-results.json`: one issue, two receipts, two invoices, five sold
pieces, raw balance 15; no page exceptions. Bootstrap/auth are mocked for the
authorized local test actor, not real hosted GoTrue/JWT certification. Optional
naming/profile services return503 without hosted configuration; new unsaved
visit probes return404. These are retained in evidence, not misreported as a
clean network or proof of those optional services. Core operational requests
are actual local APIs and SQL, never fulfilled by frontend workflow mocks.

## Final checks and scope

- Full Sales domain chain plus seven completion suites: PASS; ADV01–29 retained.
- Production contract and completion-read/PDF suites: PASS.
- New allocation boundary suite: PASS on both PGlite and native PostgreSQL,
  including issued/unissued splitting and original-source/JI preservation.
- Additional actual API/native PostgreSQL sequential-stage regression: PASS.
  Original refused piece → actual boutique return → linked reissue → another
  actual boutique return → third linked issue, same barcode/cost and no money.
  The suspected old-refusal blocker did not reproduce; retained return history
  already satisfies it. No speculative extra guard migration was retained.
- Fresh complete **159-migration** native PostgreSQL rehearsal: PASS. Platform
  auth/storage scaffolding and vector substitute are not hosted/Vision proof.
- Restored-config TypeScript: PASS. Global lint: **0 errors / 134 warnings**.
- Optimized build: PASS. No dependency update or lint suppression.
- Existing matrix-generation assertions: PASS. Recomputed evidence counts
  remain **392 PASS / 21 FAIL / 2 NOT VERIFIED visual**, and **404 PASS / 3 FAIL /
  8 NOT VERIFIED scoped functional** across415 merchant states. They remain
  historical/scoped evidence, not a new complete current-head acceptance sweep.

The exact operational-byte manifest records the final tested source/config/
assets/tests/migrations independently from this report and screenshot files.
The PR identifies the tested functional merge commit and documentation head.
Final inventory: **2,337 files**, SHA256
`0a51824147525c41f0612f2461825feb342930d42e02561149ab73a17f59bcf8`.
Build and global-lint logs were rerun on functional commit `12801d6`; the only
later source change is the already-executed sequential regression helper/npm
command. Restored-config TypeScript and affected tests are rechecked afterward.

Earlier failures are retained outside Git: missing seed mode, interrupted
browser-created drafts, obsolete test title, absent default Playwright binary,
the real old allocation guard conflict, a local function-variable ambiguity,
and native-test JSON array encoding. Final runs corrected the cause, retained
old fixtures and did not weaken original-identity or transaction assertions.

## Remaining exceptions — READY FOR MERGE: NO

- **Resolved 25 November:** C01 replaces Sales F33/O38 and uses its approved
  Edit / Request change controls. Other exceptions below remain open.
- Explicit link/disposition for existing Sales Production-impact review records.
- Legacy/raw issues cannot infer issued garment identities or convert metres
  into pieces; metadata remains editable, ambiguous quantity changes stay locked.
- Conditional refused-result/multiple-JI/corrupt-cache states have functional
  guards but no separate approved frame in this six-screen section.
- The separate63-frame Production matrix and remaining415-state Sales visual/
  functional exceptions are not closed by these six screens or this one journey.
- Rejected O29 overflow and later additional-advance entry are still owner
  design gates. No new button/hidden route was invented.
- PR37 security remediation, hosted/restored-data rollout, actual devices,
  printer/native sharing and merchant acceptance remain separate release gates.

No full-system parity or release-readiness claim is made.

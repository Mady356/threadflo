# Connected Sales authorization diagnosis — 23 November 2026

**Resolved locally: outdated test fixture; the authorization refusal was correct. No application permission or SQL authorization change is needed.**

The unchanged PR #36 `4367e0cff402768e4b8448490491e7b14fff107e` suite and the independently rerun unchanged PR #29 `678ea0227d73fbc510e61c5465f2fb6d161c8c82` suite both reject the first counter-sale confirmation with `customer_scope_denied`. Both fixtures create an Auth user and a legacy `users` owner row but omit the authoritative `user_profiles` membership required by the actual sign-in and Sales database contracts.

## Exact failed command and relationships

The first `command(counter, "confirm")` invokes `salesCommand(actor, body)`, which recomputes stock/pricing/tax and calls:

`public.sales_visit_command(p_business, p_group, p_actor, p_id, 0, p_event, 'confirm', p_document, p_payload, p_financial, true)`

The installed Collections wrapper delegates to the existing custody/fulfilment command chain. The confirmation scope check calls `customer_master_scope(p_business,p_group,p_entity,p_actor)`. Migration `101_shared_customer_master.sql` selects the authoritative role from `user_profiles`; a missing membership is refused with PostgreSQL SQLSTATE `42501`, message `customer_scope_denied`. The local server adapter surfaces this as an `AuthError` with status409. No invoice is committed.

| Relationship | Fictional identifier / expected state | Original observed state |
| --- | --- | --- |
| Actor | `20000000-0000-4000-8000-000000000001`, an owner provisioned in the business | `auth.users` exists and legacy `users.role='owner'`; **no `user_profiles` membership** |
| Auth business | `20000000-0000-4000-8000-000000000002` | Exists |
| Business group | `20000000-0000-4000-8000-000000000003`, `auth_business_id` equals the auth business | Matches |
| Branch | `20000000-0000-4000-8000-000000000004`, belongs to that group | Matches |
| Selling location | `20000000-0000-4000-8000-000000000005`, belongs to that branch | Matches |
| Customer | `20000000-0000-4000-8000-000000000006`, belongs to that group | Matches |
| Explicit branch denial | None for the original owner fixture | None |

Expected behavior is refusal until the actor has authoritative business membership. The literal `OperationalActor` constructed by the old test bypasses normal authentication provisioning; `lib/server/auth.ts` reads `user_profiles` to establish a real actor. A legacy operational display row does not grant authorization. The customer ID/name or branch was not the cause of this failure.

## Focused correction

Only the disposable fixture is corrected: insert the fictional owner's `user_profiles(user_id,business_id,full_name,role)` row. The test first verifies that the original incomplete fixture is rejected, then provisions membership and proves the same authorized workflow succeeds. Original connected-Sales assertions remain intact.

Added focused regressions verify:

- Missing authoritative membership is refused despite an Auth user and legacy owner display row.
- A different business's actor cannot act as this business's owner, and a different business's customer cannot be billed in this branch.
- Explicit `view:false` / `sales_entry:false` denies even the owner fixture.
- A Sales employee without a branch grant is refused; a grant for one branch does not authorize another branch.
- A Sales employee with a valid authoritative profile and explicit branch grant can issue the ordinary counter invoice.
- Every rejected command leaves complete row snapshots unchanged for visits, visit lines/events, receipts, invoices, stock, stock movements, accounting transactions, return resolutions, order invoice allocations and reservations.

Legacy `users.role` has its older `salesperson` spelling; authoritative `user_profiles.role` and the `OperationalActor` correctly use `sales`. An intermediate regression-fixture authoring attempt used the wrong legacy spelling and was rejected by the existing constraint. The corrected final run passes without changing that constraint.

The harness `scripts/sales-connected-native-tests.ts` initializes a new loopback PostgreSQL17 cluster, installs the complete selected migration inventory, clones its fresh template into the explicitly permitted Sales test database and runs the **exact** `npm run test:sales:connected` child command. It propagates the child exit status and records only fictional scope metadata. It never uses a hosted database.

## Independent before/after evidence

| Source and command | Environment | Result | Evidence |
| --- | --- | --- | --- |
| Unchanged PR #36 test, `PATH=/opt/homebrew/opt/postgresql@17/bin:$PATH THREADFLO_CONNECTED_EVIDENCE=/private/tmp/threadflo-connected-before.json node --import tsx scripts/sales-connected-native-tests.ts` | New PostgreSQL17.11 (Homebrew), all142 migrations | **FAIL**, first confirm; authoritative profile role null | [Log](evidence/connected-sales-before.log), [scope facts](evidence/connected-sales-before.json) |
| Corrected test and new regressions, same harness with `THREADFLO_CONNECTED_EVIDENCE=/private/tmp/threadflo-connected-after.json` | New PostgreSQL17.11, all142 migrations | **PASS**, exact `npm run test:sales:connected`; owner profile present | [Log](evidence/connected-sales-after.log), [scope facts](evidence/connected-sales-after.json) |
| `THREADFLO_CONNECTED_BASELINE_REPO=/private/tmp/threadflo-sales29-baseline` through the same harness | Untouched PR #29 `678ea02`, its own115 migrations, new PostgreSQL17.11 | **FAIL**, identical first confirm/null profile | [Log](evidence/connected-sales-pr29-baseline.log), [scope facts](evidence/connected-sales-pr29-baseline.json) |
| Separate PR #29 clone with **one added profile INSERT only**, `THREADFLO_CONNECTED_BASELINE_REPO=/private/tmp/threadflo-connected-pr29-fixture-contrast` through the same harness | PR #29 application/SQL unchanged, own115 migrations, new PostgreSQL17.11 | **PASS**, full original connected suite | [Log](evidence/connected-sales-pr29-fixed-fixture.log), [scope facts](evidence/connected-sales-pr29-fixed-fixture.json) |

All baseline/current runs above were independently executed for this milestone. The preserved PR #29 checkout remains clean. The separate positive-contrast clone contains one test-only line; no original branch, PR #36 source, original dirty repository or hosted data was modified.

The final connected suite retains its original counter sale, manual alteration/status/collection, historical Sales→Production linkage, payment, refund/return, equal/cheaper exchange, stockout rollback, replay, concurrent last-piece invoice, handover and return assertions. Its historical compatibility section deliberately reinstalls earlier SQL on this disposable fixture and restores the command boundary; that section is a historical compatibility test, not a hosted migration rehearsal. Canonical Sales V2 migration/fulfilment tests remain a separate requirement.

## Readiness boundary

Connected Sales is now **local PASS** after a justified fixture correction. No customer authorization check was weakened; no application authorization defect was demonstrated. This result does not establish Supabase JWT, PostgREST or private Storage acceptance, which requires its separately authorized isolated environment. It does not resolve the production security exposure, worker-semantic failure, target migration reconciliation or pilot/production gates.

No broad build, lint, TypeScript check, dev server or hosted mutation was run by this diagnosis task. The root release audit records those checks separately. The focused fixture/harness/docs change should be reviewed and committed separately from the security-only remediation.

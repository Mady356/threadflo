# Historical adoption

The deferred work is reusable and stays unmerged. No stock or financial adoption is activated by this branch.

## Sources reviewed

| Source | Commit | What it is |
| --- | --- | --- |
| `codex/source-faithful-migration` | `23c52089` | The original BRG-007 implementation. Its own note says the Brain brief was the authority and Notion HQ returned 404 |
| `recovery/unified-v3-wip-20261129` | `e3223bed` | That work renumbered after the V3 chain as `20261130060401` through `20261130060407` |
| `docs/source-faithful-migration.md` at `e3223bed` | — | Behaviour, order, and the claim of 145 PostgreSQL assertions on synthetic fixtures |

This session did not re-run those 145 assertions and did not open a pull request from the recovery branch.

## What is worth keeping

| Piece | Evidence | Use |
| --- | --- | --- |
| Enrollment gate | `bridge_migration_enrollments` has grants revoked even from `service_role`. `bridge_migration_enabled` / `bridge_require_migration` raise `source_migration_disabled` | The per-business switch. Default remains off. An API role cannot enroll itself |
| Company identity | `bridge_migration_companies` is unique on business, provider, namespace and native company id | Matches this contract: the company is the account, the connection is a scope check |
| Immutable history | `bridge_history_captures`, rows, documents, versions, changes | Layer 1 for Tally and Zoho history. Publication is not cutover |
| Opening position | `20261130060402_verified_opening_position.sql` | A reviewed opening, separate from history |
| Financial events | `060403`, `060404`, `060405` | Future collections against original bills. They do not replay historical cash |
| Forward correction | `20261130060406_historical_source_corrections.sql` | How a mistake is fixed without deleting evidence |
| Service-role-only grants | Revoke loops in those files | Keep, and add the grant-manifest test the audit asked for |
| No install-time backfill | The file headers say installation does not approve an opening or post stock | Keep |

## What must not be reused as-is

| Piece | Why |
| --- | --- |
| The three `create or replace` bodies that V3 also defines (`retail_stock_rows`, `party_account_read`, `bridge_historical_verified`) | A fresh install keeps one body. Rebase onto the V3 bodies after they are snapshotted |
| Triggers on hot payment paths | The audit found triggers on `sales_visits.paid` and `purchase_payments`. They need an explicit call, or a test that they do nothing while the business is not enrolled |
| Stock writes inside the opening functions | They insert and update `inventory_units`. The enrollment gate covers migration tables. It does not, by itself, satisfy `inventory` authority |
| Treating the branch as Palitu’s pilot | It is shaped for Tally and Zoho openings. Palitu’s read-only reports do not need it |
| Automatic adoption | Authority for the operation must be `resolved` or an `approved_fallback`, and a person must approve the proposal |

## Staged process

These stages are the only order this contract allows. Stages 1–5 can run for a read-only pilot. Stages 6–10 wait for founder approval of that business.

1. **Observe.** Connect or Bridge stores source versions. Absence does not delete.
2. **Normalize.** Versioned normalizers produce vouchers, items and quantities with their own kinds.
3. **Resolve identities.** Company GUID plus dataset plus source id. Existing `bridge_shop_links` and `bridge_source_records` reviews count as human decisions, not as new masters.
4. **Reconcile.** Links and allocations. Daily summary vouchers use `summarizes`.
5. **Establish authority.** No policy means `unknown`. Unknown blocks the opening.
6. **Propose.** An `adoption_proposal` names the source versions, the policy ids and the operational operation.
7. **Approve.** An owner or admin. Enrollment of `bridge_migration_enrollments` stays a database-administrator act, as the deferred SQL already requires.
8. **Apply atomically.** One existing operational transaction. Partial application is a failed transaction.
9. **Record the evidence.** The proposal stores the resolution. History rows stay immutable.
10. **Correct forward.** A new correction row. Prior evidence stays.

Installation of the deferred SQL, when it is eventually rebased, still must not enroll a business, approve an opening, or post stock. That property is already claimed by the migration headers and should be retested on the rebased files.

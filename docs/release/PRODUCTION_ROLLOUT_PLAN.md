# Production rollout plan — release packet

**Status: proposal for authorization. No hosted change has been made.** The automatic production deployment hold (`vercel.json` `git.deploymentEnabled.main: false`) stays in place until the release step below.

| | Source | State |
|---|---|---|
| **A. Code already merged** | `main` `e53a9bca3cc8d079ad2aa8885a94ceff3b60b7bf` | Merged and CI green: Windows installer 45792818441, GST 45792818462 and Zoho 45792818547 all pass. **Not deployed.** |
| **B. Production state verified from metadata** | Read-only queries of 2026-11-24 (`docs/security/evidence/production-closeout-*`), analyzed against `e53a9bc` | **Not fresh.** It must be refreshed with `OPERATOR_INSPECTION_HANDOFF.md` before authorization |
| **C. Proposed database changes** | `docs/release/rollout-manifest.json` (87 files, SHA-256 pinned) | Rehearsed only on a local production-*shaped* stand-in |
| **D. Proposed deployment / features** | Release `e53a9bc` code; no feature flags | Not started |

Live production today: Vercel deployment `dpl_DuxaJKQJeGpyBYHaFVjdABi2NKdq` (`satvaseekr-p7qf367dr`), built from `main` `8a84da0` on 2026-11-19. Database: Supabase `hedaspnaeqwekzdeuukd` (identity per 2026-11-24 metadata; confirmation pending, see handoff §1).

## 1. Target state (2026-11-24 baseline, to be refreshed)

From `scripts/release/target-migration-analysis.ts`, which replays all 191 merged files and attributes each table, column, function body and policy to its file, compared with the production catalog (`docs/release/target-analysis-baseline-20261124.json`):

- **001–104: in effect.** 101 files are applied (51 exactly as written, 50 later superseded by a newer body). This matches the `8a84da0` schema the live app was built against. Effects are present even though production's history table records only 16 rows (`20261119065257`–`20261119065544` = 090–104 plus a 021 repair, each wrapped in a 64-byte timeout envelope). 001–089 have **no history rows**.
- **Known historical differences (not part of this rollout):**
  - `017_accounting_outbox`: all 49 effects absent (4 tables, outbox trigger function, constraints, indexes). No later migration depends on them, but `lib/integrations/accounting/repository.ts` does, so the accounting-sync integration is already non-functional in production. **Separate decision.** #38's draft gap patch (`docs/integration/evidence/migration-reconciliation-draft-gap.sql`, sha256 `19da85eb…`) is an unapproved, unversioned test artifact.
  - `020`: training-example index absent; `data_use` default differs (`business_improvement` vs `withheld`). Separate decision with 017.
  - `007`: two client insert policies (`businesses_insert_authenticated`, `user_profiles_insert_self_owner`) absent. The app provisions through the service-role `create_owner_workspace`, so the plan keeps them absent unless approved.
  - Production-only `rls_auto_enable()` with the `ensure_rls` event trigger: RLS is on for every public table (0 without RLS) and is auto-enabled on new ones. Tables created by this rollout will therefore get RLS automatically. That's compatible, because the application uses the service role.
- **105–118 and all 73 timestamped files: not applied.** 58 have all effects absent, 26 only show older bodies of functions they replace, and 3 are grant-only.
- **Stock-security correction (#37, `20261124064921`): not applied.** `apply_stock_delta` is executable by `anon` and `authenticated`, both stock views are client-readable, and `candidateRecorded=false`. This is the open P0 described in `docs/security/`.
- **Vercel production environment:** none of the 12 Vision/research flags is set (`THREADFLO_MOTIF_*`, `THREADFLO_VISION_*`, `THREADFLO_GUIDED_CAPTURE`, `THREADFLO_REGION_SPECIALISTS`, `THREADFLO_DESIGN_REVIEW`, `THREADFLO_PERSISTENT_MODELS`, …). Checked by variable name only.

## 2. Migration-history discrepancy (separate resolution)

`supabase db push` must **not** be used. The CLI would see 001–104 as unrecorded and try to replay them, and would treat the 16 renamed rows as remote-only. This plan instead uses `scripts/release/apply-release-package.ts`, which applies only the manifest files and records each one's own version, name and executed SQL in the same transaction. That matches how 090–104 were recorded. Backfilling rows for 001–089 (or a CLI `migration repair`) is a **separate, optional** history-repair decision, needed only before anyone uses the CLI against production again. It is not part of this rollout.

## 3. Exact proposed sequence

**Phase 0: prerequisites (no mutation)**
1. The operator returns fresh output from both pinned queries (handoff). Rerun the analysis, and stop if any manifest file is no longer "not applied" or any applied file drifted.
2. Confirm that a backup or PITR restore point exists and that restore has been tested. Name a restore operator, a deployment operator and a change window. (#37's runbook lists these as blocking prerequisites; none was verified on 2026-11-24.)
3. **Rehearsal on an isolated restored copy** (a new Supabase project restored from the production backup, or a PITR clone; not the inactive staging project, and never production):
   - a. Run `docs/release/preflight-readonly.sql`. Every `*_violations` must be 0.
   - b. Phase 1 and Phase 2 below with `apply-release-package.ts --execute --authorized-ref=<rehearsal ref>`. Record per-file durations, especially the `production_plan_allocations` backfill and constraint validation on `sales_orders`, `sales_receipts` and `bridge_financial_outbox`, to size `--statement-timeout`.
   - c. Post-checks: `scripts/integration/security-posture.sql`, the pinned closeout and catalog queries plus the target analysis (every manifest file must read applied), and the full Sales wrapper chain.
   - d. **New app `e53a9bc` against the rehearsal:** `scripts/integration/real-auth-acceptance.cjs` (real Auth, PostgREST, RLS, More), plus Purchase, Sales→Production O28/O43, Production amendment and Sales finance journeys with synthetic accounts.
   - e. **Old app `8a84da0` against the migrated rehearsal schema** (transition and rollback compatibility): sign in, record a sale, a purchase inward, a Job Issue/Receive and a transfer. Signature compatibility is already checked locally (all 89 RPCs the old app calls keep their names and signatures). Behaviour under the new guards is not verified yet.

**Phase 1: security (independent, may go first and on its own)**
4. `apply-release-package.ts --phase=security --execute --authorized-ref=hedaspnaeqwekzdeuukd` applies only `20261124064921_production_stock_security_remediation.sql` (sha256 `aea64986…`, unchanged since #37's review), following `docs/security/PRODUCTION_SECURITY_OPERATOR_RUNBOOK.md`. Then verify: anon/authenticated `apply_stock_delta` EXECUTE false, service true, views client-unreadable (closeout query).

**Phase 2: forward schema (inside the change window, immediately before release)**
5. `preflight-readonly.sql` on the target: all violations 0.
6. `apply-release-package.ts --phase=forward --execute --authorized-ref=hedaspnaeqwekzdeuukd [--statement-timeout=<from rehearsal>]`. 86 files in manifest order, one transaction each. It stops at the first failure with that file rolled back and nothing recorded, and a re-run resumes after the last recorded file.
7. Post-migration verification: rerun the closeout and catalog queries, the target analysis (all 87 applied, no unexpected drift), `security-posture.sql` (no client access to RLS-less tables or definer views; stock service-only) and the Sales wrapper chain.

**Phase 3: application release**
8. Remove `"main": false` from `vercel.json` in a one-line PR to `main`. Its merge commit is the release; its application code is identical to `e53a9bc` and Vercel builds it to Production. Alternative: a manual production deployment of `e53a9bc` from the Vercel dashboard, which keeps the hold in place.
9. Smoke test on production with an owner account: sign-in, Purchase home, Sales Orders, Production orders, More masters. Watch error rates for 30 minutes.

**Phase 4: feature activation: none.** Vision capabilities stay off (no flags set). Activating any of them needs its own approval. Research status remains `NOT_EVALUATED`. The garment pipeline has a known model failure: `test:garment-integration` doesn't get `colour.primary='green'` for the fixture kurta. Visual parity is confirmed only for the O28/O43 "Edit ›" control and the More/Production action styles that were rendered. Print labels, price editor, code review and the contact choice sheet have a passing code rule only.

## 4. Data preflight (why `preflight-readonly.sql` exists)

Only four pre-existing production tables are constrained or backfilled by the package:
- `20261120230039`: new check on `bridge_financial_outbox.kind`.
- `20261123085927`: new check on `sales_receipts.mode`; `sales_orders` gains two columns with constant defaults (metadata-only in PG17).
- `20261123084953`: backfills `production_plan_allocations` from `production_orders.document` with `::uuid`/`::integer` casts and sales-order references.

Every other constraint targets a table the package itself creates. `20261125035549` updates `storage.buckets` MIME configuration only.

## 5. Transition compatibility

- **Migrated schema, old app (between Phase 2 and Phase 3):** every RPC `8a84da0` calls keeps its signature. New Sales guards (whole-piece invoicing, unit checks, link protection, exact-variant checkout) may refuse old-app requests they consider unsafe; that is to be measured in rehearsal 3e. Keep Phase 2 → Phase 3 within one window to minimise this exposure.
- **New app, old schema: incompatible** (it needs RPCs/tables from the package). Never release before Phase 2 completes.

## 6. Recovery

- **Phase 1 failure:** the file is one transaction, so nothing changes. If problems appear after a successful apply, follow #37's runbook rollback (re-grant), only with owner approval.
- **Phase 2 failure:** the failing file rolls back and earlier files remain, all additive. Either fix forward and re-run (the runner resumes), or stay on the old app (supported only if rehearsal 3e passed). Restoring the database from backup is the last resort, because it discards writes made since the restore point.
- **Phase 3 failure:** use Vercel Instant Rollback to `dpl_DuxaJKQJeGpyBYHaFVjdABi2NKdq` (valid only if rehearsal 3e passed), then re-add `"main": false`.
- Prefer forward corrections or feature disablement over destructive schema rollback, and preserve all operational records.

## 7. Evidence already produced (local only)

- `docs/release/target-analysis-baseline-20261124.json`: per-file classification against the 2026-11-24 production catalog.
- `docs/release/evidence/local-rehearsal/`: the package on a production-shaped stand-in (001–104, then #38's reconstruction overlay of observed production differences, then the 16 history rows). All 87 applied with history rows (103 total), the re-run is a no-op, the wrapper chain is complete, and posture is clean. Empty data: **not** a substitute for the restored-copy rehearsal.
- `scripts/release/apply-release-package.ts`: dry run by default; refuses hosted writes without a matching `--authorized-ref`; verifies file hashes against the manifest and that migrations equal `e53a9bc`.

## 8. Authorization requested next

1. Operator inspection (handoff), read-only.
2. Creation of an isolated restored copy of production for rehearsal, and execution of steps 3a–3e on it.
3. After 1–2 pass: Phase 1 on production (may be separate and earlier).
4. Phases 2–3 in a named change window, with the named backup/restore and deployment operators.

## 9. Migration list (manifest order)

| # | File | Area | SHA-256 (first 12) | Nov-24 baseline |
|---:|---|---|---|---|
| 1 | `20261124064921_production_stock_security_remediation.sql` | Security | `aea64986ddb6` | no catalog signal |
| 2 | `105_vision_capture_sessions.sql` | Vision 105–118 | `32ac4c5ca789` | partial or drift |
| 3 | `106_vision_region_observations.sql` | Vision 105–118 | `2a7cd2db8b67` | missing |
| 4 | `107_vision_region_specialist_evidence.sql` | Vision 105–118 | `a9103bb5815b` | missing |
| 5 | `108_vision_motif_reference_gallery.sql` | Vision 105–118 | `53dd9a7933b9` | missing |
| 6 | `109_vision_motif_identities.sql` | Vision 105–118 | `9aecf11d130a` | missing |
| 7 | `110_vision_evaluation_learning.sql` | Vision 105–118 | `691bfcacec72` | missing |
| 8 | `111_vision_product_motif_links.sql` | Vision 105–118 | `54028cb1ceee` | missing |
| 9 | `112_vision_verified_evaluation.sql` | Vision 105–118 | `e1765b92590f` | missing |
| 10 | `113_vision_attribute_promotions.sql` | Vision 105–118 | `a1e880facc0b` | missing |
| 11 | `114_vision_verified_evaluation_trust.sql` | Vision 105–118 | `6e46944c448c` | missing |
| 12 | `115_vision_function_grants.sql` | Vision 105–118 | `1914620b6351` | no catalog signal |
| 13 | `116_vision_live_gallery_eligibility.sql` | Vision 105–118 | `993abe5f72c9` | missing |
| 14 | `117_vision_promotion_search_path.sql` | Vision 105–118 | `14c0fd3b4a04` | missing |
| 15 | `118_vision_snapshot_review_join.sql` | Vision 105–118 | `343de66a67cb` | missing |
| 16 | `20261120194245_purchase_receiving_completion.sql` | Purchase | `fae786455473` | partial or drift |
| 17 | `20261120195352_purchase_return_batches.sql` | Purchase | `470aa0731fb6` | partial or drift |
| 18 | `20261120202305_purchase_financial_adjustments.sql` | Purchase | `0b87beb96ef6` | partial or drift |
| 19 | `20261120221005_purchase_supplier_design_grouping.sql` | Purchase | `b29aea1b93b8` | partial or drift |
| 20 | `20261120222635_purchase_retained_unit_financial_basis.sql` | Purchase | `7d287a59bbe5` | missing |
| 21 | `20261120230039_purchase_amount_accounting_export.sql` | Purchase | `2b02e32cd3c4` | missing |
| 22 | `20261120233720_purchase_item_details_and_colours.sql` | Purchase | `dc40e4886517` | partial or drift |
| 23 | `20261122052428_production_incremental_receipts.sql` | Production | `7f7778ceb8c6` | partial or drift |
| 24 | `20261122052434_production_planning_allocations.sql` | Production | `f0177716de1a` | partial or drift |
| 25 | `20261122053021_production_transfer_completion.sql` | Production | `dbd0d18e3e5b` | partial or drift |
| 26 | `20261123084953_sales_v2_production_junction.sql` | Sales | `85532cf4dbb5` | missing |
| 27 | `20261123085926_sales_v2_financial_events.sql` | Sales | `0d5e44498026` | partial or drift |
| 28 | `20261123085927_sales_v2_fulfilment_events.sql` | Sales | `b6437aec9a79` | partial or drift |
| 29 | `20261123085928_sales_v2_customer_custody.sql` | Sales | `0436f6712ca3` | partial or drift |
| 30 | `20261123085929_sales_v2_reference_versions.sql` | Sales | `1968ba6264db` | partial or drift |
| 31 | `20261123122428_sales_v2_purchase_candidate_paging.sql` | Sales | `472121d60671` | missing |
| 32 | `20261123195359_sales_v2_invoice_index.sql` | Sales | `b42f93187ab1` | missing |
| 33 | `20261123203427_sales_v2_collection_documents.sql` | Sales | `4ab9f4016bca` | partial or drift |
| 34 | `20261123215819_sales_v2_order_worklist.sql` | Sales | `26ba589f7e49` | missing |
| 35 | `20261123223000_vision_independent_review_dataset.sql` | Vision Phase 7 | `ba45bc1cc8d8` | missing |
| 36 | `20261123223154_sales_v2_exact_variant_checkout.sql` | Sales | `0274a79fb89f` | partial or drift |
| 37 | `20261123224000_vision_worker_execution_evidence.sql` | Vision Phase 7 | `1bf851c3e88d` | missing |
| 38 | `20261123233955_sales_v2_initial_order_advance.sql` | Sales | `63ae06e7d0a4` | missing |
| 39 | `20261123235900_security_client_role_baseline.sql` | Security baseline | `c32e99f3c817` | no catalog signal |
| 40 | `20261124002517_sales_v2_receipt_price_binding.sql` | Sales | `c877df1eb2df` | missing |
| 41 | `20261124004435_sales_v2_initial_receipt_date_boundary.sql` | Sales | `72c5bec988b0` | missing |
| 42 | `20261124010020_sales_v2_order_attachments.sql` | Sales | `6359d1b2513a` | partial or drift |
| 43 | `20261124010625_sales_v2_optional_receipt_reference.sql` | Sales | `784203667b10` | missing |
| 44 | `20261124011425_sales_v2_kept_unit_corrections.sql` | Sales | `b5e3f2f7847a` | partial or drift |
| 45 | `20261124012836_sales_v2_order_plan_overview.sql` | Sales | `1122a7fdc4ad` | missing |
| 46 | `20261124015755_sales_v2_planned_instruction_snapshot.sql` | Sales | `5f84fed197b0` | missing |
| 47 | `20261124023934_more_approved_business_details.sql` | More | `24d2ab1bd161` | missing |
| 48 | `20261124024215_more_read_models.sql` | More | `e246abdd9bae` | missing |
| 49 | `20261124025802_sales_v2_cancellation_review.sql` | Sales | `4f9178fd4d10` | partial or drift |
| 50 | `20261124030026_more_contact_audit.sql` | More | `13efc2cbe68f` | missing |
| 51 | `20261124032337_sales_v2_fulfilment_source_projection.sql` | Sales | `2556f50cabf2` | missing |
| 52 | `20261124033122_more_future_price_guard.sql` | More | `35f81070b3d4` | partial or drift |
| 53 | `20261124040914_sales_v2_handover_confirmation.sql` | Sales | `ceda82abd65d` | missing |
| 54 | `20261124044756_sales_v2_held_delivery_choice.sql` | Sales | `bf0c3f2389db` | missing |
| 55 | `20261124050104_sales_v2_reservation_balances.sql` | Sales | `075a5cb87513` | missing |
| 56 | `20261124051529_sales_v2_order_advance_ledger.sql` | Sales | `4b6a8f993831` | missing |
| 57 | `20261124053318_sales_v2_reserved_checkout_guards.sql` | Sales | `d5227d3b9e4a` | missing |
| 58 | `20261124054558_sales_v2_quantity_unit_aliases.sql` | Sales | `0fa463098243` | partial or drift |
| 59 | `20261124061409_sales_v2_order_piece_paging.sql` | Sales | `64dbfbe59e7a` | missing |
| 60 | `20261124064044_sales_v2_optional_refund_reference.sql` | Sales | `2af485a397dd` | missing |
| 61 | `20261124064935_sales_v2_return_documents.sql` | Sales | `602d0987d31c` | partial or drift |
| 62 | `20261124072348_purchase_supplier_creation.sql` | Purchase | `4ef6faead9de` | missing |
| 63 | `20261124072533_sales_v2_aftercare_source_identity.sql` | Sales | `f4533348283d` | missing |
| 64 | `20261124073226_purchase_credit_evidence_targets.sql` | Purchase | `f2e35535e3f8` | missing |
| 65 | `20261124073300_production_preferred_worker_plan.sql` | Production | `57bac942b77a` | missing |
| 66 | `20261124075506_sales_v2_customer_custody_receipts.sql` | Sales | `db28dd56d328` | missing |
| 67 | `20261124080359_sales_v2_checkout_collection_documents.sql` | Sales | `2dd76f0e02ae` | missing |
| 68 | `20261124081955_sales_v2_customer_account_projection.sql` | Sales | `d07f6aeb3d54` | partial or drift |
| 69 | `20261124082744_sales_v2_invoice_index_adjustment_source.sql` | Sales | `8b1c49158548` | missing |
| 70 | `20261124093950_sales_v2_source_comparison_reads.sql` | Sales | `ecb7f138906f` | missing |
| 71 | `20261124095034_production_reviewed_output_identities.sql` | Production | `48340c5ee099` | partial or drift |
| 72 | `20261124100639_production_execution_attachments.sql` | Production | `3d9e95ab6865` | missing |
| 73 | `20261124110444_sales_v2_worklist_reservation_projection.sql` | Sales | `d6c5c177f0f2` | missing |
| 74 | `20261124125013_sales_customer_service_worklist.sql` | Sales | `1311d680f236` | missing |
| 75 | `20261124213808_sales_v2_order_link_guard_reconciliation.sql` | Sales | `9bc2509ffd24` | missing |
| 76 | `20261124213943_sales_v2_advance_aftercare.sql` | Sales | `8af8d4722908` | partial or drift |
| 77 | `20261124214554_sales_v2_source_lot_reservations.sql` | Sales | `bc3e8cf37768` | partial or drift |
| 78 | `20261124215002_sales_v2_return_balance_first.sql` | Sales | `17266e0e22e1` | partial or drift |
| 79 | `20261124220511_sales_v2_advance_management_transfers.sql` | Sales | `d63a77114671` | missing |
| 80 | `20261125001156_purchase_atomic_return_financial_fence.sql` | Purchase | `3e5dd0318f39` | missing |
| 81 | `20261125024447_production_transfer_search.sql` | Production | `5eb1599c90e3` | missing |
| 82 | `20261125032830_production_order_progress_reads.sql` | Production | `a1a4f9fce08c` | missing |
| 83 | `20261125035549_production_private_plan_media.sql` | Production | `986b8c2bfafe` | missing |
| 84 | `20261125040344_production_transfer_private_evidence.sql` | Production | `9b5eaba56cd0` | missing |
| 85 | `20261125041621_production_bounded_demand_reads.sql` | Production | `32b12be65fa3` | missing |
| 86 | `20261125050958_production_order_amendments.sql` | Production | `d31ade82f189` | missing |
| 87 | `20261125061724_sales_v2_approved_production_edits.sql` | Sales | `e39a0d3a1777` | missing |

Excluded and why: see `rollout-manifest.json` → `excluded` (001–104 in effect; 017/020 gap and 007 policies are separate decisions).

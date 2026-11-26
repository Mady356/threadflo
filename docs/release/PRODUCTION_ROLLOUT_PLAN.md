# Production rollout plan — release packet (revision 2)

**Status: proposal. No hosted change has been made. Production execution and deployment are not authorized.** The automatic production deployment hold (`vercel.json` `git.deploymentEnabled.main: false`) stays in place.

| | Source | State |
|---|---|---|
| **A. Code merged** | `main` `e53a9bca3cc8d079ad2aa8885a94ceff3b60b7bf` | CI green (Windows 45792818441, GST 45792818462, Zoho 45792818547). **Not deployed.** |
| **B. App → database target** | Public JS of the live build (`app.threadflo.in`) | **Confirmed:** compiled `NEXT_PUBLIC_SUPABASE_URL` host is `hedaspnaeqwekzdeuukd.supabase.co` (evidence: `evidence/target-confirmation-20261126.json`). The Vercel Production variable hasn't been modified in 60 days. The operator still confirms the project identity (handoff §1) |
| **C. Production metadata** | Operator output of the two pinned queries | **PENDING.** The 2026-11-24 analysis is **historical** (`historical/target-analysis-20261124.json`) and is not used to authorize anything |
| **D0. Restored-copy rehearsal** | `RESTORED_COPY_REHEARSAL.md` | Approved in principle; **blocked** on fresh metadata, a backup/restore source and a destination decision |
| **D. Proposed database changes** | `rollout-manifest.json`, **to be built** by `scripts/release/build-manifest.ts` from the fresh operator output | The rehearsal manifest (built the same way from a production-shaped stand-in) gives the same 87-file package as the historical analysis |
| **E. Proposed deployment / features** | Release `e53a9bc` code; no feature flags | Not started |

Live production today: Vercel `dpl_DuxaJKQJeGpyBYHaFVjdABi2NKdq` (`satvaseekr-p7qf367dr`, from `main` `8a84da0`, 2026-11-19).

## 1. What the historical (2026-11-24) analysis showed, pending refresh

- 001–104 in effect; production history records only 16 renamed rows (090–104 plus a 021 repair). 001–089 have none.
- Separate decisions, not in this package:
  - **017:** accounting outbox absent. The accounting-sync integration already depends on it.
  - **020:** training index absent, default differs.
  - **007:** two client insert policies absent.
- `ensure_rls` event trigger with `rls_auto_enable()`: RLS is auto-enabled on every new public table.
- 105–118 and all 73 timestamped files are not applied. #37's stock-security correction is not applied (P0 open).
- No Vision/research flags are set in Vercel Production.

## 2. Release tooling (local, tested)

| Tool | Role |
|---|---|
| `target-migration-analysis.ts` | Replays all 191 files and attributes catalog effects per file. Classifies the target as applied / applied-then-superseded / not-applied-replaces-existing / missing / no-catalog-signal / partial |
| `build-manifest.ts` | From the **fresh** pinned outputs: refuses if any candidate is partially applied or its version is already recorded. Pins file SHA-256, the exact recordable SQL (envelope included), each file's expected catalog effects, the target (ref, host, port 5432, database) and both baseline files (SHA-256 + timestamp) |
| `apply-release-package.ts` | Dry run by default; refuses before any write if any check fails. The checks: target binding (manifest host/port/user/ref equal to `--authorized-ref`; direct connection only, no pooler; TLS verify-full with the project root CA; baseline ≤ 24 h old; baseline files unmodified). History (baseline rows unchanged, no unknown rows, recorded release rows carry the approved name, creator and exact SQL representation, and form a contiguous prefix). Schema (live catalog = baseline + effects of the recorded prefix). Phase gate (forward requires the security file recorded **and** effective privileges verified). It holds an exclusive advisory lock. Per file: one transaction with the history row. Exit codes: 0 ok, 1 refused, 2 confirmed rollback (COMMIT never sent), **3 commit outcome unknown** (reconciled automatically on restart from history + catalog), 4 concurrent runner |
| `preflight-readonly.sql` | Aggregate-only data checks for the four pre-existing tables the package constrains or backfills (below) |
| `test:release:runner` | Failure tests: dry run writes nothing; forward refused before security and when security regresses; version collision; mismatched recorded SQL; out-of-order history; schema drift; unknown or changed history rows; wrong database/host/pooler/ref; missing CA; stale or altered baseline; history-insert failure (whole file rolls back, resume completes); interrupted COMMIT before and after the server committed (UNKNOWN, then reconciled both ways); concurrent runner |
| `test:release:preflight` | 15 legacy-data cases. Each is flagged by the preflight and makes the real migration fail; valid data passes both |
| `local-target-rehearsal.sh` | Full flow on a production-shaped stand-in (below) |

## 3. Data preflight (must be all-zero violations before the forward phase)

From `20261123084953` (the allocation backfill and its guard) and the two new checks:
- **Casts:** item, line and Sales Order are UUIDs; revision, quantity and invoiced values are numeric.
- **Ranges:** `source_revision` is an integer in 1..2147483647; 0 < quantity ≤ 1,000,000 (rounding to 3 decimals is reported separately); invoiced baseline ≥ 0; snapshot is an object.
- **Uniqueness:** (order, item) is unique.
- **Ownership:** the Sales Order belongs to the same business, group and entity.
- **Line:** the referenced Sales Order line exists.
- **Check constraints:** `sales_receipts.mode` and `bridge_financial_outbox.kind` values are within the new allowed lists.

Row counts are reported to size lock windows.

## 4. The package is not purely additive

Of the 87 files, **28 replace existing production functions or alter existing tables** (table in §10), and several add triggers to existing tables. Examples: the Sales visit/order command wrappers, `commit_production_workspace`, `commit_godown_transfer`, `plan_sales_order`, `preview_retail_purchase`, `party_account_read`, and columns and checks on `sales_orders`, `business_groups`, `company_entities`, `external_parties`, `purchase_returns`. Compatibility of the old app with the **fully** migrated schema (signatures of all 89 RPCs `8a84da0` calls are preserved) says nothing about any intermediate state. **The old app must not serve traffic against a partially migrated schema.**

## 5. Change-window write pause (proposed; not activated; needs authorization)

The full writer inventory and procedure are in **`WRITER_INVENTORY_AND_PAUSE.md`**. In summary:
- **Firewall:** a Vercel Firewall rule denying **all methods** on `/api/*`. Non-GET alone is not enough, because some GET routes call RPCs.
- **Workers:** stop the direct-to-database workers (`garment-worker`, `mac-photo-worker`).
- **Schedulers:** pause the Bridge cloud worker's scheduler and keep the telemetry prune out of the window.
- **Operators:** freeze dashboard/SQL access for everyone except the release operator.
- **Optional:** disable new Auth sign-ups.

Supabase Auth (sign-ins, token refresh) and uploads through already-issued signed URLs (2 h) **bypass** the firewall and continue. In-flight requests finish or fail on their own; the drain check waits for them.

The drain check (no active application sessions, equal write counters 60 s apart) is evidence of quiescence, **not proof**. A restore to the restore point loses no application-table writes from the paused writers. It **does** revert Auth/session changes made after the timestamp and leaves orphan Storage objects (details in the inventory, §3).

## 6. Exact proposed sequence

**Phase 0: prerequisites (no mutation)**
1. Operator returns `production-closeout-YYYYMMDD.json` and `production-catalog-YYYYMMDD.json` and confirms the target (handoff). Run `target-migration-analysis.ts`; compare with the historical analysis; build `rollout-manifest.json` with `build-manifest.ts --ref=hedaspnaeqwekzdeuukd --exclude=007_…,017_…,021_…`. Stop on any partial file, unknown history row or package change. Rebuild within 24 h of execution.
2. Backup/PITR confirmed and restore tested. Name the restore operator, deployment operator and window; obtain the project root CA certificate for `--ca-file`.
3. **Rehearsal on an isolated restored copy** (new project restored from a production backup / PITR clone):
   - a. Preflight.
   - b. Phases 1–2 below with `--authorized-ref=<rehearsal ref>`, recording per-file durations to size `statement_timeout`. If it must change, rebuild the manifest, because the timeout is part of the approved SQL.
   - Setup, isolation and sanitisation per `RESTORED_COPY_REHEARSAL.md` (`rehearsal-sanitize.sql`, fresh test keys, no workers/webhooks/SMTP).
   - c. **Interruption drill:** use `--test-fault` (loopback only), or kill the session in the middle of a function-replacing file. Practise both (A) resume and (B) restore to the restore point.
   - d. Post-checks.
   - e. New app `e53a9bc` acceptance on the rehearsal copy (real Auth/RLS, Purchase, Sales→Production, amendments, finance).
   - f. Old app `8a84da0` against the **fully** migrated copy, as an informational fallback only.

**Phase 1: security** (may be a separate, earlier window; old-app compatible per #37's review and tests)
4. `--phase=security --execute`: applies `20261124064921` only (sha256 `aea64986…`), then verifies stock EXECUTE and view SELECT are service-only.

**Phase 2: forward** (single window, writes paused per §5)
5. Write pause, then quiescence check, then restore point, then preflight (all zero).
6. `--phase=forward --execute`: 86 files.
   - **Exit 2:** that file is confirmed rolled back. Decide: fix the cause and resume, or abort to the restore point.
   - **Exit 3:** rerun the same command; it reconciles the unknown commit from history and catalog before anything else.
   - **Any other refusal:** stop.
7. Post-checks: pinned queries, analysis (all 87 applied, no drift), `security-posture.sql`, Sales wrapper chain.

**Phase 3: release** (still inside the window)
8. Deploy `e53a9bc`: a one-line PR removing `"main": false` (its merge deploys identical application code), or a manual Vercel production deployment of `e53a9bc` with the hold left in place.
9. Smoke test on production as owner, then remove the Firewall rule, restart workers and re-enable the prune. Monitor for 30 min.

**Phase 4: feature activation: none.** Vision stays off. Research remains `NOT_EVALUATED`; the garment colour failure (`test:garment-integration`, no `colour.primary='green'`) and visual-parity limits (print labels, price editor, code review, contact choice sheet: code rule only) remain open.

## 7. Checkpoints and recovery

| Checkpoint | State | Allowed recovery |
|---|---|---|
| C0: before Phase 1 | Production as today | — |
| C1: after Phase 1 | Old app + security fix | Keep (old-app compatible); re-grant only per #37's runbook with owner approval |
| C2: Phase 2 started (any file *k*) | **Partially migrated; app writes paused** | (A) resume forward: the runner continues after the last recorded file; (B) restore to the C1 restore point (no application-table writes from paused writers are lost; Auth/session changes since the timestamp are reverted; see the inventory §3), then end the pause with the old app. **Never** end the pause with the old app on a partial schema |
| C3: Phase 2 complete | Fully migrated; old app still deployed; writes paused | Proceed to Phase 3, or (B) restore if post-checks fail |
| C4: after release | New app live | Fix forward. Vercel Instant Rollback to `dpl_DuxaJKQ…` only if rehearsal 3f passed; otherwise restore (data written since the pause ended would be lost, so treat as last resort) |

The runner never reports an interrupted COMMIT as rolled back: exit 3 means unknown, and the next run decides it from the recorded history row (written in the same transaction) and the catalog.

## 8. Local evidence

- **`evidence/local-rehearsal/`** (production-shaped stand-in; empty data):
  - The fresh baseline captured with both pinned queries gives a manifest **identical** to the package from the historical production analysis (87 files).
  - Preflight is clean, and forward is refused before security.
  - Security is applied, then a restore point is taken.
  - The forward phase was **interrupted at the backfill COMMIT** (exit 3, 25 recorded). Resume reconciled and applied 62; the re-run is a no-op.
  - The restore point equals baseline + security exactly.
  - Final posture is clean and the wrapper chain is complete.
- `historical/`: the 2026-11-24 analysis, the format-1 manifest and the first rehearsal (superseded).
- `test:release:runner`, `test:release:preflight`: PASS.

## 9. Authorizations requested next

1. Operator inspection (read-only), per the handoff.
2. A restored isolated copy of production and the §6 step 3 rehearsal.
3. The §5 write-pause controls for a named window, and Phases 1–3. Phase 1 can be authorized separately and earlier.

## 10. Package (rehearsal manifest; the production manifest is rebuilt from fresh data)

| # | File | Phase | SHA-256 (12) | Replaces existing functions / alters existing tables |
|---:|---|---|---|---|
| 1 | `20261124064921_production_stock_security_remediation.sql` | security | `aea64986ddb6` | additive |
| 2 | `105_vision_capture_sessions.sql` | forward | `32ac4c5ca789` | 2 fn |
| 3 | `106_vision_region_observations.sql` | forward | `2a7cd2db8b67` | additive |
| 4 | `107_vision_region_specialist_evidence.sql` | forward | `a9103bb5815b` | additive |
| 5 | `108_vision_motif_reference_gallery.sql` | forward | `53dd9a7933b9` | additive |
| 6 | `109_vision_motif_identities.sql` | forward | `9aecf11d130a` | additive |
| 7 | `110_vision_evaluation_learning.sql` | forward | `691bfcacec72` | additive |
| 8 | `111_vision_product_motif_links.sql` | forward | `54028cb1ceee` | additive |
| 9 | `112_vision_verified_evaluation.sql` | forward | `e1765b92590f` | additive |
| 10 | `113_vision_attribute_promotions.sql` | forward | `a1e880facc0b` | additive |
| 11 | `114_vision_verified_evaluation_trust.sql` | forward | `6e46944c448c` | additive |
| 12 | `115_vision_function_grants.sql` | forward | `1914620b6351` | additive |
| 13 | `116_vision_live_gallery_eligibility.sql` | forward | `993abe5f72c9` | additive |
| 14 | `117_vision_promotion_search_path.sql` | forward | `14c0fd3b4a04` | additive |
| 15 | `118_vision_snapshot_review_join.sql` | forward | `343de66a67cb` | additive |
| 16 | `20261120194245_purchase_receiving_completion.sql` | forward | `fae786455473` | 3 fn |
| 17 | `20261120195352_purchase_return_batches.sql` | forward | `470aa0731fb6` | 1 fn, alters purchase_returns |
| 18 | `20261120202305_purchase_financial_adjustments.sql` | forward | `0b87beb96ef6` | 2 fn |
| 19 | `20261120221005_purchase_supplier_design_grouping.sql` | forward | `b29aea1b93b8` | 1 fn |
| 20 | `20261120222635_purchase_retained_unit_financial_basis.sql` | forward | `7d287a59bbe5` | additive |
| 21 | `20261120230039_purchase_amount_accounting_export.sql` | forward | `2b02e32cd3c4` | additive |
| 22 | `20261120233720_purchase_item_details_and_colours.sql` | forward | `dc40e4886517` | 1 fn |
| 23 | `20261122052428_production_incremental_receipts.sql` | forward | `7f7778ceb8c6` | 2 fn |
| 24 | `20261122052434_production_planning_allocations.sql` | forward | `f0177716de1a` | 1 fn |
| 25 | `20261122053021_production_transfer_completion.sql` | forward | `dbd0d18e3e5b` | 1 fn |
| 26 | `20261123084953_sales_v2_production_junction.sql` | forward | `85532cf4dbb5` | additive |
| 27 | `20261123085926_sales_v2_financial_events.sql` | forward | `0d5e44498026` | 5 fn |
| 28 | `20261123085927_sales_v2_fulfilment_events.sql` | forward | `b6437aec9a79` | 4 fn, alters sales_orders |
| 29 | `20261123085928_sales_v2_customer_custody.sql` | forward | `0436f6712ca3` | 1 fn |
| 30 | `20261123085929_sales_v2_reference_versions.sql` | forward | `1968ba6264db` | 1 fn |
| 31 | `20261123122428_sales_v2_purchase_candidate_paging.sql` | forward | `472121d60671` | additive |
| 32 | `20261123195359_sales_v2_invoice_index.sql` | forward | `b42f93187ab1` | additive |
| 33 | `20261123203427_sales_v2_collection_documents.sql` | forward | `4ab9f4016bca` | 1 fn |
| 34 | `20261123215819_sales_v2_order_worklist.sql` | forward | `26ba589f7e49` | additive |
| 35 | `20261123223000_vision_independent_review_dataset.sql` | forward | `ba45bc1cc8d8` | additive |
| 36 | `20261123223154_sales_v2_exact_variant_checkout.sql` | forward | `0274a79fb89f` | 1 fn |
| 37 | `20261123224000_vision_worker_execution_evidence.sql` | forward | `1bf851c3e88d` | additive |
| 38 | `20261123233955_sales_v2_initial_order_advance.sql` | forward | `63ae06e7d0a4` | additive |
| 39 | `20261123235900_security_client_role_baseline.sql` | forward | `c32e99f3c817` | additive |
| 40 | `20261124002517_sales_v2_receipt_price_binding.sql` | forward | `c877df1eb2df` | additive |
| 41 | `20261124004435_sales_v2_initial_receipt_date_boundary.sql` | forward | `72c5bec988b0` | additive |
| 42 | `20261124010020_sales_v2_order_attachments.sql` | forward | `6359d1b2513a` | 1 fn |
| 43 | `20261124010625_sales_v2_optional_receipt_reference.sql` | forward | `784203667b10` | additive |
| 44 | `20261124011425_sales_v2_kept_unit_corrections.sql` | forward | `b5e3f2f7847a` | 2 fn |
| 45 | `20261124012836_sales_v2_order_plan_overview.sql` | forward | `1122a7fdc4ad` | additive |
| 46 | `20261124015755_sales_v2_planned_instruction_snapshot.sql` | forward | `5f84fed197b0` | additive |
| 47 | `20261124023934_more_approved_business_details.sql` | forward | `24d2ab1bd161` | alters business_groups/company_entities |
| 48 | `20261124024215_more_read_models.sql` | forward | `e246abdd9bae` | additive |
| 49 | `20261124025802_sales_v2_cancellation_review.sql` | forward | `4f9178fd4d10` | 1 fn |
| 50 | `20261124030026_more_contact_audit.sql` | forward | `13efc2cbe68f` | alters external_parties |
| 51 | `20261124032337_sales_v2_fulfilment_source_projection.sql` | forward | `2556f50cabf2` | additive |
| 52 | `20261124033122_more_future_price_guard.sql` | forward | `35f81070b3d4` | 2 fn |
| 53 | `20261124040914_sales_v2_handover_confirmation.sql` | forward | `ceda82abd65d` | additive |
| 54 | `20261124044756_sales_v2_held_delivery_choice.sql` | forward | `bf0c3f2389db` | additive |
| 55 | `20261124050104_sales_v2_reservation_balances.sql` | forward | `075a5cb87513` | additive |
| 56 | `20261124051529_sales_v2_order_advance_ledger.sql` | forward | `4b6a8f993831` | additive |
| 57 | `20261124053318_sales_v2_reserved_checkout_guards.sql` | forward | `d5227d3b9e4a` | additive |
| 58 | `20261124054558_sales_v2_quantity_unit_aliases.sql` | forward | `0fa463098243` | 1 fn |
| 59 | `20261124061409_sales_v2_order_piece_paging.sql` | forward | `64dbfbe59e7a` | additive |
| 60 | `20261124064044_sales_v2_optional_refund_reference.sql` | forward | `2af485a397dd` | additive |
| 61 | `20261124064935_sales_v2_return_documents.sql` | forward | `602d0987d31c` | 2 fn |
| 62 | `20261124072348_purchase_supplier_creation.sql` | forward | `4ef6faead9de` | additive |
| 63 | `20261124072533_sales_v2_aftercare_source_identity.sql` | forward | `f4533348283d` | additive |
| 64 | `20261124073226_purchase_credit_evidence_targets.sql` | forward | `f2e35535e3f8` | additive |
| 65 | `20261124073300_production_preferred_worker_plan.sql` | forward | `57bac942b77a` | additive |
| 66 | `20261124075506_sales_v2_customer_custody_receipts.sql` | forward | `db28dd56d328` | additive |
| 67 | `20261124080359_sales_v2_checkout_collection_documents.sql` | forward | `2dd76f0e02ae` | additive |
| 68 | `20261124081955_sales_v2_customer_account_projection.sql` | forward | `d07f6aeb3d54` | 1 fn |
| 69 | `20261124082744_sales_v2_invoice_index_adjustment_source.sql` | forward | `8b1c49158548` | additive |
| 70 | `20261124093950_sales_v2_source_comparison_reads.sql` | forward | `ecb7f138906f` | additive |
| 71 | `20261124095034_production_reviewed_output_identities.sql` | forward | `48340c5ee099` | 1 fn |
| 72 | `20261124100639_production_execution_attachments.sql` | forward | `3d9e95ab6865` | additive |
| 73 | `20261124110444_sales_v2_worklist_reservation_projection.sql` | forward | `d6c5c177f0f2` | additive |
| 74 | `20261124125013_sales_customer_service_worklist.sql` | forward | `1311d680f236` | additive |
| 75 | `20261124213808_sales_v2_order_link_guard_reconciliation.sql` | forward | `9bc2509ffd24` | additive |
| 76 | `20261124213943_sales_v2_advance_aftercare.sql` | forward | `8af8d4722908` | 1 fn |
| 77 | `20261124214554_sales_v2_source_lot_reservations.sql` | forward | `bc3e8cf37768` | 1 fn |
| 78 | `20261124215002_sales_v2_return_balance_first.sql` | forward | `17266e0e22e1` | 1 fn |
| 79 | `20261124220511_sales_v2_advance_management_transfers.sql` | forward | `d63a77114671` | additive |
| 80 | `20261125001156_purchase_atomic_return_financial_fence.sql` | forward | `3e5dd0318f39` | additive |
| 81 | `20261125024447_production_transfer_search.sql` | forward | `5eb1599c90e3` | additive |
| 82 | `20261125032830_production_order_progress_reads.sql` | forward | `a1a4f9fce08c` | additive |
| 83 | `20261125035549_production_private_plan_media.sql` | forward | `986b8c2bfafe` | additive |
| 84 | `20261125040344_production_transfer_private_evidence.sql` | forward | `9b5eaba56cd0` | additive |
| 85 | `20261125041621_production_bounded_demand_reads.sql` | forward | `32b12be65fa3` | additive |
| 86 | `20261125050958_production_order_amendments.sql` | forward | `d31ade82f189` | additive |
| 87 | `20261125061724_sales_v2_approved_production_edits.sql` | forward | `e39a0d3a1777` | additive |

Excluded: 001–104 (in effect), 007 policies, 017/020 gap, 021 repair (already recorded as `20261119065544`).

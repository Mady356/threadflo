# Threadflo — P1-5 and P1-6 integrated backend acceptance

> The opening acceptance and sections1–9 preserve the earlier hosted audit. The stabilization update immediately below and [Phase7 ledger](PHASE7_TEST_REPORT.md) are the current results; production security has since been checked and failed.

Tested 2026-11-23 (IST evening; UTC timestamps in the evidence files). Branch `integration/vision-p1-5-p1-6`, built on PR #32 (`60ddbc6`). Nothing was merged to `main`, deployed, or written to staging (`zfxfdnwidxkwbznmnwoy`) or production (`hedaspnaeqwekzdeuukd`).

**Verdict: CONDITIONAL.**
- **P1-5 is CONDITIONAL PASS.** The Vision journey passes signed in against real Supabase Auth, PostgREST, Storage and the DINOv2 worker, through the real Next.js API and, for the screens listed in §5, a real browser. Two items stay NOT TESTED in the browser: camera capture (the browser pane blocks the camera), and drawing with the motif-family picker plus the promotion request form (those were driven through the API).
- **P1-6 is PASS for the integrated set (#32, #23, #29, #21).** Their 137 migrations apply in one order on an isolated hosted database. **Owner decision (2026-11-23): #29 Sales V2 is authoritative; #16 is superseded** and will not land as-is. Those guarantees are now implemented and tested on V2; see the current stabilization update below. The 137-migration hosted result is historical. Suite caveats are in §9 (one baseline failure, one not run).
- **Controlled pilot: NO-GO until the owner actions in §10.** Three Critical/High database exposures were found in the shared schema (S1–S3). They are fixed and verified on the test project only, and staging/production exposure was **NOT TESTED**.

## Current stabilization update — 23 November 2026 (Los Angeles)

The original hosted evidence below is preserved as historical. Current work is on isolated branch `codex/vision-phase7-real-garment-validation`, based on this report's reviewed head `d7ab9fb`, with PR #35 `5344381` cherry-picked using `-x` as **`b04b7d5`**. Original PR branches are unchanged. [Draft PR #36](https://github.com/Mady356/threadflo/pull/36) targets this integration branch; it is not merged. [Phase 7 report](PHASE7_REAL_GARMENT_VALIDATION.md) and [exact test ledger](PHASE7_TEST_REPORT.md) record current scope, evidence and remaining gates.

- **Sales A is superseded; its migration/UI/tables/wrapper remain excluded.** All six guarantees now have Sales V2 implementations and database tests: immutable checkout source links; demand/exact-lot caps; explicit unit families and whole-unit rules; native two-actor final-invoice race; immutable invoiced source matches; exact ready-piece barcode lookup beyond 200 rows. The existing reserve and invoice commands remain authoritative.
- **142 canonical migrations** (118 numbered +24 timestamped) now include the PR #35 guard plus unit, barcode, independent-review/dataset and worker-evidence additions. Guard → additions → security baseline is verified on disposable PostgreSQL17.11, with unchanged historical SQL and wrapper/security assertions. The populated migration witness preserves all rows across277 pre-existing public tables; [full ordered inventory](phase7-migration-inventory.json). No migration from this run was applied to any hosted project.
- **Current local HTTP API and actual barcode browser flow pass**, backed by disposable PostgreSQL. The development actor adapter is explicitly separate from the historical real Supabase Auth evidence below. Camera/hardware and current hosted JWT acceptance remain unverified.
- **Known failure remains:** `npm run test:sales:connected` returns `customer_scope_denied` on both current integration and untouched PR #29 `678ea02`. Production, Purchase, stock and security regressions have their exact results in the ledger. Full garment semantic processing also retains a documented local model timeout/colour assertion failure; no assertion is weakened.
- **Current actual-target read-only probe:** production catalog confirms client-executable SECURITY DEFINER `apply_stock_delta` plus client-readable owner-rights stock views (P0). No client-readable RLS-less table was found. Staging advisors were empty but its direct catalog was inaccessible; staging remains BLOCKED. See [metadata evidence](phase7-target-security-evidence.json); no hosted writes or stock function invocation occurred.
- **Pilot and production remain NO-GO.** Production security remediation and staging verification, approved migration history, independent real photographs/reviewers, authenticated full-journey/hardware and performance acceptance remain required. Phase 7 does not approve research or activate flags.

## 1. Environment

| Item | Value |
|---|---|
| Hosted test project | `ddteqtrpqmsmfklgbrov` (Threadflo-integration-test), PostgreSQL 17.12, pgvector 0.8.2, pooler user `postgres.ddteqtrpqmsmfklgbrov` |
| Identity checks before every hosted write | URL host, service-key JWT `ref`, pooler user, and a refusal guard in every script/psql wrapper. The Supabase MCP server disconnected mid-session, so identity came from these three, not from MCP. |
| Data in the project | Synthetic only: every Auth user is `p15-*@example.com`, every business and product is named `P1-5 …`, and photos are repository sample images |
| Application | `next dev` from this branch on `localhost:3150`, env from git-ignored `.env.disposable.local`; flags `GUIDED_CAPTURE, REGION_SPECIALISTS, MOTIF_GALLERY, MOTIF_IDENTITIES, MOTIF_COMMERCE, MOTIF_ATTRIBUTE_PROMOTION` on |
| Worker | `scripts/garment-worker.ts --once` per job, bound with `THREADFLO_EXPECTED_SUPABASE_REF`; pinned DINOv2 ViT-S/14 on Apple MPS |
| Tooling | Node 22.22.0, npm with `package-lock.json`, psql 17 against the pooler. The Supabase CLI is not installed, so migrations were applied file by file with `psql -v ON_ERROR_STOP=1` and recorded in `supabase_migrations.schema_migrations` (same table shape the CLI uses). |
| Local validation | Throwaway PG17 clusters via `scripts/vision-real-schema-harness.ts`, which now mirrors hosted: pgcrypto in `extensions`, plus a hosted search path |

**Default privileges.** The test project was created recently, and Supabase's newer default privileges gave tables created by `postgres` only `Dxtm` to client roles. About 160 migrations assume the older grant-all defaults, so on the first apply the service role could not read 114 of 252 tables. The project was reset once and replayed with the legacy defaults (`alter default privileges for role postgres in schema public grant all …`), which is what the local harness models and what older projects are presumed to have. **Check staging's `pg_default_acl` before applying** (§10).

## 2. Branches as verified on GitHub (2026-11-23)

| PR | Branch @ head | Base | Draft | Mergeable | Files vs main | Migrations | CI |
|---|---|---|---|---|---|---|---|
| #16 Sales A | `codex/complete-sales-phase-a@b00abaf` | main `8a84da0` | yes | yes | 52 | `20261119083811` | installer, isolated-acceptance fail |
| #21 Purchase | `codex/purchase-consolidated-figma@16c7af6` | main | yes | yes | 204 | 7 × `20261120…` | installer, isolated-acceptance fail |
| #23 Production | `codex/production-consolidated-figma@fe7cf6d` | main | yes | yes | 37 | 3 × `20261122…` | installer, isolated-acceptance fail |
| #29 Sales V2 | `codex/sales-v2-consolidated@678ea02` | #23 (contains `fe7cf6d` unchanged + 16 commits) | yes | yes | 214 | #23's 3 + 8 × `20261123…` | pass |
| #32 Vision | `codex/vision-phases1-6-integration-audit@60ddbc6` | `codex/vision-phase6b-attribute-promotion` (stack on #30/#31) | yes | yes | 118 | 105–116 | pass |

Every branch forks from main `8a84da0`. The failing `installer`/`isolated-acceptance` checks on #16, #21 and #23 were not investigated here.

**Dependency graph.** `main ← #23 ← #29`; `main ← #21`; `main ← #16`; `main ← (#30 ← #31) ← #32`. Shared surfaces: #21 ↔ #32 (Purchase camera/entry), #21 ↔ #29 (design system: `ui.tsx`, `Shell.tsx`, `approved.css`, `component-map.ts`), #16 ↔ #29 (Sales order screen, `sales-database.ts`, and the `sales_visit_command` SQL chain). #16 ↔ #32 and #29 ↔ #32 touch nothing in common except `package.json`, which merges cleanly.

## 3. Code conflicts and resolutions (integration branch)

| Conflict | Kind | Resolution |
|---|---|---|
| `PurchaseCamera.tsx` (#21 × #32) | Harmless: #21 reformatted and added `onKeep/onDone/allowDetail`; Vision added a `specialist` slot | #21's file plus Vision's slot and `ReactNode` import. `PurchaseEntry.tsx` auto-merged and still mounts `SareeCapture` |
| `ui.tsx` `TaskHeader` (#21 × #29) | API divergence: `disabled` vs `backDisabled`, two context markups | Both props accepted; one context element carries both class names; `.tf-task-identity > p` styled like `small` |
| `ui.tsx` `SearchInput` | `iconSrc` (#29) vs `onScan` (#21) | Both accepted; default icon is #21's approved `search.svg` (**design review**: #29 used the lucide icon) |
| `TertiaryAction` defined twice | Real: duplicate export | #21's children-only component kept; #29's single caller passes the same 15 px plus icon as a child (markup unchanged); one registry entry records both Figma nodes |
| `Shell.tsx` task screens | Real: #21 removed `/purchase` on purpose | #29's added Sales paths without `/purchase` |
| `approved.css` | Overlapping rules | Union; #21's later tertiary rules win the cascade (**design review** for Sales) |
| #16 × #29: `SalesOrders.tsx`, `SalesWorkspace.tsx`, `sales-database.ts`, `ui.tsx`, `component-map.ts` | **Competing Sales order implementations** on the same screen (#16 actual-item matching and partial invoicing; #29 overview/preview/collections) | **Not merged. Owner decision 2026-11-23: #29 is authoritative; #16 superseded** (§10.1) |
| #16 × #29 SQL: `sales_visit_command` | **Real migration conflict, reproduced.** #29's `20261123085926` patches `sales_visit_command` by text anchor, assuming the original body; with #16 in its `20261119` slot it aborts with `sales_v2_credit_amount_anchor_missing` | Historical SQL experiment only; this proposal is superseded. Never re-version or apply #16. Current chain tests explicitly exclude its tables and wrapper and validate the authoritative V2 chain. |

## 4. Migration ledger and canonical order

001–104 are on `main` and unchanged. `integration-migration-chain-tests.ts` asserts the order is the CLI's numeric version order, that 001–118 are contiguous, and that there are no version collisions.

| File (version = prefix) | Owner | New tables | Functions created/replaced | Existing functions wrapped/altered | Existing functions text-patched | Test project |
|---|---|---|---|---|---|---|
| `105_vision_capture_sessions.sql` | #32 Vision | 2 (vision_capture_session_assets, vision_capture_sessions) | 11 | enqueue_garment_job, publish_garment_job | - | applied |
| `106_vision_region_observations.sql` | #32 Vision | 1 (vision_region_observations) | 6 | - | - | applied |
| `107_vision_region_specialist_evidence.sql` | #32 Vision | 1 (vision_region_specialist_evidence) | 3 | - | - | applied |
| `108_vision_motif_reference_gallery.sql` | #32 Vision | 3 (vision_motif_gallery_snapshots, vision_motif_references, vision_motif_review_events) | 10 | - | - | applied |
| `109_vision_motif_identities.sql` | #32 Vision | 5 (vision_motif_identities, vision_motif_identity_aliases, vision_motif_identity_associations…) | 9 | - | - | applied |
| `110_vision_evaluation_learning.sql` | #32 Vision | 3 (vision_eval_manifests, vision_model_cards, vision_promotion_events) | 4 | - | - | applied |
| `111_vision_product_motif_links.sql` | #32 Vision | 1 (vision_product_motif_decisions) | 4 | - | - | applied |
| `112_vision_verified_evaluation.sql` | #32 Vision | 1 (vision_eval_reports) | 3 | - | - | applied |
| `113_vision_attribute_promotions.sql` | #32 Vision | 2 (vision_attribute_promotion_events, vision_attribute_promotions) | 7 | - | - | applied |
| `114_vision_verified_evaluation_trust.sql` | #32 Vision | 1 (vision_eval_publications) | 5 | - | - | applied |
| `115_vision_function_grants.sql` | #32 Vision | 0 | 0 | - | - | applied |
| `116_vision_live_gallery_eligibility.sql` | #32 Vision | 0 | 2 | - | - | applied |
| `117_vision_promotion_search_path.sql` | this branch | 0 | 0 | decide_motif_attribute_promotion, request_motif_attribute_promotion | - | applied |
| `118_vision_snapshot_review_join.sql` | this branch | 0 | 1 | - | - | applied |
| `20261120194245_purchase_receiving_completion.sql` | #21 Purchase | 2 (purchase_receiving_cancellations, purchase_receiving_events) | 5 | share_post_purchase | share_post_purchase_legacy, transition_purchase_invoice | applied |
| `20261120195352_purchase_return_batches.sql` | #21 Purchase | 2 (purchase_return_batches, purchase_return_cancellations) | 4 | - | commit_safe_purchase_return | applied |
| `20261120202305_purchase_financial_adjustments.sql` | #21 Purchase | 4 (purchase_amount_adjustments, purchase_financial_cancellations, purchase_supplier_credit_files…) | 3 | - | bridge_record_supplier_payment, purchase_return_availability, purchase_return_batch | applied |
| `20261120221005_purchase_supplier_design_grouping.sql` | #21 Purchase | 0 | 1 | preview_retail_purchase | - | applied |
| `20261120222635_purchase_retained_unit_financial_basis.sql` | #21 Purchase | 0 | 1 | - | purchase_amount_correct, purchase_return_availability, purchase_return_batch | applied |
| `20261120230039_purchase_amount_accounting_export.sql` | #21 Purchase | 0 | 2 | - | - | applied |
| `20261120233720_purchase_item_details_and_colours.sql` | #21 Purchase | 0 | 1 | - | share_post_purchase_legacy | applied |
| `20261122052428_production_incremental_receipts.sql` | #23 Production (also in #29) | 0 | 2 | commit_production_workspace | commit_production_receive_batch | applied |
| `20261122052434_production_planning_allocations.sql` | #23 Production (also in #29) | 0 | 5 | - | plan_sales_order | applied |
| `20261122053021_production_transfer_completion.sql` | #23 Production (also in #29) | 0 | 1 | - | commit_godown_transfer | applied |
| `20261123084953_sales_v2_production_junction.sql` | #29 Sales V2 | 1 (production_plan_allocations) | 4 | - | - | applied |
| `20261123085926_sales_v2_financial_events.sql` | #29 Sales V2 | 4 (sales_adjustment_credit_allocations, sales_adjustment_credit_grants, sales_amount_adjustments…) | 9 | party_account_read, sales_visit_command | sales_visit_command | applied |
| `20261123085927_sales_v2_fulfilment_events.sql` | #29 Sales V2 | 6 (sales_order_advance_allocations, sales_order_advances, sales_order_fulfilment_operations…) | 7 | party_account_read, sales_order_command, sales_visit_command | party_account_before_refund_payables, sales_visit_before_v2_finance | applied |
| `20261123085928_sales_v2_customer_custody.sql` | #29 Sales V2 | 3 (sales_customer_custody, sales_customer_custody_events, sales_customer_service_invoices) | 4 | sales_visit_command | sales_visit_before_v2_finance | applied |
| `20261123085929_sales_v2_reference_versions.sql` | #29 Sales V2 | 2 (sales_order_production_impacts, sales_order_reference_assets) | 5 | sales_order_command | sales_order_before_v2_fulfilment | applied |
| `20261123122428_sales_v2_purchase_candidate_paging.sql` | #29 Sales V2 | 0 | 1 | - | - | applied |
| `20261123195359_sales_v2_invoice_index.sql` | #29 Sales V2 | 0 | 1 | - | - | applied |
| `20261123203427_sales_v2_collection_documents.sql` | #29 Sales V2 | 1 (sales_collection_documents) | 2 | sales_visit_command | - | applied |
| `20261123235900_security_client_role_baseline.sql` | this branch | 0 | 0 | - | - | applied |
| `20261119083811_sales_order_actual_items.sql` | #16 Sales A (not merged) | 3 (sales_order_invoice_lines, sales_order_invoice_links, sales_order_item_matches) | 8 | sales_visit_command | - | NOT applied — conflicts with #29 (§3) |

**Canonical order (applied in exactly this order to the test project, except 118, below):** 001–104 → 105–117 → `20261120…` (#21) → `20261122…` (#23) → `20261123…` (#29) → `20261123235900` (security) → 118.
- **Load-bearing:** the Supabase CLI refuses a version lower than the newest applied one unless `--include-all` is passed. So 105–118 must reach a hosted history before any timestamped migration, or be applied with `--include-all` as a documented one-off. Never use `migration repair` to hide it.
- **Not load-bearing in SQL:** §2 of the chain test applies all operational migrations before 105–117, and they still apply.
- **On the test project, 118 was written after the timestamped set was already applied, so it went in last.** For staging, ship 105–118 together, then the timestamped set.

## 5. P1-5 authenticated acceptance

API journey: `scripts/vision-signed-in-hosted-tests.ts`. Final run `c80803d0` on the final code, evidence in `docs/vision/p1-5-signed-in-evidence.json` (18 checks, all PASS). The matrix below is from run `486bf315` (`p1-5-signed-in-evidence-486bf315.json`), which the browser pass used; both runs have identical results. Actors are real Supabase Auth users who signed in with passwords. The service role only seeds tenants, reads state for assertions, and sets the one state that has no user path (photo removal).

| ID | Actor | Business/branch | Entry point | Expected | Observed | Result |
|---|---|---|---|---|---|---|
| SEED-1 | service role | A,B | Supabase Auth admin + PostgREST | 10 synthetic users sign in with real passwords through Supabase Auth | 10 sessions issued: owner, admin, manager, purchaser (item-master edit), photographer (inventory), sales, item-edit-denied manager, other-branch purchaser, B ow | PASS |
| SEC-1 | anon; purchaser JWT | A | PostgREST /rest/v1 direct | Vision RPCs (incl. definer loader), promotion RPC, apply_stock_delta, Vision tables and stock view refused; RLS-less tables now return no rows | all 42501; entity_access [] | PASS |
| SEC-2 | signed out; forged JWT | - | GET /api/vision/guided-capture | the app requires a verified session; a foreign Origin is refused even with a valid token | 401, 401, 403 | PASS |
| FLAG-1 | purchaser (purchase) | A/Shop | GET /api/vision/guided-capture | guided capture on for the pilot environment; review authority follows role | {"enabled":true,"canReview":false} | PASS |
| D1-1 | photographer (inventory) | A/Shop | POST /api/capture/assets → Storage signed URL → POST /api/vision/sessions/:id/assets | product session bound to P1; 5 originals in private Storage with matching sha256; reopen returns the same session; sales, other-branch and B refused; anon cannot download | session afb011f8-f065-4c61-9fb4-c630382d75b3 target product/38b6f0ef; 5 hashes match; reopen same id | PASS |
| D2-1 | photographer (inventory) | A/Shop | POST /api/vision/sessions/:id/regions | body/border/pallu/motif regions saved on the current photographs; an edit supersedes, remove removes, re-editing a superseded region, stale hash or generation and sales are refused; stored source hash/geometry exact | edit→superseded, remove→removed; refusals 4/4 | PASS |
| D3-1 | photographer (inventory) | A/Shop | POST /api/vision/sessions/:id/specialists → garment worker | evidence only, feature jobs bound to business A, real DINOv2 publishes 5 features, retry reuses the job, published job not re-claimable, no Passport written | 5 jobs needs_review in 45388 ms incl. 5 worker process starts | PASS |
| D4-1 | manager (manager) | A/Shop | POST /api/vision/motif-gallery (save/review/snapshot) | inventory photographer and a purchaser who did not take the photos cannot save crops (108 rule); manager saves 7; sales cannot review; manager includes 6 and excludes H; purchaser cannot publish; snapshot holds exactly the 6, reproducible checksum; B cannot read A's gallery | snapshot gallery-1c396cbce69c0af0 = 6 references, checksum stable | PASS |
| D4-2 | purchaser (purchase) | A/Shop | POST /api/vision/motif-gallery (retrieve) | not_run before the query feature; then the top 5 of the 6 members ranked (116 limit) with uncalibrated scores; other branch and business B refused | not_run → 5 candidates | PASS |
| D7-1 | manager (manager) | A/Shop | POST /api/vision/motif-identities | purchaser proposes, purchaser cannot confirm, manager confirms and accepts D; identity carries no product/SKU; B refused | identity 9d3e4a78 confirmed | PASS |
| D7-2 | manager (manager) | A/Shop | POST /api/vision/motif-commerce | P2 (not photographed) refused; purchaser proposes P1, cannot approve; manager approves; operational_write=false | decision e064769a | PASS |
| D8-1 | manager (manager) | A/Shop | GET /api/vision/motif-commerce | P1's sales and stock with coverage; B, other branch and an unbounded period are refused, not reported as zero | {"status":"complete","reasons":{"legacyWithoutVisit":0,"noProductLines":0,"lineWithoutProduct":0,"linesDoNotReconcile":0 | PASS |
| D9-1 | purchaser → admin | A/Shop | POST /api/vision/motif-promotions | sales, denied, photographer, other branch and B refused; invalid attribute 400; replay returns the same request; a second open request 409; requester and link approver refused; of two concurrent independent approvals exactly one applies; duplicate approval 409; Passport r1→r2 with motif.family=bird by the approver; only clothing_profiles changed | 200/409; revision 2 | PASS |
| D5-1 | service role (state); purchaser, manager | A/Shop | purchase_photo_cleanup + removal_requested_at (no product-photo user path; direct update refused); retrieve/snapshot APIs | removed photo: A leaves new snapshots and old-snapshot ranking; old snapshot unchanged; identity refuses A; others ranked | A excluded, 5 ranked | PASS |
| D5-2 | photographer (inventory) | A/Shop | POST /api/vision/sessions/:id/assets (retake) | retake: B leaves new snapshots and ranking; old snapshot unchanged; others ranked | B excluded, 4 ranked | PASS |
| D5-3 | photographer (inventory) | A/Shop | POST /api/vision/sessions/:id/regions (supersede) | redraw: C leaves new snapshots and ranking; old snapshot unchanged; others ranked | C excluded, 3 ranked | PASS |
| D5-4/D6-1 | manager (manager) | A/Shop | POST /api/vision/motif-gallery (revoke) | sales, B and other branch cannot revoke; manager revokes; repeat has no second effect; D leaves snapshots and ranking; identity association ended; crop leaves the review list; promotion needs_review; Passport stays r2 with bird; revoked evidence backs no new link; control E and F still ranked | repeat → 200; ranked = E,F | PASS |
| ISO-1 | all actors | A,B | md5 of every non-Vision public table before/after | only capture records, the worker queue/heartbeat and the approved Passport change; no stock, sales, purchase, production, accounting or Tally table changes | changed: capture_assets, clothing_profiles, product_worker_heartbeats, purchase_photo_cleanup, visual_pipeline_runs | PASS |

**Browser (built-in Chromium, real `/login` form, same run):**

| ID | Actor | Screen | Expected | Observed | Result |
|---|---|---|---|---|---|
| UI-1 | photographer (inventory) | `/login` → `/products/P1/passport` | Passport renders with "Photograph saree views and motifs" | rendered | PASS |
| UI-2 | photographer | `/products/P1/saree-capture` | Resumes the API-created product session, bound to P1 | overview/pallu/motif "Saved · generation 1", border "generation 2" (retake), body "Missing" (removed), Submit disabled | PASS |
| UI-3 | photographer | reload | Same state recovered | identical | PASS |
| UI-4 | photographer | Mark regions → draw rectangle → Save | Region saved on the current photo; survives reload | **FAILED first**: 0-px overlay (§7 V2). After the fix: DB row `body/saved`, sha matches the stored original, generation 1; shown after reload | PASS after fix |
| UI-5 | photographer | select region → Remove | Region removed | DB `review_status=removed` | PASS |
| UI-6 | manager | `/purchase/motif-review` → crop F → Revoke crop → **Cancel** | Confirmation shown; nothing sent | dialog text asserted; no POST; F still listed | PASS |
| UI-7 | manager | Revoke crop → **Confirm** | One POST, F revoked by the manager, leaves the list, durable after refresh | `POST /api/vision/motif-gallery 200`; `removed_at` set; actor = manager; gone after reload | PASS |
| UI-8 | manager | `/purchase/motif-identities` | Eligibility shown truthfully | A, B, C, D, F, H "(not eligible)", control E eligible, identity "P1-5 peacock (confirmed)" | PASS |
| UI-9 | manager | Passport → Motif attribute promotion history | needs-review state, intact history, human reverse only | "Still the accepted Passport value … Nothing was removed automatically", with requested → approved → applied events and a Reverse action | PASS |
| UI-10 | sales | `/purchase/motif-review` | Server refuses; no mutation possible | "Capture not permitted for this role"; no crops; every control disabled | PASS |
| UI-11 | photographer | tap a view (camera) | Live camera capture | Browser pane blocks the camera | **NOT TESTED** |

`window.confirm` is native and the browser pane cannot click it, so UI-6 and UI-7 stubbed `confirm` to return false, then true. The button's own handler and the real server route ran.

**Stale-source cases (D5), each against the older snapshot, with unaffected references still ranked:**
1. Photo removed: no user path exists for product photos. 045 refuses `removal_requested_at` except through a `purchase_photo_cleanup` record, and the direct update was asserted refused. The state was reached through that record.
2. Retake.
3. Region redraw.
4. Revoke.

**NOT TESTED in P1-5:**
- Camera capture (UI-11).
- A Passport built by a full garment profile run (the profile was seeded from the validated fixture).
- Feature-flag-off behaviour on the hosted server (covered locally by `test:vision-flags`).
- An expired-JWT run (tokens are verified locally with `getClaims`, so sign-out takes effect only at access-token expiry, by design per `lib/server/auth.ts`).
- Network-failure injection beyond lost-acknowledgement replay.

## 6. Performance (Phase F)

`scripts/vision-gallery-scale-hosted.ts`, evidence in `docs/vision/p1-5-gallery-scale.json`.
- **Workload:** clones of a real worker-backed reference, each with its own saved motif region on the real stored photo, varied 384-d vectors and manager reviews. **All verified eligible by `motif_identity_evidence_eligible`.**
- **Timings:** 15 warm runs per series. Laptop in India to us-west-2 pooler, through a local dev server, so API figures include about 0.4 s of network plus dev-server overhead.

| Members (eligible) | DB snapshot p50/p95 | API snapshot p50/p95 | DB retrieve p50/p95 | API retrieve p50/p95 |
|---|---|---|---|---|
| 11 | 57 / 72 ms | 461 / 2303 ms | 52 / 53 ms | 547 / 5534 ms* |
| 201 | 78 / 81 ms | 447 / 1224 ms | 309 / 413 ms | 856 / 1838 ms |
| 2,001 | 491 / 674 ms | 778 / 1724 ms | 3627 / 4724 ms | 3564 / 5627 ms |
| 2,000 revoked (stale rejection) | 70 / 76 ms | — | 41 / 42 ms | 557 / 1437 ms |

\* A single outlier (network or dev-server compile); the p50 is representative.

- **Defect found and fixed (§7 V3):** before 118, publishing the 2,011-member snapshot took **8.2 s** in the database and **failed with 503 through the API**, because PostgREST's `authenticator` has an 8 s `statement_timeout`.
- **Retrieval at 2,000 eligible members: 3.6 s p50, 4.7 s p95 in the database.** It is linear because cosine similarity is computed in SQL by expanding two 384-element JSON arrays per member and recomputing the query norm each time. The eligibility recheck itself costs 313 ms for 2,001 members (sequential scan plus a per-row function, plan in the JSON). It would reach the 8 s timeout at roughly 4,000 members per branch. **Proposed minimal fix (not implemented):** store a `float8[]` vector and its norm at reference creation and compute the query norm once. No pgvector is needed at pilot scale.
- **Synthetic vectors say nothing about recognition accuracy.**

## 7. Defects found and fixed on this branch

| # | Area | Reproduction | Root cause | Fix | Regression |
|---|---|---|---|---|---|
| V1 | Vision (113) | Hosted: every promotion request returns 503 (`function digest(bytea, unknown) does not exist`) | 113 pins `search_path=public`; hosted pgcrypto lives in `extensions` | `117_vision_promotion_search_path.sql` | Harness now hosted-faithful; `test:vision-real-schema` H fails without 117 (mutation-checked) |
| V2 | Vision UI (Phase 2) | Browser: region overlay is 900×0 px, so nothing can be drawn and saved regions are invisible | Live-camera rule `.gpc-view img{position:absolute;inset:0}` also applies to the annotator photo | `saree-capture.css`: the annotator photo stays in flow | `test:vision-phase2` CSS assertion (mutation-checked); verified in the browser (UI-4) |
| V3 | Vision (116) at scale | Hosted: snapshot with 2,011 eligible members takes 8.2 s, API 503 | Review CTEs probed per reference (the disagreement anti-join recomputed 2,011 times) | `118_vision_snapshot_review_join.sql`: same rule, aggregated once, hash-joined | `test:vision-real-schema` §9b: 116's original query is the oracle, plus a disagreeing-reviewers case; hosted checksum identical before and after (`3dfecc2e…`); 8.2 s → 0.3 s |
| V4 | Vision UI | Every crop button reads "Crop 1" (labelled by region revision) | Label used `revision` | Index plus description, `aria-pressed` | Browser (UI-6) |
| S1–S3 | Shared schema | §8 | §8 | `20261123235900_security_client_role_baseline.sql` | `integration-migration-chain-tests.ts` §1b (mutation-checked); anon probes on the test project |

**Owner decisions recorded, not changed:**
1. An `inventory` employee can photograph and mark regions but cannot save crops to the gallery (108 allows owner, admin, manager or purchase roles, and only the session's own user or a manager or above). A purchaser cannot save another employee's crops either.
2. Stale crops (photo removed, retaken or redrawn) still appear on the review list. They are excluded from snapshots, search and identities, and marked "(not eligible)" on the identity screen.
3. An invalid review decision is reported as "This motif reference is outside your branch" (403), which is a misleading message.

## 8. Security report

| ID | Severity | Status | Finding | Evidence |
|---|---|---|---|---|
| S1 | **Critical** (actual, on test project) | Fixed on branch; verified on test project | `apply_stock_delta` is `SECURITY DEFINER` with no tenant check and was executable by `anon` | Public anon key, no session: stock of a synthetic unit went 3 → 2. After the fix: `42501`, quantity unchanged |
| S3 | **Critical** (actual grants; write path not exercised) | Fixed on branch; verified | 54 public tables had no RLS while `anon`/`authenticated` held grant-all (`arwdDxtm`): `entity_access` (branch permissions, so anonymous privilege escalation), `users`, `person_documents`, `person_profiles`, `business_settings`, `feature_flags`, `roles`, … | Anon `GET /rest/v1/entity_access` returned another tenant's row; `has_table_privilege('anon','entity_access','insert')` = true. After the fix (RLS default-deny): `[]`; 0 client-readable tables without RLS |
| S2 | **High** (actual) | Fixed on branch; verified | `stock_by_location_view` and `product_current_status_view` run with owner rights and were readable by `anon` | Anon read cross-tenant rows; after the fix `42501` |
| S4 | Medium (deployment) | Open | Migrations depend on legacy grant-all default privileges. On a project with Supabase's newer defaults the app breaks (114/252 tables unreadable by the service role); under the legacy defaults, every new table is client-exposed unless a migration revokes | §1 |
| S5 | **Unknown, NOT TESTED** | Open (owner action) | Whether S1–S3 are exposed on staging/production depends on their grants | A read-only anon probe of staging/production was blocked by the session's permission policy and not retried. Run §10.2 |
| S6 | Low | Open | `production_worker_types(jsonb,text)` executable by `anon`; pure JSON transform, no data access | chain test INFO line |
| S7 | Info | By design | Seven definer helpers (`current_auth_business_ids`, `bridge_is_member`, …) are executable by client roles and return only caller-scoped data; `accounting_outbox_from_transaction` is a trigger function | §B3 query |
| S8 | Info | Verified | Vision: 115 holds after 116, 117, 118 and every operational migration. 0 Vision functions and 0 Vision 105+ tables are reachable by `anon`/`authenticated`; the definer evidence loader returns `42501` to a member JWT | SEC-1; chain test §1 |
| S9 | Info | Verified | The service-role key is never sent to the browser: all Vision RPCs run in `lib/server`; browser code never queries tables; a foreign `Origin` is refused (403) even with a valid token; a forged JWT signature gets 401 | SEC-2 |

**S1–S3 are fixed only on this branch and the test project. They remain unverified on deployed staging and production.**

## 9. Tests

All on `integration/vision-p1-5-p1-6`, after the fixes. Logs in the session scratchpad; outcomes below.

| Suite | Result | Note |
|---|---|---|
| `test:vision-capture-session`, `-phase2` (+ new V2 assertion), `-phase3`, `-phase3b`, `-phase4`, `-phase4:concurrency`, `-phase5`, `-phase5b`, `-phase6` | PASS | |
| `test:vision-phase6b` | PASS | The first batch run was BLOCKED (throwaway cluster drew a port that failed to start); a rerun passed |
| `test:vision-real-schema` | PASS | 001–118 on hosted-faithful PG17; §9b oracle (118 ≡ 116); H fails without 117 (mutation-checked) |
| `test:vision-flags`, `test:vision-worker-stage` | PASS | |
| `test:smart-capture`, `test:capture-v2`, `test:inventory`, `test:purchase-source`, `test:retail` | PASS | |
| `test:production` | PASS | Needs an isolated loopback DB; run on a throwaway PG17 carrying the full integrated chain incl. the security baseline |
| `test:production:contracts`, `test:production:planning` | PASS | |
| `test:sales:v2`, `test:bridge`, `test:ops-security`, `test:design-fidelity` | PASS | |
| `test:sales:connected` | **FAIL — baseline** | `customer_scope_denied` on a fresh integrated chain, and **identical on #29's own head** (`678ea02`), so not caused by this integration; likely needs its seeded fixture DB |
| `test:sales:v2:api` | **NOT RUN** | Needs its dedicated Sales test server, DB and token (`SALES_API_TEST_BASE`, `THREADFLO_SALES_TEST_TOKEN`) |
| `scripts/integration-migration-chain-tests.ts` (new) | PASS | §1 137 migrations; §1b security baseline (mutation-checked); §2 order independence in SQL; §3 the #16×#29 conflict reproduced; §4 #16-last composes |
| `scripts/vision-signed-in-hosted-tests.ts` (new) | PASS 18/18 | Final run `c80803d0` on the final code; browser pass against run `486bf315` (`p1-5-signed-in-evidence-486bf315.json`) |
| `scripts/vision-gallery-scale-hosted.ts` (new) | PASS | §6 |
| `npx tsc --noEmit` | PASS | |
| ESLint on every changed file | PASS | Full-repo lint not run (#23 reports two pre-existing errors in `design_handoff_purchase_invoice/support.js`) |
| `npm run build` | PASS | |
| Browser acceptance | 10 PASS, 1 NOT TESTED | §5 |

## 10. P1-6 merge plan

1. **Sales authority: decided 2026-11-23, #29 Sales V2 is authoritative.** #16 is superseded and will not land as-is; its migration `20261119083811` must never be applied. Because V2 implements the same features with its own model, the port is a gap check, not a re-implementation:

   | #16 capability | V2 equivalent | Status |
   |---|---|---|
   | Explicit actual-item matching (`sales_order_item_matches`, `sales_order_match_command`) | `sales_order_source_matches`, `sales_v2_fulfilment_command`, "Confirm actual item" in `SourceItemMatch.tsx` | Covered |
   | Partial and final order invoicing (`sales_order_invoice_lines` / `_links`) | `sales_order_invoice_allocations`, advances and credits | Covered |
   | Matching does not reserve stock | V2 Source matching remains non-reserving; explicit ready-piece reservation uses `sales_order_reservations` | Covered; distinct operations |
   | Invoiced order customer/reference locked (`protect_invoiced_order_reference`) | `allocated_order_customer_immutable`, `keep_sales_reference_original`, `saved_sales_reference_must_be_retained` | Covered; native parity tests and service-role UPDATE/DELETE refusal |
   | Order-linked checkout cannot be silently detached (`protect_sales_order_invoice_source` + API guard) | PR #35 `sales_v2_protect_order_link` | PASS: database-boundary detach/move/partial-link rejection, atomic unchanged document; explicit cart removal allowed |
   | Invoice may not exceed match or remaining quantity (`order_invoice_exceeds_match` / `_remaining`) | V2 authoritative invoice order row locks, exact-stock checks, allocations and remaining-demand validation | PASS: repeated/excess stock, prior allocations and partial remainder |
   | Unit-family and whole-piece safety (`sales_order_same_unit`, `whole_order_pieces_required`, `order_match_unit_changed`) | PR #35 triggers plus additive `20261123221000` explicit vocabulary | PASS: 10 discrete/12 continuous tokens, aliases/case/whitespace, decimals, unknown/null/empty and wrong-family refusal |
   | Competing final invoices commit once | Existing V2 order `FOR UPDATE` lock and revision/remaining checks | PASS: native PG17, two scoped actors/different lots, one commit and one explicit rejection |
   | Exact-lot lookup beyond the first 100 rows | Source keyset paging plus additive exact ready-piece barcode lookup (`20261123222000`) | PASS: >200 eligible rows, real browser/API lookup → reserve → invoice |

   Current evidence: `sales-v2-phase-a-parity-tests.ts`, `sales-v2-units-tests.ts`, `sales-v2-native-parity-tests.ts` and `sales-v2-barcode-live-browser-tests.cjs`. No #16 implementation is required or authorized.
2. **Read-only checks on staging (owner, no writes):** `select defaclrole::regrole, defaclobjtype, defaclacl from pg_default_acl where defaclnamespace='public'::regnamespace;` and `select relname from pg_class where relnamespace='public'::regnamespace and relkind='r' and not relrowsecurity and has_table_privilege('anon', oid, 'select');` and `select has_function_privilege('anon','public.apply_stock_delta(uuid,uuid,uuid,numeric,text[],text,uuid,text,text,numeric)','execute');`. If any returns rows or `true`, treat S1–S3 as live incidents and ship the security migration first, on its own, through normal review.
3. **Order of landing:**
   - (a) #30 → #31 → #32 plus this branch's 117 and 118 (Vision; flags default off). Apply 105–118 as one batch **before** any timestamped migration reaches that history.
   - (b) #23 → #29 (stacked; #29 carries #23's files byte-identical, so apply them once).
   - (c) #21, rebased on (b), with the design-system resolutions of §3.
   - (d) PR #35 guard, explicit unit vocabulary, barcode read/reservation guard and Phase 7 additions, in canonical timestamp order.
   - (e) `20261123235900` security baseline last for a fresh chain. An earlier security incident response requires a separately reviewed target-history plan, never weakened grants.

   Each PR re-runs `integration-migration-chain-tests.ts` and `test:vision-real-schema`.
4. **Avoid double application:** #23's three files appear in #29 unchanged, so apply by version and never re-run them. The test project's history is the record (`supabase_migrations.schema_migrations`: 137 rows).
5. **Rollback:** 117, 118 and the security baseline are pure `ALTER`/`CREATE OR REPLACE` with no data change, and are reversible by restoring 113's search path, 116's function body, and the previous grants. 105–116 can be dropped in reverse order with their flags off (audit §D). Operational migrations from #21/#23/#29 move ledgers and have no tested down-path, so recovery is restore-from-backup. Take a PITR snapshot before (a) and before (b).

## 11. Not done, and why

- The staging/production exposure probe (S5) was blocked by the session's permission policy.
- #16 code integration is explicitly rejected by the owner. Its six guarantees are implemented on V2; see current evidence above.
- The failing `installer`/`isolated-acceptance` CI on #16, #21 and #23 was not investigated.
- Camera capture in a browser (the pane blocks the camera).

Threadflo's wider backend (Purchase, Production, Sales, barcode, labels, Tally/Bridge, the full security audit) needs its own integrated acceptance; this report does not declare it production-ready.

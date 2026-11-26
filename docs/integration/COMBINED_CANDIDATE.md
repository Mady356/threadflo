# Threadflo combined candidate — integration report (2026-11-26)

Branch `integration/four-module-acceptance` (PR #41) → `main` (`8a84da0`). This is the single current report; `docs/integration/four-module/README.md` and earlier packets are checkpoint history.

## 1. Source-to-candidate ledger

| PR | Head inspected | Disposition |
|---|---|---|
| #21 Purchase | `9a013e1` | Included by ancestry |
| #23 Production | `96d3d78` | Included by ancestry |
| #29 Sales + Production | `075fa09` | Included by ancestry |
| #33 More | `854628c` | Included by ancestry |
| #19, #22, #24, #25, #26, #28, #30, #32, #34, #36 (Vision chain) | various | Included by ancestry through #38 |
| #38 Vision / Phase 7 | `f86ad2a` | Newly integrated (merge `d0153b4`) |
| #27 Phase 5 evaluation | `ced894b` | Superseded: #38 contains rebased equivalents `0394358`, `ab4f901`, `4eba82a` plus later revisions `99e9de5`, `c25509c` (evaluation digest), `17372ef` |
| #31 Phase 5B verified evaluation | `ce8e02c` | Superseded: rebased equivalents `5ef733c`, `75b5cbf`, `10cb0b4`, `99e9de5` in #38, then `c25509c`; #38 additionally refuses `holdout_membership_frozen`, `dataset_leakage`, `eval_source_*` |
| #35 Sales A guarantees port | `5344381` | Included as equivalent patch (`b04b7d5` in #36/#38) and replaced on the candidate by #29's reconciliation (below) |
| #37 Stock-security correction | `0859733` | Newly integrated (merge `bc40edb`); reviewed SQL and evidence unchanged |
| #39 CI selection/cancellation | `f7b0f47` | Newly integrated (merge `502b2a7`) |
| #17 Artifact-storage policy | `f7bafd2` | Policy incorporated (not merged literally): routine PR/push runs upload no artifacts; uploads only on manual dispatch with `upload_installer` / `upload_diagnostics`, 7 / 3 day retention |
| #40 Generated-file lint exclusion | `bd95118` | Still excluded: full ESLint has 0 errors without it (its target file is untracked) |
| #16 Sales A | `b00abaf` | Superseded by Sales V2; guarantees covered (below). Its migration, tables and wrapper stay excluded (asserted by `test:integration:migrations`) |

### Sales items from #38 not installed, and their replacements

#29's owner recorded the decisions in `docs/sales-v2/followup-reconciliation.md`. Each item has a replacement exercised on the combined code:

| #38 item | Replacement on candidate | Evidence (combined run) |
|---|---|---|
| `20261123220000_sales_v2_order_link_guards` (whole-piece invoice, link protection, source-match unit) | `20261124213808_sales_v2_order_link_guard_reconciliation`: `sales_v2_order_invoice_quantity_guard`, `sales_v2_order_link_immutable_guard`, `sales_v2_source_match_quantity_unit_guard` | `test:sales:v2:order-link-guards` PASS: unit + whole-piece + lot-unit guards, no silent order detach, stale/second final invoice rejected |
| `20261123221000_sales_v2_unit_vocabulary`, `lib/threadflo/sales-units.ts` (missing unit → pcs) | `sales_v2_quantity_unit` aliases (`20261124054558`); a missing unit fails closed (deliberately not pcs) | same suite: spelling aliases; missing/blank units never become pieces |
| `20261123222000_sales_v2_ready_barcode_lookup` + barcode UI/runner | `sales_v2_order_pieces_page` (`20261124061409`) exact barcode selection and snapshot-consistent paging | `test:sales:v2:fulfilment` PASS: exact barcode scope beyond 200, stale-page rejection, foreign barcode excluded |
| parity/units/native-parity/barcode-live/isolated/authenticated runners | not installed (they drive the items above) | — |

## 2. Conflict register (merge of #38)

| Area | Resolution | Protecting check |
|---|---|---|
| Sales files (`fulfilment` route, `SalesOrderFulfilment`, `sales-v2.css`, `sales-order.ts`, `sales-database.ts`, Sales tests/fixtures, Sales docs) | #41 (newer Sales V2), per the owner's reconciliation | Sales V2 suites, order-link-guards, fulfilment |
| 43 Purchase/Sales files where #38 carried an older snapshot | #41 version (#38's blob found in #41's history) | Purchase suites; `purchase-home-tests` |
| `PurchaseEntry.tsx` | Both: #41 review context + #38's flag-gated specialist saree capture | `test:vision-flags`, typecheck |
| `ui.tsx`, `approved.css`, `component-map.ts` | #41's single built-in-icon `TertiaryAction` | design-fidelity |
| `Shell.tsx` | #41 (More production/stock-movement routes) | route sweep |
| `os-store-provider.tsx`, Passport pages, `passport-database.ts` | #38 (blind-review isolation, promotion commands) | `test:vision-phase6b`, Phase 7 review browser |
| `package.json` | Union minus excluded Sales runners | `npm run` of every suite |
| `vercel.json`, `tsconfig.json` | Union | build, typecheck |

## 3. Migrations and security

- Chain: **191 files** (118 numbered + 73 timestamped), unique versions, no historical file modified relative to `main`. All apply on fresh PostgreSQL 17 (`combined/migration-chain.log`).
- `test:integration:migrations` PASS. The populated witness checks rows in 277 tables that existed before the first post-V2 migration, comparing **the columns present at that point**. It proves original data is preserved, not that complete rows are byte-identical once columns are added. New columns are checked by their own suites (e.g. allocations, revisions, receipt prices).
- Post-chain posture (`combined/security-posture.txt`): no client privilege on any RLS-less table and no client-readable definer view. `apply_stock_delta` is service-role only; both stock views are invoker-only with no column grants. Future objects get no client defaults. The 12 client-executable definer functions are RLS membership helpers plus one trigger function.
- `test:security:stock-db` (#37) PASS on the combined code.
- Levels: native PostgreSQL schema/role tests, adapter-backed application tests, **and real local Supabase Auth/PostgREST/RLS** (`combined/real-auth/`, `scripts/integration/real-auth-acceptance.cjs`). The task-owned stack was built from the same 191 migrations on the Supabase Postgres image (native pgvector). Users were created with GoTrue and provisioned through `create_owner_workspace`, plus a branch-limited Sales user. With real JWTs, owner A sees no business B products, customers, parties or stock. Anon reads nothing from client-facing tables. `apply_stock_delta` and both stock views are refused for anon and authenticated users, and B's stock is unchanged. The service role still reaches the guard. Vision, worker and Passport commands are not client-executable.

## 4. The 18 failures from the first combined run

Original logs: `four-module/evidence/combined/tests-run1/`; reruns: `tests-run2/`.

| Suite | Diagnosis | Result |
|---|---|---|
| retail:concurrency, more:schema, more:catalogue, production, intelligence:explore, intelligence:v4:db, zoho:db | Environment: suite needs its own exactly named loopback DB (unset variable → guard failure) | PASS via `scripts/integration/run-db-suites.sh` |
| production:workers | Environment: needs `test:production`'s fixture business first (documented order) | PASS |
| production:amendments:sequential | Environment: stage 5 of a pipeline hard-wired to another agent's port 55498 and trace folder | Full 5-stage pipeline PASS from temporary copies on this task's port/folder (`combined/amendments-pipeline/`) |
| vision-benchmark | Environment: exit 127 = `.venv-vision/bin/python` missing in this worktree | PASS (138 tests) with the existing environment linked |
| garment-leases, visual-persistence, garment-kurta | Environment: need `THREADFLO_GARMENT_DATABASE_URL` + `garment-local-db.ts` (and an output store) | PASS (kurta: real local model run, `needs_review`) |
| observability-db | Harness defect, pre-existing on `main`: "latest" maintenance run ordered by tied `created_at` (failed 1/6) | Fixed: order-independent check of both runs; 12/12 |
| vision-phase6b | Fixture defect from combining: More (`69dc55d`) reads `products.parent_product_id`; #38's stub table lacked it | Fixed stub; PASS |
| sales:catalogue | Harness defect, stale since `main` `81c2534`/`d2818cb` and #29's V2 checkout (business code before barcode, receipt price of the real piece, lines bound to actual lots, membership via `user_profiles`) | Fixed fixture/expectations with cited rules; PASS |
| staging-local | Harness defect, pre-existing on `main`: drifted from its documented 001–015 scope into 016 (pgvector) and a splitter it can't parse | Restored scope; PASS. Later files run on PG17 |
| garment-integration | **Gated research limitation, pre-existing in #38** (`docs/vision/PHASE7_TEST_REPORT.md`): the real model emits no `colour.primary='green'` for the fixture kurta (this run: only `colour.secondary` brown/beige/black/green) | **FAIL, assertion retained.** Vision production activation is NO-GO; proposals are human-reviewed and write nothing automatically |

Also fixed while verifying Purchase: `purchase-home-tests` source assertions now distinguish Purchase home ("Search supplier or invoice") from More's records-only branch ("Search purchases", 2572:8959).

## 5. Workflow verification on the combined code

| Workflow | Result |
|---|---|
| Purchase → inventory | PASS: native receiving concurrency (one winning revision, replay, no duplicate accounting, deadlock-free receipt vs return), atomic return, finance and design-identity concurrency, supplier creation; receiving, partition, return-batch, PDF, records, flow suites |
| Sales → Production | PASS in browser: Sales Orders created via the Sales UI; O43/O28 Edit → C01/C02; refused over-demand and allowed quantity edits; allocations; persistence; Back/URL cleanup (`combined/journeys/`) |
| Production → inventory/Sales | PASS: amendments pipeline (split edit, piece requests, acceptance/refusal, Job Receive, reissue with the same permanent barcode, no stock/money effects); production, workers, contracts, planning, completion reads |
| Sales completion and finance | PASS: `test:sales:v2` (+completion, aftercare, collections, initial-advance, receipt-prices, kept-corrections, cancellation, fulfilment), `sales-refunds`, `sales:catalogue` |
| More and shared masters | PASS: database suites on the full chain, and real-Auth browser sign-in to More. Customers, suppliers, karigars, locations and products load populated with business A's data, with no Retry and no business B data. The Sales user sees A's customers only. More production records and staff were empty (no seeded production orders or staff) |
| Vision | PASS: capture, phases 2–7, flags, worker/worker-db, review-db, dataset, real-schema, kurta proof; blind-review browser with only `THREADFLO_MOTIF_IDENTITIES` on (no identity/model calls); flag off → "Motif identities are off". garment-integration as above |
| Design gate | `test:design-fidelity` PASS. Computed styles are identical before and after the CSS move for 32 actions on 24 Production/More screens (adapter backend) and for the contact-editor footer and task-header actions on the real backend. Print labels, price editor, code review and the contact choice sheet did not render, so for them this is a passing code rule (same selectors and values), not visual parity |
| Build | `next build` PASS (340 pages; supabase-js Edge-runtime warning only) |
| Typecheck / lint | PASS / 0 errors |

## 6. Remaining limits

1. Docker Desktop's backend was hung. It was restarted at the user's request; the other agents' containers came back with it, and the Purchase local stack was not touched.
2. **Production database not inspected.** The read-only table-existence probe with the production service-role key was denied by the session's permission policy and was not retried by any other route. Supported path: an operator with production access runs `docs/security/production-closeout-readonly.sql` plus a migration-history listing (Supabase SQL editor or a read-only MCP binding to the production project) and shares the output.
3. Hosted rollout: derive the sequence from the target's actual history (see #38's `MIGRATION_RECONCILIATION.md`). Do not apply blindly; `20261123235900` is out of order relative to later files.

## 7. Deployment hold

- Change: `vercel.json` → `git.deploymentEnabled.main: false` (existing branch exclusions kept). Vercel project `satvaseekr-os` (production branch `main`, no deploy hooks; no workflow references Vercel). Previews for other branches are unchanged.
- Evidence the control works in this project: all five pushes to `codex/purchase-consolidated-figma` after its exclusion (`acde7fa`) have 0 deployments.
- Restore (after the hosted database is ready): remove the `"main": false` line in a commit to `main`. That commit is itself deployed by Git, so make it only when the rollout is approved; or promote a chosen deployment manually in Vercel.

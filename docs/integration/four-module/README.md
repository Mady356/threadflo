> **Superseded checkpoint.** The current combined-candidate report is [`docs/integration/COMBINED_CANDIDATE.md`](../COMBINED_CANDIDATE.md). Sections below describe the earlier four-module checkpoint.

# Threadflo four-module integration — Purchase · Production · Sales · More

Integration branch `integration/four-module-acceptance`, cut from `origin/main` @ `8a84da0` (PR #15 merge) on 2026-11-25.
Local-only. No merge to main, no deployment, no hosted migration, no merchant data, no feature flag.
Integration ≠ visual parity: every current-head visual verdict below is NOT VERIFIED until the product owner's Figma review.

## A. Branch parentage and conflict resolutions

| Step | Commit | Source (pinned head) | Notes |
|---|---|---|---|
| 1 | `855284e` | PR #29 `codex/sales-v2-consolidated` @ `075fa099` | Includes PR #23 @ `96d3d78d` via its audited merge — #23 is **not** merged again (`git merge-base --is-ancestor 96d3d78 075fa09` = true). No conflicts. |
| 2 | `17fbbc0` | PR #21 `codex/purchase-consolidated-figma` @ `9a013e12` | Head moved one commit past the reviewed `ce1cefbf` (`9a013e1` "Account for all Purchase states…", docs/evidence only). 4 conflicts. |
| 3 | `a6ecba9` | PR #33 `codex/more-approved-redesign` @ `854628c7` | Based on `5ebfd36` (before #15); 12 conflicts, mostly #15/#29/#21 vs More. |
| 4 | `22325c4` | integration fix | C01 Back to originating More record; tsconfig excludes archived evidence. |
| 5 | `6c455ed` | evidence | Registry, harnesses, logs. |

Not integrated: PR #37 (security, separate gate — see D), PR #40 (lint exclusion not needed: full ESLint has 0 errors without it), PR #34 (older Vision/Sales/Purchase integration — not used as base), Vision/Intelligence/CI branches. No other branch, worktree or the user's original checkout was modified, rebased or force-pushed.

### Conflict register

| File | Competing implementations | Owner | Resolution | Protecting tests |
|---|---|---|---|---|
| `components/threadflo/ui.tsx` `TertiaryAction` | Sales/Prod (Figma 1764:209, built-in plus icon, centered 178px) vs Purchase (1764:239, caller-supplied icon, left-aligned) — same export name | Design system (shared) | One component (1764:209). Purchase call sites drop their duplicate plus icon; Purchase's left-aligned layout kept via `.tf-app.tf-prototype-purchase` CSS. | `test:final-redesign`, `test:retail`, typecheck |
| `ui.tsx` `TaskHeader` | Sales `disabled`, `backIcon`, context `<p>` vs Purchase `backDisabled`, context `<small>` | shared | Both props honoured; one markup with both class names; Purchase subtitle style moved to `> p`. | typecheck, `test:sales:v2*`, `test:retail` |
| `ui.tsx` `SearchInput` | Sales `iconSrc` vs Purchase `onScan` + approved `search.svg` default | shared | Both props; default icon = Purchase's approved `search.svg` (was lucide) — **visual change for Sales/More searches, reserved for Figma review**. | typecheck |
| `ui.tsx` `InlineAddAction` | Purchase only | Purchase | kept | — |
| `component-map.ts`, `approved.css` | additive on both sides | shared | union; duplicate `TertiaryAction` registry entry removed | `test:design-fidelity` (see E) |
| `Shell.tsx` taskScreen | Sales task routes; Purchase removed `/purchase`; More added `/more/production`, `/more/stock-movements` | shared | union minus `/purchase` (Purchase home shows tabs) | route sweep |
| `More.tsx` | #29/#15 (Tools/Administration groups, `canReadMaster` filtering) vs More 2567:5372 (account sheet, inline Connections) | More | More layout, **but `canReadMaster` row filtering and owner/admin-only Bridge row restored** (PR #33 had dropped both — access regression). Legacy contacts, Intelligence and Alteration-services entries are no longer on More home (More design decision; `/sales/services` still reachable from Sales). | `test:more`, sweep |
| `Godowns.tsx`, `Employees.tsx` | #15 canonical `NewAction`/`TaskHeader` vs More layouts | More | More layouts/nodes with #15 controls | `test:more` |
| `app/more/settings/page.tsx` | `AdminPage` vs `MoreSettings` | More | `MoreSettings` | `test:more` |
| `app/sales/history/page.tsx` | Sales `SalesInvoiceIndex` vs More `?issued=1` → old `SalesInvoices` | Sales | Sales index; More's `?issued=1` link lands on it | `test:sales:v2:invoice-display` |
| `SalesWorkspace.tsx` | Sales V2 vs More `?return=` Back + default-godown | Sales | Sales kept; More's source-aware Back added to issued header (validated by `safeMoreReturn`); default-godown rule moved into `lib/threadflo/sales-new-document.ts` | `test:sales:v2:records` |
| `ProductionOrders.tsx` | Production `?order=` (C01) vs More `?recordOrder=` (second detail path) | Production | Production kept; `ProductionSource` now links `?order=<id>&returnTo=/more/production/source/order/<id>`; `productionDetailReturnPath` accepts exactly that shape | `test:sales:v2:production-navigation` (extended) |
| `PurchaseHome.tsx` | Purchase records list (2387:8335) vs More S02 (2572:8959) | More owns record navigation; Purchase owns the file | Purchase rendering + More S02 search with `?q=` | sweep; **S02 visual NOT VERIFIED** |
| `CustomerEditor.tsx`, `package.json` | additive | — | union (`test:production:contracts` + `test:more*`) | — |
| `scripts/production-worker-directory-tests.ts` | same rename, different temp name | Production | Production kept | — |

## B. Four-module state audit

`state-registry.json` (generator: `scripts/integration/four-module-registry.py`).

| Module | Rows | Baseline |
|---|---|---|
| Purchase | 142 | 142 |
| Production | 69 | 63 core + 6 amendment (C01–C06) |
| Sales | 415 | 415 merchant-facing |
| More | 124 | 124 |
| **Total** | **750** | no node double-counted within a module; no node shared across modules |

Status: 741 CANONICAL, 9 SUPERSEDED — O38 `2464:15759`, F33 `2471:9974`, F35 `2471:10470` (→ C01 `2774:6085`); Purchase Item `2389:7048` (→ More `2582:5514`) and Supplier `2389:7090` (→ More `2658:6846`); S09 `2441:6563`, S12 `2441:6767` (→ browsing-first cart); O29 `2464:15066` (rejected header overflow, not revived); I32 `2475:10274` (→ ADV01–29 advance management).

Inherited verdicts (canonical rows, copied verbatim from each module's own matrix — **historical evidence, not current-head**):

| | PASS | FAIL | NOT VERIFIED |
|---|---|---|---|
| Visual | 645 | 28 | 68 |
| Functional | 692 (incl. 6 C01–C06 connected) | 6 | 43 |

Current-head verdicts: **visual NOT VERIFIED for 748 of 750** (O28/O43 "Edit ›" control PASS, below); functional is evidenced at suite/journey level (C, E below), not per state. Rows this integration changed carry an `integrationNote` (2572:8959, 2567:5372, 2574:5427, O28 2464:15042, O43 2464:15988).

O28/O43 linked creation-confirmation Edit (`2774:6085` route): **implemented** (`DemandPlanning.tsx`, `productionDetailHref` in `lib/production/detail-navigation.ts`, scoped style in `approved.css`). "Edit ›" opens the canonical C01 URL Sales already uses; `returnTo` is set only when the originating Sales Order is one of the order's own sources. C01/C02 keep every existing edit, allocation and issuance guard.

**Sales-UI journey (supersedes the seeded-order check in `evidence/o28-o43-edit/`).** Full 173-file chain on a loopback database (`threadflo_production_fixture_sales_bridge_editui`), Sales + Production test adapters, real Chrome at 390×844 (`scripts/integration/o28-o43-ui-journey.cjs`; prerequisites only in `scripts/integration/o28-ui-prereq-seed.ts`: owner, entity, godowns, two customers, one worker — no orders). All three Sales Orders and their Make lines were created through `/sales/orders?new=1` (custom item → Make → reference design → customer → Save sales order). Evidence: `evidence/o28-o43-ui/` (screenshots, `journey-log.json` with before/after DB snapshots, `checks/`).

| Item | Verdict | Evidence |
|---|---|---|
| O43 functional | **PASS** | SO (1 Make line ×2) → Create Production Order → work type → O43 → keyboard Tab+Enter on "Edit ›" → C01 (`order`, `returnTo=/sales/orders?id=<origin>`) → Edit order → note saved (200) → reload shows note → Back → C01 → Back → origin SO. |
| O28 functional | **PASS** | Origin SO has 2 Make lines (kurta ×1, dupatta ×1); planning selects the kurta lines of two SOs (2 + 1) → batch → O28 → "Edit ›" → C01 lists PRD and both source SOs → C02 quantity edit → reload → Back → origin SO. |
| O28/O43 visual parity ("Edit ›" control) | **PASS** | `comparison/O43-*.png`, `comparison/O28-*.png` vs native 2464:15988 / 2464:15042 (O28 SHA = registry `nativeSHA256`). Muted `rgb(104,95,109)` (reference ink identical), 400 11px/16px, text x=255 (ref 255), ink width 25px (ref 25), same row baseline ±1px, text "›" chevron, 103×44 hit area, 2px focus ring (`O43-edit-focus-3x.png`). Other card differences (generated long references, ▶ disclosure) are outside this control and not claimed. |
| C02 accessible labels | **PASS — no code change needed** | Both inputs are wrapped by their `<label>`; Chrome's own AX tree (CDP) names them "Customer contact" / "Internal notes" (source `labelwrapped`), also via Playwright `getByRole`. The earlier "no accessible name" note came from the in-app browser reader, not the DOM; withdrawn. Tab focus on both fields shows the 2px ring. |
| Sales UI creation → planning → editing | **PASS** | No Sales Order, Production Order or edit was inserted directly. |
| Batch quantity edit | **PASS** | Increase of the other SO's item 2→3 refused: 409 `amendment_not_committed` (SQL `demand_already_planned`: total may not exceed the line's unplanned + current allocation); DB snapshot identical; UI stays usable (message + Reload original context). Decrease 2→1 saved: revision 1→2, items 2+1 → 1+1, `sourceAllocations` and `production_plan_allocations` for that SO line 2→1, the other allocation unchanged, each allocation still on its original SO/line/item. The released piece becomes unplanned demand on the source SO (by design). |
| Production-origin Back | **PASS** | Order with a Sales source opened from the Production list (no `returnTo`) → C02 contact saved → reload persisted → Back → Production list (not the Sales source). Direct URL with `returnTo` = a Sales Order that is not a source → Back → Production. |

Side effects: note edit changed only `internalNotes`, `revision`, and `contact`, which C02 normalises from absent to an empty string because it always submits the field (no customer contact value was added); quantity edit changed only items/allocations/revision as above. Across the whole run every Sales Order is byte-identical (md5) at revision 1, `sales_order_revisions` unchanged, inventory units identical (md5), 0 stock movements, 0 job issues, 0 production jobs.

Checks on this code (`evidence/o28-o43-ui/checks/`): `test:sales:v2:production-navigation`, `test:sales:v2:demand-planning`, `test:production:planning`, `test:final-redesign` PASS; `tsc --noEmit` PASS; ESLint 0 errors; design-fidelity audit still FAIL with the **same 44 findings** (identical set; only `fontDeclarations` +1 from the new rule). Four of them are on this journey: C01/C02 dock buttons in `production-amendments.css:147-150` (pre-existing, issue 5).

**Follow-up fixes (targeted checks, `fixes` stage of the same script on the journey database; earlier journey evidence reused).**

| Item | Verdict | Evidence |
|---|---|---|
| C01 Back clears detail URL | **PASS** | `ProductionOrders.tsx` `home()` now removes only `order`/`returnTo` with `history.replaceState` (the Production routing convention); `section`, `entity` and list filters stay. Direct link without `returnTo`, with a non-source `returnTo`, and with `sourceOrderFilter`: Back shows the Production list, URL is `/production?section=orders&entity=…[&sourceOrderFilter=…]`, reload stays on the list (`FIX-back-*-after-reload.png`). Valid Sales origin still returns to `/sales/orders?id=<origin>` (`FIX-back-valid-sales-origin.png`). |
| Over-demand refusal message | **PASS** | `lib/server/production-amendments.ts` maps the SQL reason `demand_already_planned` to "This quantity is more than the Sales Order still needs…Nothing changed." with the same 409/`amendment_not_committed` code (client still knows the operation rolled back and reloads). Batch item 1→3 refused with that text, DB snapshot identical, then 1→2 saved on the same screen (revision 2→3, allocation for that SO line 1→2, other unchanged; SOs, stock, job issues unchanged). A stale revision still returns the generic conflict message (`checks/stale-revision-conflict.json`). SQL rule and atomic refusal unchanged. |

**Summary of verdicts.** Completed: "Edit ›" control visual parity (O28, O43); functional journeys O43, O28, Sales-UI creation, batch quantity edit, Production-origin Back, Back URL cleanup, over-demand message; C02 labels already valid (earlier finding withdrawn). Remaining, not part of this task: whole-screen visual parity of O28/O43 and C01/C02 is not claimed, and the design-fidelity audit still fails with the same 44 pre-existing action-ownership findings (four on the C01/C02 dock buttons, `production-amendments.css:147-150`; issue 5).

## C. Connected journey results (current head)

All on a fresh local PostgreSQL 17 with the complete 173-file integrated chain, fictional data, loopback only.

| Journey | Result | Evidence |
|---|---|---|
| **A** Purchase → inventory | **NOT VERIFIED (connected)**. Purchase's actual-browser harness needs the Purchase agent's own local Supabase stack (55421/55422, Purchase-only schema); not mutated. Domain suites PASS: `test:retail`, `test:retail:concurrency` (real PG: receipt replay, one winner per piece, revision race, role denial), `test:purchase-source`, `test:inventory`, `test:accounting`. | `evidence/tests/` |
| **B** Sales → Production | **PARTIAL.** Sales SQL/PGlite suites PASS (`sales:v2`, `demand-planning`, `fulfilment`, `completion`, `order-link-guards`, `production-edits`); `test:sales:connected` PASS on full chain. The combined UI harness (`sales-production-connected-ui.cjs`) could not run: its seed targets a partial schema. Two-SO shared-PRD browser journey NOT VERIFIED on this head. | `evidence/tests/reruns.json` |
| **C** Amendment while issued | **PASS** — five suites via real Next routes → native PG: unissued split edit with original JI untouched; 2-of-3 piece request; no pre-acceptance effect; explicit staff acceptance/refusal; replay/tamper/conflict/foreign-actor guards; 390×844 six-screen browser flow incl. committed-reply loss + reload + same-operation retry, double-tap guard, pending/accepted PDFs, Back; concurrency races; refusal → blocked reissue → boutique Job Receive → new linked JI; sequential second return/reissue with same barcode/cost; zero stock/custody/charge/money mutation. More-origin entry: Back target validated in unit test; not browser-driven. | `evidence/connected-production-amendment-*.log`, `evidence/journey-c/` |
| **D** Sales completion & finance | **PARTIAL.** `sales:v2:collections`, `aftercare`, `kept-corrections`, `initial-advance`, `receipt-prices`, `sales-refunds`, `cancellation` PASS (PGlite/native domain). Sales HTTP API suites (16) NOT VERIFIED: they depend on the Sales agent's incrementally-migrated fixture `threadflo_sales_v2_test_j`. | `evidence/tests/` |
| **E** Shared masters & permissions | **PARTIAL.** `test:more:schema` (full chain: GST unknown stays null, atomic edits, revisions/replay, audited contacts, scope) and `test:more:catalogue` (no stock/price mutation, role fence) PASS; `test:more` PASS. Cross-module navigation to the same item/supplier from Purchase/Sales: not browser-driven. | `evidence/tests/` |
| **F** Failure & replay | Covered within C (replay/tamper/stale/concurrent/foreign) and `retail:concurrency`; not exercised end-to-end for Purchase/Sales HTTP. | — |

### Browser route sweep (current head)

`scripts/integration/route-sweep.cjs` → `evidence/route-sweep/` (75 checks: 25 routes × 390×844, 320×700, 1280×900; fixture owner on the local connected server, Production adapter only).

- **Horizontal overflow: 0 of 75. "Page not found": 0 of 75.** Every Purchase, Production, Sales and More route resolves under the merged Shell.
- 5xx responses are environmental: the harness binds only the Production test adapter, so Supabase-backed Purchase/Sales/More APIs answer 503 "Operational backend is not configured" and those screens show their retry states (no data verified).
- `/more/production` → `500 /api/workspace/production-records` ("Authentication failed") under this harness; More's production-records read was not verified against the integrated DB.
- The C01 deep link was captured while loading (2 s capture); C01 itself is verified at 390×844 by the Journey C browser suite.

## D. Migration and security audit

- Integrated count **173** = main 104 + #29 55 + #21 10 + #33 4. No duplicate versions; no function or view is (re)defined by more than one branch. Checksums and source per file: `evidence/migration-manifest.json`.
- Fresh local PG17 rehearsal: **173/173 PASS** (`evidence/migration-chain.log`). Same harness as #29 (auth/storage scaffolding; pgvector as `real[]` — Vision not accepted).
- PR #37 (`20261124064921_production_stock_security_remediation.sql`, sha256 `aea64986…`): rehearsed at its timestamp position (#147 of 174) → **174/174 PASS**. Only `apply_stock_delta` EXECUTE (anon/authenticated → false) and the two legacy views (security_invoker, client SELECT revoked) change; every later function's grants are identical with or without it (`evidence/function-grants-*.txt`). Its default-privilege revokes did not break later migrations because they grant explicitly.
- Residual anon-executable SECURITY DEFINER functions (pre-existing on main): `vision_business_id`, `current_auth_business_ids`, `current_business_group_ids`, `user_can_access_business_group`, `bridge_is_member` (RLS helpers) and trigger `accounting_outbox_from_transaction` — needs security review, not changed here.
- Hosted history (read-only, `evidence/hosted-history-readonly.md`): the only reachable project is the **disposable** `ddteq…`. It has Vision 105–118 and `20261123235900_security_client_role_baseline` that no branch here contains, and lacks 52 of this branch's files. **Production/merchant target history: NOT VERIFIED.** No restored-data rehearsal was possible.
- Release blocker stands: PR #37 is verified locally only; hosted `apply_stock_delta`/view exposure remains until it is applied and verified on the actual target under separate authorisation.

## E. Remaining issues

| # | Class | Sev | Owner | Where | Action |
|---|---|---|---|---|---|
| 1 | Security/release blocker | Critical | Security owner | hosted DB; PR #37 | Apply/verify #37 on the real target with owner authorisation, backup/PITR. |
| 2 | Security/release blocker | High | Release owner | hosted migration history | Reconcile disposable/target history (105–118, 20261123235900, 52 unapplied, #37 out-of-order at #147) on a restored copy before any push. |
| 3 | — | — | — | O28/O43 follow-ups | Resolved: C01 Back URL cleanup and the over-demand refusal message (section B follow-up fixes). |
| 4 | External/device | High | Sales, Purchase | connected harnesses | Rebuild Sales API / combined-UI and Purchase actual-browser fixtures on the full integrated chain; rerun Journeys A, B, D, F end-to-end. |
| 5 | Integration defect (pre-existing rule) | Medium | Production (30), More (14) | `production-*.css`, `more.css` | `test:design-fidelity` FAIL: action appearance must be owned by `approved.css`. The 30 Production findings already fail at PR #29's head; More's 14 surface because #33 predates the #15 rule. |
| 6 | Integration defect (test fixture) | Medium | Production | `scripts/share-tests.ts`, `comms-local-db.mjs` | Inherited from #29: job-slip share needs `production_change_requests`, absent from the share fixture's migration subset. |
| 7 | Approved design difference | Low | More | More home | Legacy contacts, Intelligence, Alteration services removed from More home by #33; `/sales/services` still reachable from Sales. Confirm. |
| 8 | Design-quality (Figma review) | Low | Design | `SearchInput` | Default search icon now `approved/icons/search.svg` app-wide. |
| 9 | Design-quality (Figma review) | Low | Design | `TertiaryAction` in Purchase | Plus icon is now the 15px tertiary asset (was 17px `plus.svg` scaled to 15). |
| 10 | Design-quality (Figma review) | Medium | More + Purchase | `/more/purchases` | S02 2572:8959 now renders Purchase's records list + More search; More's recaptured PASS not inherited. |
| 11 | Approved design difference | — | Purchase/More | 2389:7048, 2389:7090 | Superseded by More masters; navigation verified only by unit/More suites. |
| 12 | Functional gap | Low | Production | `test:production:workers`, `test:sales:catalogue` | Fixture-dependent; not verified on this head. |
| 14 | External/hosted | Medium | More + Production | `/api/workspace/production-records` | 500 "Authentication failed" under the Production-only local adapter; verify More production records against an integrated backend. |
| 13 | Process | Low | Sales/Production agent | `/private/tmp/threadflo-production-amendment-qa/actual-amendments.json` | First amendments run overwrote this scratch trace (hard-coded path); later runs were redirected. Committed `docs/` evidence untouched. |

## F. Release verdict

| Category | Verdict |
|---|---|
| Four-module code integration | **YES** — merged, typecheck 0 errors, ESLint 0 errors (161 warnings), optimized build PASS |
| Cross-module functional correctness | **NOT VERIFIED** — Journey C PASS; A/B/D/E/F partial |
| Current-head regression safety | **NO** — 66/99 first-pass suites + 6 reruns PASS; `design-fidelity` and `share` FAIL (inherited); 20+ connected suites not runnable |
| Visual parity | **NOT VERIFIED** — no current-head visual acceptance; owner Figma review pending |
| Database migration compatibility | **YES locally** (173/173 fresh; 174/174 with #37) / **NOT VERIFIED** for hosted target |
| Security remediation | **NO** — PR #37 local only |
| Physical/provider acceptance | **NOT VERIFIED** |
| Ready for merge | **NO** |
| Safe for pilot | **NO** |

# Threadflo Vision, Phases 1–6: consolidated integration audit

Branch `codex/vision-phases1-6-integration-audit`. Audited 2026-11-23. Nothing here was deployed, merged, or applied to a hosted project. No flag was enabled outside a local test process. All database work ran in throwaway PostgreSQL 17 clusters on 127.0.0.1.

**Verdict: FAIL for the end-to-end definition of done.**

- **Backend:** passes on the real schema. Every migration from 001 to 116 applies in order. The chain from capture to an approved Product Passport attribute works through the real SQL functions and server code. Nothing operational changes except the approved Passport and the worker queue.
- **Shipped interface:** the Purchase camera creates draft-scoped references, which are excluded from the gallery onward. P1-3 is now fixed by a product-scoped capture screen opened from the Passport; it has not been exercised signed in (P1-5).
- **Signed-in workflow with real grants:** not run, because there is no isolated authentication environment.

## A. Executive summary

**What Vision can do today, in the backend:**

1. **Capture.** An employee photographs a saree in guided views (overview, body, border, pallu, motif).
2. **Regions.** The employee marks body, border, pallu and motif regions on the current photographs.
3. **Evidence only.** Specialist results are stored as evidence. Colour is labelled as photographic observation, not calibrated fabric colour.
4. **Motif features.** The pinned DINOv2 ViT-S/14 worker extracts a feature for each motif crop. This audit ran the real worker once locally (section F).
5. **Gallery and retrieval.** A manager reviews crops into a reproducible gallery snapshot. Retrieval ranks similar crops with an explicitly uncalibrated score. A missing feature returns `not_run`, never a fake abstention.
6. **Identities.** A manager confirms a motif identity: a recurring drawing, not a SKU or a whole design.
7. **Product links.** A manager approves the link from that identity to the product that was photographed. The read-only commercial view then shows that product's sales and stock, with explicit coverage.
8. **Promotion.** A purchaser with item-master editing proposes `motif.family` or `pattern.family`. A different owner, admin or manager, who is neither the requester nor the link approver, approves it. One revision-checked `save_clothing_profile` applies it.
9. **After application.** Revoking the source afterwards marks the promotion `needs_review`. The value is never silently removed.

**What is not established:**

- How accurate recognition is on real sarees: `NOT_EVALUATED — insufficient independently reviewed real-garment evidence`.
- That an employee can reach steps 4–8 from the shipped screens when signed in (P1-3 fixed in code, P1-5 not run).
- That a signed-in user with real Supabase grants can do so (section F, NOT RUN).

## B. Architecture map

```
Purchase draft (voucher_drafts line) ──► capture_assets (030/040/045 guards)
        │                                     │
        ▼                                     ▼
vision_capture_sessions (105) ◄── vision_capture_session_assets (generation, version, sha256)
        │ submit ─► enqueue_garment_job (105 wrapper → *_previous for legacy kinds) ─► visual_pipeline_runs
        ▼                                                                               │ claim / publish (031/032 + 105 wrapper)
vision_region_observations (106, orientation-aware geometry, superseded on retake)     ▼
        │                                                                     garment worker (lib/server/garment-worker.ts)
        ├─► vision_region_specialist_evidence (107, evidence only)            ├─ vision_capture_session → coverage proposal
        └─► enqueue_motif_feature_job (108) ─────────────────────────────────►└─ motif_feature → embedPinnedRegion (DINOv2, pinned sha)
                     │
vision_motif_references (108, product-target only for gallery) + review events ─► gallery snapshots (immutable, checksummed)
                     │                                                         └► retrieve_motif_snapshot (uncalibrated cosine)
vision_motif_identities / associations / aliases / relations / events (109, human decisions, evidence_eligible re-check)
                     │
vision_product_motif_decisions (111) ── binding proven by session target = product ──► products
                     │                                                                    │
                     │                         intelligence_report_source (035, read-only) ◄┘ sale_entries, sales_visit_lines, inventory_units
vision_attribute_promotions + events (113) ── save_clothing_profile (030, revision CAS) ──► clothing_profiles (Product Passport)

Research (separate): vision_eval_manifests / model_cards / promotion_events (110), vision_eval_reports (112),
vision_eval_publications + definer loaders (114). Research approval is always refused.
115: revokes EXECUTE from anon/authenticated on the functions 108/110/112/114 left at the hosted default.
116: snapshot publication and retrieval require live source eligibility (109).
```

**Human review points:**
- region save (employee);
- gallery review and snapshot (manager);
- identity confirmation (manager);
- product link approval (manager);
- promotion request (purchaser with `item_master_edit`);
- promotion approval (an independent governor).

No model output is accepted as a product attribute. The specialist function refuses `attributesAccepted`, `motifIdentityAccepted` and `modifiesOperations` (stage C).

## C. Branch integration report

**Source heads:** re-fetched on 2026-11-23 and identical to the expected heads.

| Phase | PR | Head | Base |
|---|---|---|---|
| 1 | #19 | `723ecb3` | main |
| 2 | #22 | `5a3e452` | #19 |
| 3A | #24 | `517ffcc` | #22 |
| 3B | #25 | `5efab03` | #24 |
| 4 | #26 | `64fbc0b` | #25 |
| 5A | #27 | `ced894b` | #25 (not used; replayed inside #31) |
| 5B | #31 | `ce8e02c` | #26 |
| 6A | #28 | `ec5970e` | #26 (contained in #30) |
| 6B | #30 | `3733494` | #28 |

**Ancestry.**
- The integration branch starts at `3733494` (6B), which already contains 1–4, 6A and 6B.
- The seven 5A/5B commits `64fbc0b..ce8e02c` were cherry-picked with `-x`, in order, as `0394358..99e9de5`. PR #27 and PR #28 were not replayed separately.
- No original branch was rewritten.
- `main` (`8a84da0`) is the merge base, and `main` has not moved since.

**Conflicts.**
- **`package.json`:** conflicted three times. The result is exactly 5B's `package.json` plus the two Phase 6 scripts.
- **Duplicate key:** the 5B branch itself carries a duplicated `test:vision-phase5b` key from `62c9075`; the integration keeps one.
- **No other overlap:** no other file is touched by both sides.
- **Union check:** the tree differs from 6B only by the 5B file set, and those files are byte-identical to `ce8e02c`.

**Integration commits.** These are new and unreviewed; everything before them is previously reviewed code.

| Commit | Change | Regression test |
|---|---|---|
| `a66c708` | 5B migration test recognises 105–114 (later 105–115) instead of asserting 113 is absent | `test:vision-phase5b` |
| `c25509c` | Evaluation digest v2 hashes identity status, canonical redirect, confirmedBy, association evidenceEligible and decidedBy | `test:vision-phase5b` (mutation-checked) |
| `4551977` | Migration 115: revoke anon/authenticated EXECUTE on 20 functions | `test:vision-real-schema` §2, §6 (mutation-checked) |
| `f9961d7` | Real-schema harness and suite | — |
| `93aeec9` | Phase 1 session API gated on `THREADFLO_GUIDED_CAPTURE`; link decisions also need `THREADFLO_MOTIF_IDENTITIES` | `test:vision-flags` (mutation-checked) |
| `3f631b7` | Real-schema §8–10: 20,000-source refusal, scale measurement, pinned worker | `test:vision-real-schema` |
| commit adding this document | Rename `module` in the Phase 3B test (lint error) and add this document | `npx eslint scripts/vision-phase3b-tests.ts`, `test:vision-phase3b` |
| `8cb6eaf` | P1-3: product-scoped saree capture opened from the Passport | `test:vision-phase2` (mutation-checked) |
| commit fixing P1-4 | Migration 116 (live eligibility in snapshots and retrieval) and a reviewer revoke action | `test:vision-real-schema` §9 (mutation-checked), `test:vision-flags`, `test:vision-phase3b` |

**Inventory against `main`:**
- 113 files and 11 migrations from #30 and #31 (`105`–`114`), plus the integration migrations `115` and `116`; one file per version.
- No file is duplicated or omitted relative to the union of #30 and #31.

**Other open PRs.**
- #21 (Purchase), #23 (Production), #29 (Sales V2) and #16 use timestamped migration versions such as `20261122052428_…`.
- #21 also edits `PurchaseCamera.tsx` and `PurchaseEntry.tsx`, the Phase 2 entry point (finding P1-6).

## D. Migration audit

**Environment.** `scripts/vision-real-schema-harness.ts`:
- A throwaway PostgreSQL 17.11 cluster with real migrations 001 onward.
- Platform pieces only:
  - `anon`, `authenticated` and `service_role`, with **hosted Supabase default privileges** (every new public table, function and sequence is granted to all three);
  - `auth.users` and `auth.uid()`;
  - `storage.buckets` and `storage.objects`.
- **pgvector stand-in:** pgvector is not built for this local PostgreSQL 17, so migration 016's single embedding column uses a `real[]` domain. No Vision migration uses `vector`.

| Check | Result | Evidence |
|---|---|---|
| 001–116 apply once, in order | PASS | `test:vision-real-schema` §1 |
| One file per version, 105–116 contiguous | PASS | §1, `test:vision-phase5b` |
| Pre-Vision functions replaced | Only `enqueue_garment_job` and `publish_garment_job`. Bodies are kept as `*_previous`, and security mode and grants are unchanged. | §2 |
| Pre-Vision functions dropped | None | §2 |
| Pre-Vision triggers, policies, table RLS or grants changed | None. Vision adds triggers only to Vision tables. | §2 |
| New Vision tables | 20, all with RLS, none granting anything to anon or authenticated | §2 |
| New functions executable by anon or authenticated | **20 before 115** (FAIL, P1-1); **0 after 115** (PASS) | §2, §6; probe output in section H |
| SECURITY DEFINER functions | 4, all in 114, all pinning `search_path` | §2 |
| Invalid constraints and indexes from Vision | None. Four pre-Vision `NOT VALID` constraints exist (`users_role_backend_check` and others) and are unrelated. | probe |
| Legacy garment enqueue and publish | Identical on a 104-only database and the full chain: product-image job, replay, no-source and other-business refusals, claim, wrong token, publish, replay, capture-run Passport save, stale-source failure | §7 |
| Existing Passport writes (`save_clothing_profile` with 040/045/054 triggers) | PASS through 6B promotion | §H, §5 |
| Sales and stock reporting (`intelligence_report_source`, 035) | PASS, read-only; the 20,000-source limit raises `report_scope_too_large` | §G, §8 |
| Capture asset guards (040 draft line, 045 removed photo) | Enforced. The audit fixtures had to use a real voucher draft line and real asset IDs; the stub suites never exercised these. | §3, §H |
| Concurrency (identity decisions, revocation, promotion approval) | PASS in the phase suites on real PostgreSQL (`test:vision-phase4:concurrency`, `test:vision-phase6b` integration). Not repeated on the full schema. | section G |
| Idempotent retries | PASS: session open, submit, region save, snapshot, request and decision replay | §A, §B, §D, phase suites |

**Rollback.**
- There are no down migrations.
- Rolling back 105 must rename `enqueue_garment_previous` and `publish_garment_previous` back before dropping the wrappers.
- 106–116 can be dropped in reverse order once their flags are off; their tables are referenced only by Vision.
- 113 writes only through `save_clothing_profile`, so any Passport change it applied stays in the document history and must be corrected with a Passport review, not by dropping tables.

## E. Permission matrix

**Who can do what.** The SQL roles are enforced in the functions. Branch grants (`entity_access`) are enforced in the server, from the authenticated actor.

| Action | Allowed | Refused (tested) |
|---|---|---|
| Open, attach, submit or abandon a session | Session owner. Owner, admin and manager may act on product sessions; draft sessions are owner-only. | Other employee (region_denied), `sales` role, other business (session_not_found) |
| Review or except coverage | owner, admin, manager | purchase (review_authority) |
| Save or remove a region | owner, admin, manager, purchase, inventory, production; drafts by their owner only | sales, another employee on a draft (§B) |
| Save specialist evidence | same as regions | any flag claiming accepted attributes, identities or operational change (§C) |
| Save a motif reference; review usability or inclusion | owner, admin, manager, purchase | — |
| Publish a gallery snapshot | owner, admin, manager | purchase (§D) |
| Retrieve | owner, admin, manager, purchase | other branch, other business (snapshot_denied, §D) |
| Propose an identity | owner, admin, manager, purchase | — |
| Confirm, merge or split an identity | owner, admin, manager | purchase (§E) |
| Propose a product link | owner, admin, manager, purchase | — |
| Approve or reject a link | owner, admin, manager | purchase (link_denied, §F); wrong product (link_unbound) |
| Read commerce | link roles, plus the server checks sales and inventory grants per branch | missing grant shows `not_permitted`, never zero (6A suites) |
| Request a promotion | owner, admin, manager, purchase with branch view and without `item_master_edit: false` | sales (403), manager with `item_master_edit: false` (403), other branch (403), other business (404) (§H) |
| Approve or reverse a promotion | owner, admin, manager who is neither the requester nor the link approver | requester (403), link approver (403) (§H) |
| Research manifest, report, model card | owner, admin, manager, server-side; research approval always refused | phase 5 suites |
| Any Vision function or table from database role `anon` or `authenticated` | none | §6, including a member's JWT |

**Not tested:**
- Signed-in users through real Supabase Auth and PostgREST: NOT RUN (BLOCKED, no isolated auth environment).
- Service-role key exposure to the browser: inspected by source only. All Vision RPCs are called from `lib/server` through `captureDB()`, `intelligenceDB()` or `passportDatabase()`. No `NEXT_PUBLIC_` key grants service role.

## F. End-to-end workflow results

**How it ran.** `npm run test:vision-real-schema` ran on real persisted PostgreSQL state across the full schema. Every step used the real SQL functions. Stage H used the real server modules through the local Passport adapter.

**What was synthetic or unavailable:**
- the photographs (generated rows; no pixels except in §10);
- the vision summary and the vectors published by the worker, except §10;
- the signed-in session.

| Stage | Result | Notes |
|---|---|---|
| A. Photograph | PASS (backend), NOT RUN (signed-in UI) | A product-targeted session reopens idempotently, a retake supersedes earlier regions, and submit is retry-safe. The Purchase camera opens draft sessions; the Passport now opens product sessions (P1-3 fixed). |
| B. Regions | PASS | Orientation-checked coordinates (asset orientation 6 → upright 800×1200), survive reopening, owner and role refusals, duplicate-safe |
| C. Analysis | PASS | Evidence-only; accepting attributes is refused. The real pinned DINOv2 worker ran on one synthetic crop: 384-d, checkpoint verified, MPS, about 1.6–2.2 s wall time including process start. Not a latency benchmark. |
| D. Gallery and retrieval | PASS | Reproducible checksum; draft reference excluded; `not_run` without a feature; uncalibrated ranking; branch and business isolation. Stale-source references are left out of new snapshots and not ranked (P1-4 fixed by 116). |
| E. Identities | PASS | Purchaser proposes, manager confirms; the draft reference cannot enter an identity. Merge, split, reversal and concurrency are covered by `test:vision-phase4` and its concurrency suite. |
| F. Product link | PASS | Human approval, only the photographed product; purchaser approval refused |
| G. Business records | PASS | Real 035 report source, coverage `complete` for the reconciled invoice. The 20,000-source limit refuses (§8). Units, returns, holds and merge conflicts are covered by `test:vision-phase6` on stub tables. |
| H. Passport attribute | PASS | Independent admin approves; `motif.family = ["bird"]`, `staff_observed`, producer = admin; Passport revision 1 → 2 |
| After application | PASS | Revoking the source gives `needs_review` with no Passport change. Superseded and reversal cases are covered by `test:vision-phase6b`. |
| Operational isolation | PASS | Across **every** non-Vision table, only `clothing_profiles` (the approved attribute) and `visual_pipeline_runs` (worker jobs) changed during the journey |
| Signed-in browser and API workflow with real grants | **NOT RUN (BLOCKED)** | No isolated Supabase Auth and PostgREST environment. The browser check used local test mode with synthetic previews only. |

## G. Regression results

Environment: macOS, Node 22.22, PostgreSQL 17.11, run from the integration branch with `NEXT_PUBLIC_SUPABASE_URL` unset.

**Vision and pipeline suites:**

| Command | Result |
|---|---|
| `npm run test:vision-capture-session` | PASS (10) |
| `npm run test:vision-phase2` | PASS (6) |
| `npm run test:vision-phase3` | PASS (5) |
| `npm run test:vision-phase3b` | PASS (11) |
| `npm run test:vision-phase4` | PASS (20) |
| `npm run test:vision-phase4:concurrency` | PASS (2) |
| `npm run test:vision-phase5` | PASS (5) |
| `npm run test:vision-phase5b` | PASS (6) |
| `npm run test:vision-phase6` | PASS (18) |
| `npm run test:vision-phase6b` | PASS (15; real PostgreSQL) |
| `npm run test:vision-real-schema` (new) | PASS (15, including §9 measurements and §10 on the real worker) |
| `npm run test:vision-flags` (new) | PASS (2) |
| `npm run test:vision-worker-stage` | PASS |
| `npm run test:vision-foundation` | PASS |
| `npm run test:garment-leases` (documented throwaway DB recipe) | PASS (9) |
| `visual-persistence-tests.ts` (same recipe) | PASS |
| `npm run test:garment-kurta` (same recipe, real local model) | PASS |
| `npm run test:garment-integration` (same recipe) | **FAIL**, pre-existing: an identical `colour.primary === 'green'` assertion fails on `origin/main` with the same recipe. It depends on the local model's colour output, and the Vision diff on this path only adds new job kinds. |

**Product, capture and operations suites.** The suites below exited 0. Several only print `PASS` for some checks; the counts are in the run logs.
- Smart Capture: `test:smart-capture`, `test:smart-capture-migrations`, `test:capture-v2`.
- Visual pipeline: `test:surface`, `test:visual-decomposition`.
- Inventory and accounting: `test:inventory`, `test:voucher-calculation`, `test:accounting`.
- Intelligence and Sales: `test:intelligence`, `test:sales-refunds`.
- Purchase and other operations: `test:purchase-source`, `test:retail`, `test:living-map`, `test:sharing-v2`, `test:ops-security`.

**Not run:** `test:production` and `test:share`. Both need their own isolated loopback database or server, which the audit did not provision. They touch no Vision file.

**Build and static checks.** These used the commands in `package.json`.

| Command | Result |
|---|---|
| `npx tsc --noEmit` | PASS (exit 0) |
| `npx eslint .` | FAIL, pre-existing: 2 errors, both in `design_handoff_purchase_invoice/support.js`, which is identical on `main`. The third error, in `scripts/vision-phase3b-tests.ts` (a variable named `module`), was fixed here; the file passes lint and `test:vision-phase3b` still passes. 133 warnings. |
| `npm run build` (`next build`) | PASS (exit 0, compiled with warnings) |

## H. Findings register

### P0

None found.

### P1-1. Vision functions executable by `anon` and `authenticated` (FIXED)

- **Where:** migrations 108, 110, 112 and 114. Twenty functions were never revoked from the hosted default grant, including the SECURITY DEFINER `load_reference_evidence(uuid,uuid,uuid)` in 114.
- **Failure:** an anonymous PostgREST caller who knows a business, branch and reference ID can call `rpc/load_reference_evidence` and read that reference's asset, observation, hashes, eligibility and worker output, bypassing RLS.
- **Reproduction:** without 115, `set role anon` cannot read `vision_motif_references` directly (permission denied), but `load_reference_evidence(...)` executes and returns `{"found":false}` for unknown IDs. With 115 the call returns "permission denied for function"; `service_role` still works.
- **Fix:** migration `115_vision_function_grants.sql` revokes EXECUTE from `public`, `anon` and `authenticated`, and grants `service_role`. 105–114 stay byte-identical to the reviewed PRs.
- **Regression:** `test:vision-real-schema` §2 lists every new function executable by those roles (mutation-checked: an empty 115 fails), and §6 covers `anon` and a member's `authenticated` JWT.
- **Remaining risk:** confirm the hosted project still uses Supabase's default function privileges before applying (read-only check). 115 is safe either way.

### P1-2. Phase 1 session API had no server-side flag (FIXED)

- **Where:** `lib/server/vision-capture-session.ts` (open, attach, correct, except, review, abandon, submit, status).
- **Failure:** with every Vision flag off, an authenticated user could open sessions and submit them, enqueuing `vision_capture_session` jobs into the shared garment worker queue.
- **Fix:** the same `THREADFLO_GUIDED_CAPTURE` gate as the Phase 2 region routes. The Purchase screen already shows guided capture only when `/api/vision/guided-capture` reports it enabled.
- **Regression:** `test:vision-flags` (mutation-checked).

### P1-3. The shipped interface could not reach gallery, identities, product links or promotion (FIXED, option a)

- **Where:**
  - `components/vision/saree-capture/SareeCapture.tsx`, the only guided-capture screen, always opened `targetType: "draft"`;
  - `publish_motif_gallery_snapshot` and `retrieve_motif_snapshot` (108) and `motif_identity_evidence_eligible` (109) exclude draft references;
  - `decide_product_motif_link` (111) requires a product-targeted session.
- **Failure:** a saree photographed from the Purchase camera can be reviewed but can never enter a snapshot, identity, product link or promotion, and no screen opened a product-targeted guided session.
- **Fix (decided by the product owner: capture from the Passport):**
  - `SareeCapture` takes `targetType` (default `"draft"`, so the Purchase screen and its session keys are unchanged). The session request is built by `sareeSessionRequest` in `lib/vision/guided-flow.ts`; a product session's idempotency key is derived apart from any draft with the same id.
  - New route `/products/[id]/saree-capture` opens a product-scoped session (`targetId` = product id, line = the Passport's profile line or `main`, as the existing Passport photo capture does). It is gated server-side by `THREADFLO_GUIDED_CAPTURE`, refuses users without Passport edit rights, and the server still validates that the product belongs to the branch.
  - The Passport (`/products/[id]/passport`) links to it when guided capture is on.
  - Saving photographs here does not change the Passport record; only an approved promotion (6B) does.
  - No migration, binding rule or approval rule changed. Option (b), draft binding, was not taken.
- **Regression:** `test:vision-phase2` checks that the Passport request is product-targeted with a distinct key, that the Purchase request and key are unchanged, and that the route and Passport link exist (mutation-checked: forcing the request back to `draft` fails it). `test:vision-real-schema` §A–H already proves the product-targeted backend journey.
- **Browser check:** with flags on and no backend, the route renders and fails closed with the backend error and a "Return to Passport" button; the Passport shows the link.
- **Remaining risk:** the signed-in screen journey is still not run (P1-5). Purchase-camera draft crops remain outside the gallery by design.

### P1-4. Stale-source references entered snapshots and retrieval; there was no revocation path (FIXED)

- **Where:** `publish_motif_gallery_snapshot` and `retrieve_motif_snapshot` (108) checked review state and `removed_at` only. Nothing in `lib`, `app` or `components` called `revoke_motif_reference`.
- **Failure:** a reference whose photograph was removed or retaken, or whose region was superseded, could still appear in a new snapshot and be ranked as a candidate.
- **Fix:**
  - Migration `116_vision_live_gallery_eligibility.sql` replaces both functions, unchanged except that each now requires `motif_identity_evidence_eligible` (109), the same live check identities, product links and promotion apply. 108 stays byte-identical to the reviewed PR; `CREATE OR REPLACE` keeps the 115 grants.
  - **Snapshot semantics:** a published snapshot is immutable and keeps its recorded membership and checksum. A new snapshot admits only live references. Retrieval re-checks each member live, so a member that went stale after publication is no longer ranked. Retrieval over an old snapshot is therefore reproducible only while its sources are unchanged, as it already was for `removed_at`.
  - **Revoke action:** `revokeMotifReference` (server, branch-scoped, behind `THREADFLO_MOTIF_GALLERY`), the `revoke` action on `/api/vision/motif-gallery`, and a "Revoke crop" button with a confirmation on the review screen. `revoke_motif_reference` (108) still decides who may revoke (the crop's owner, or an owner, admin or manager; a draft crop only by its owner). 109's trigger closes the crop's identity associations, and a promotion from it reads `needs_review` (§5); the Passport value is not removed. Revoked crops leave the review list.
- **Regression:**
  - `test:vision-real-schema` §9: 2,000 reviewed stale references are left out of a new snapshot, and a snapshot recorded while they were live ranks none of them (mutation-checked: an empty 116 fails). §D still ranks the live reference.
  - `test:vision-flags`: revoke refuses with 404 while the gallery flag is off. `test:vision-phase3b`: the screen sends `revoke` after confirming and drops revoked crops, and the route dispatches it.
- **Remaining risk:** the revoke button has not been exercised signed in (P1-5).

### P1-5. Signed-in workflow with real Supabase grants (BLOCKED)

No isolated Supabase Auth and PostgREST environment was available. Server-level authorization was tested with real server modules and actor objects (§H, the 6B suite); database-role isolation was tested directly (§6).

### P1-6. Merge and deployment coordination (OPEN)

- **Migration ordering.** Open PRs #16, #21, #23 and #29 add timestamped migrations (`2026112…`) that sort after `116`. If any of them reaches the hosted history first, the Supabase CLI refuses 105–116 as out of order unless they are explicitly included. Decide the order and apply 105–115 as one batch.
- **Shared Purchase entry.** #21 edits `PurchaseCamera.tsx` and `PurchaseEntry.tsx`, where Phase 2 mounts `SareeCapture`. Re-run `test:vision-phase2` and the guided-capture browser check after whichever merges second.

### P2 findings

**P2-1. Evaluation digest omitted label provenance (FIXED).**
- **Where:** `lib/vision/verified-evaluation.ts`, `sourceCanonical` and `associationCanonical`.
- **Failure:** identity status, canonical redirect and confirmedBy, plus association evidenceEligible and decidedBy, were not hashed. A canonical redirect changed the scored label under an unchanged digest (mutation run: "redirected must change the evidence digest").
- **Fix:** digest schema `threadflo.eval-evidence.v2`. Deterministic ordering and the report format are unchanged.
- **Regression:** `test:vision-phase5b`.

**P2-2. Link decisions available without the identities flag (FIXED).** `lib/server/motif-commerce.ts` now requires the identities flag too. Regression: `test:vision-flags`.

**P2-3. Obsolete migration assertion and duplicate script key in 5B (FIXED).** See section C.

**P2-4. Retrieval cost grows with the gallery.** Cosine similarity is computed in SQL over `jsonb` vectors.
- **Measured on this machine** before 116, when 2,000 reviewed references were ranked: snapshot about 1.7–2.1 s, one retrieval about 0.7–0.8 s, identity catalogue read 42 ms. After 116 those references are stale and short-circuit the eligibility check (snapshot about 40 ms, retrieval about 30 ms); that does not measure ranking 2,000 live references, which would also pay the per-reference eligibility joins.
- Expect roughly linear growth.
- **Remedy:** move to pgvector or precomputed norms before branch galleries reach several thousand references. No production throughput is claimed.

**P2-5. Vision shares the legacy garment queue's capacity.**
- **Where:** `claim_capture_job` (032) treats every non-invoice job as `garment`, with 2 concurrent jobs and 60 claims per hour per tenant.
- **Effect:** bursts of motif feature extraction can delay legacy garment jobs. Seen in code; not load-tested.
- **Remedy:** a separate kind or quota if pilot telemetry shows contention.

**P2-6. Promotion history is fetched per product row.** One request per row on the commerce page.
- **Measured:** one product's history read took 5 ms server-side on the fixture.
- No problem was observed at fixture scale. Batch only if pages show many rows.

**P2-7. Vision review pages have no in-app entry point.** `/purchase/motif-review`, `/purchase/motif-identities` and `/purchase/motif-commerce` are linked from nowhere, except the 6B Passport link into commerce. Navigation placement is a product decision.

**P2-8. Pre-existing `test:garment-integration` failure on `origin/main`.** See section G.

### P3 findings

These were carried over from 6B.1:
- **P3-1.** The Passport attribute view doesn't mark a promotion that needs review; it links to the history instead.
- **P3-2.** Product-scoped promotion history reads the product's current branch only.

## I. Research readiness

Still missing for any empirical claim about real-saree recognition:

1. Independently reviewed real-garment ground truth. Phase 4 records `labelIndependence: unrecorded` for every catalogue entry, so independent-review provenance is not captured.
2. At least 30 assessable holdout items from at least five distinct design families.
3. Measured worker-only model latency. §10 records one wall-clock run including process start; that is not a benchmark.
4. A frozen, published manifest over real business photographs.

Synthetic fixtures prove only the contracts. Status stays `NOT_EVALUATED — insufficient independently reviewed real-garment evidence`, and research approval is always `refused`.

## J. Production-readiness decision

| Area | Verdict | Condition |
|---|---|---|
| 1. Code integration | **CONDITIONAL GO** | Clean union and all Vision suites green. Merge order with #21 and #29 to be agreed (P1-6). Needs human review of the eight integration commits. |
| 2. Database migrations | **CONDITIONAL GO** for staging only | 001–116 pass on the real schema locally. Ship 115 and 116 with 105–114. Verify hosted default privileges and the timestamped-migration order. Not applied anywhere. |
| 3. Authenticated workflow | **NO-GO** | Signed-in run with real grants not executed (P1-5) |
| 4. Controlled pilot | **NO-GO** | P1-5 (P1-3 and P1-4 fixed) |
| 5. Research evaluation | **NO-GO** | Section I |
| 6. Production activation | **NO-GO** | All of the above |

**Proposed staged activation.** This was not executed. Use one staging environment with all flags default OFF.

1. **Apply 105–116 together.** Roll back if any pre-Vision function, policy or grant differs from §2's expectation.
2. **`THREADFLO_GUIDED_CAPTURE`** for named pilot users. Roll back on Purchase camera errors, failed sessions, or garment queue delay.
3. **`THREADFLO_REGION_SPECIALISTS`.** Roll back on specialist write errors.
4. **`THREADFLO_MOTIF_GALLERY`.** Roll back on feature-job failures or unacceptable retrieval latency.
5. **`THREADFLO_MOTIF_IDENTITIES`.**
6. **`THREADFLO_MOTIF_COMMERCE`.** Requires identities. Roll back on any coverage or permission anomaly.
7. **`THREADFLO_MOTIF_ATTRIBUTE_PROMOTION`.** Requires identities and commerce. Roll back on any unexpected Passport change; correct with Passport reviews, not by deleting.
8. **`THREADFLO_VISION_EVALUATION`.** Research only, independent of the operational chain, and never in production.

## K. Next steps (dependency order)

1. Review the integration commits on the stacked PR and decide where 115 and 116 live: separate migrations, as here, or folded into 108, 110, 112 and 114 before their PRs merge.
2. Review the P1-3 fix (product-scoped guided capture from the Passport).
3. Review the P1-4 fix (migration 116 and the reviewer revoke action).
4. Agree migration order and the Purchase-entry merge order with #16, #21, #23 and #29 (P1-6).
5. Provision an isolated Supabase project (auth and PostgREST, migrations 001–116, test users per role) and run the signed-in journey A–H (P1-5).
6. Only then begin the staged activation in section J on staging.

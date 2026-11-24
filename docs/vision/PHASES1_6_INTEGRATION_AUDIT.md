# Threadflo Vision, Phases 1–6: consolidated integration audit

Branch `codex/vision-phases1-6-integration-audit`. Audited 2026-11-23. Nothing here was deployed or merged. Staging (`zfxf…`) and production (`heda…`) were not touched. Local database work ran in throwaway PostgreSQL 17 clusters on 127.0.0.1. P1-5 ran on 2026-11-23 against the disposable hosted project `ddteqtrpqmsmfklgbrov` only, with flags enabled in a local dev server pointed at it.

**Update 2026-11-23 (integration round 2, `integration/vision-p1-5-p1-6`): CONDITIONAL.** The full integrated acceptance is in [`P1_5_P1_6_INTEGRATION_REPORT.md`](P1_5_P1_6_INTEGRATION_REPORT.md).
- P1-5 is a CONDITIONAL PASS: 18 signed-in API checks and 10 of 11 browser checks; camera capture NOT TESTED.
- P1-6 is CONDITIONAL: #16 is BLOCKED on a Sales-authority decision.
- Three new Vision defects were fixed (V2 region overlay, V3 snapshot timeout at 2,000 references, V4 crop labels), plus Critical shared-schema exposures S1–S3, fixed on the branch and test project only.
- Pilot: NO-GO pending the owner actions in that report's §10.

**Earlier verdict (kept): PASS for the backend and the signed-in API journey on a hosted project; the screen click-through and recognition accuracy are not established.**

- **Backend:** passes on the real schema. Every migration from 001 to 117 applies in order, locally and on the disposable hosted project. The chain from capture to an approved Product Passport attribute works through the real SQL functions and server code. Nothing operational changes except the approved Passport and the worker queue.
- **Shipped interface:** the Purchase camera creates draft-scoped references, which are excluded from the gallery onward. P1-3 is now fixed by a product-scoped capture screen opened from the Passport; its endpoints passed signed in on the hosted project (P1-5); the screen itself was not clicked through.
- **Signed-in workflow with real grants:** PASS, 14 steps over HTTP with real Supabase Auth users, PostgREST grants, private Storage and the DINOv2 worker (P1-5). It found one hosted-only defect, fixed by migration 117.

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
- That the shipped screens render and drive steps 4–8 when clicked by a signed-in employee. Their endpoints passed signed in (P1-5); the screens were not clicked.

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
117: the two promotion functions resolve pgcrypto from `extensions`, as hosted Supabase installs it.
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
- 113 files and 11 migrations from #30 and #31 (`105`–`114`), plus the integration migrations `115`, `116` and `117`; one file per version.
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
| 001–117 apply once, in order | PASS | `test:vision-real-schema` §1; hosted replay on `ddteqtrpqmsmfklgbrov` (P1-5) |
| One file per version, 105–117 contiguous | PASS | §1, `test:vision-phase5b` |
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
- 106–117 can be dropped in reverse order once their flags are off; their tables are referenced only by Vision.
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
- Signed-in users through real Supabase Auth and PostgREST: PASS on the disposable hosted project (P1-5). A member's JWT and `anon` get `42501` on Vision RPCs (including the definer loader) and tables.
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
| Signed-in API workflow with real grants | **PASS** (P1-5) | `scripts/vision-signed-in-hosted-tests.ts` on `ddteqtrpqmsmfklgbrov`; evidence in `docs/vision/p1-5-signed-in-evidence.json` |
| Signed-in screens clicked in a browser | NOT RUN | The screens call the same endpoints; rendering and gestures were not exercised signed in |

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
- **Remaining risk:** its endpoints passed signed in (P1-5), but the screen itself was not clicked. Purchase-camera draft crops remain outside the gallery by design.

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
- **Remaining risk:** the revoke action passed signed in over HTTP (P1-5); the button itself was not clicked.

### P1-5. Signed-in workflow with real Supabase grants (PASS, one defect FIXED)

- **Environment.** Disposable hosted project `ddteqtrpqmsmfklgbrov` (PostgreSQL 17.12, pgvector 0.8.2), checked by URL, service-key `ref` claim and pooler user before any write. Credentials in the git-ignored `.env.disposable.local`; no key, token or connection string is in a commit, log or this report. A local `next dev` on port 3150 used that file only, with the six Vision flags on. The worker refused to start without `THREADFLO_EXPECTED_SUPABASE_REF` matching.
- **Order of checks.** (1) Local gate `test:vision-real-schema`, all migrations on throwaway PG17: PASS. (2) Platform survey of the "31": no migration uses cron or `pg_net`; none alters `storage.objects` or triggers on `auth.users`; 009, 030 and 033 only insert buckets and add one restrictive policy, all allowed on hosted; the rest are `auth.users` foreign keys. Versions 001–117 are contiguous, one file each. (3) Hosted apply with psql, one file at a time, stopping on error, recorded in `supabase_migrations.schema_migrations` (117 rows).
- **Journey** (`node --env-file=.env.disposable.local --import tsx scripts/vision-signed-in-hosted-tests.ts`), 14 steps, all PASS:
  - **Seed:** 8 real Auth users signed in with passwords: owner, admin, manager, purchaser, sales, an item-edit-denied manager, an other-branch purchaser, and an other-business purchaser.
  - **0:** PostgREST returns `42501` to `anon` and to a member's JWT for `list_motif_gallery`, `load_reference_evidence` (definer), `vision_capture_sessions` and `vision_attribute_promotions`. The app returns 401 without a session.
  - **A:** product session from the Passport target; 5 JPEGs reserved, uploaded to private Storage by signed URL, verified and attached; reopening returns the same session; sales, other-branch and other-business users are refused; submit is retry-safe (one job); the worker publishes coverage.
  - **B:** motif region on the current photograph; sales and other-business saves are refused, as are a size that doesn't match the stored photograph and a stale hash.
  - **C–D:** the specialist result is stored as evidence only; the real worker ran DINOv2 on the stored crop (about 5.6 s wall time including process start; not a benchmark). The purchaser saves the crop and a manager reviews it; the purchaser's snapshot is refused (403); the manager's snapshot holds exactly that crop and its checksum is reproducible. Retrieval for a second product is `not_run` before its feature, then ranks the crop (`uncalibrated_ranking`, cosine 0.17 between two different photographs); other branch and other business are refused.
  - **E–G:** the purchaser proposes, the purchaser's confirm is refused, the manager confirms and accepts the crop. A link to the unphotographed P2 is refused; the purchaser proposes the P1 link, the purchaser's approval is refused, the manager approves (`operational_write = false`). The read-only commercial view lists P1.
  - **H:** sales, item-edit-denied, other-branch and other-business requests are refused; an invalid attribute returns 400. The purchaser requests; the purchaser and the manager who approved the link cannot approve; an independent admin approves; the Passport goes to revision 2 with `motif.family = ["bird"]` by that admin.
  - **5 / P1-4:** sales cannot revoke; the manager revokes the crop; the promotion reads `needs_review`; the Passport stays at revision 2; a new snapshot excludes the crop and the old snapshot no longer ranks it.
  - The run's 10 stored originals were removed from Storage; the rows stay in the disposable project for inspection.
- **Defect found and fixed (reproducible).** Promotion request and decision returned 503 on hosted. Hosted Supabase installs pgcrypto in `extensions`; 113 pins both promotion functions to `search_path=public`, so `digest()` is not found (`function digest(bytea, unknown) does not exist`). 108–112 already pin `public, extensions`. Fix: `117_vision_promotion_search_path.sql` (`ALTER FUNCTION … SET search_path = public, extensions`; bodies and 115 grants unchanged). The local harness missed it because 001 installed pgcrypto into `public`. The harness now preinstalls pgcrypto in `extensions` with the hosted search path. Mutation check: with 117 emptied, `test:vision-real-schema` fails at H with the same 503; with 117, the gate and the hosted journey pass. Staging and production will hit this unless 117 ships with 113.
- **Shortcut.** The Passport for P1 was seeded with the service role from the validated fixture, remapped to the uploaded photographs, rather than produced by a full garment profile run.
- **Not covered.** Clicking the screens signed in; the Purchase-camera draft session over HTTP (covered by §D of the gate); the real-garment accuracy question (section I).

### P1-5, round 2 (2026-11-23): integrated stack, browser, stale sources, scale

Run on `integration/vision-p1-5-p1-6` (#32 + #29/#23 + #21) against `ddteqtrpqmsmfklgbrov`. Details and evidence: `P1_5_P1_6_INTEGRATION_REPORT.md` §5–§7; `p1-5-signed-in-evidence.json`; `p1-5-gallery-scale.json`.
- **API, 18/18 PASS.** 10 real Auth users (Business A: owner, admin, manager, purchaser, inventory photographer, sales, item-edit-denied manager, other-branch purchaser; Business B: owner, purchaser). Coverage:
  - direct PostgREST refusal, signed-out, forged-JWT and cross-origin refusal;
  - private Storage originals;
  - region create, edit, remove and stale refusals;
  - 5 real DINOv2 worker jobs with replay and non-re-claim;
  - the include/exclude review, snapshot and top-5 retrieval;
  - identity, link and commerce refusals across branch and business;
  - concurrent independent approvals (exactly one applies);
  - the four stale-source cases (removal, retake, redraw, revoke) against an older snapshot whose checksum and membership stay unchanged, with control references still ranked;
  - operational isolation over every non-Vision table.
- **Browser, 10 PASS / 1 NOT TESTED.**
  - The photographer signs in on `/login`, opens the Passport, and resumes the product session (the retake and the removal are visible), and the state survives a reload.
  - Drawing, saving and removing a region work, after fix V2.
  - The manager's Revoke crop works: cancel sends nothing; confirm sends one POST, and the revocation is durable after refresh.
  - The identity screen shows eligibility truthfully, and the promotion history shows needs_review with nothing removed.
  - A sales user is refused, with all controls disabled.
  - Camera capture is NOT TESTED, because the browser pane blocks the camera.
- **New defects fixed:**
  - **V2:** the region overlay collapsed to 0 px in real browsers (`.gpc-view img` absolute).
  - **V3:** with 2,011 eligible references, snapshot publication took 8.2 s and returned 503 through PostgREST's 8 s timeout. Fixed by `118_vision_snapshot_review_join.sql`: 0.3–0.5 s, identical checksum.
  - **V4:** every crop was labelled "Crop 1".
- **Open (scale):** retrieval at 2,001 eligible members is p50 3.6 s / p95 4.7 s in the database, linear in gallery size (JSON cosine per member). This is acceptable for a pilot of about 200 references per branch (about 0.9 s), but needs the proposed `float8[]` + norm change before about 4,000.

### P1-6. Merge and deployment coordination (OPEN)

**Owner decision (2026-11-23): #29 Sales V2 is authoritative; #16 is superseded.** P1-6 is now PASS for the integrated set. #16's remaining guarantees are a gap-port list on V2 (integration report §10.1).

**Round 2 (2026-11-23): CONDITIONAL (before the decision).**
- `integration/vision-p1-5-p1-6` merges #29 (with #23) and #21 into #32. Conflicts are resolved and explained in its merge commit and in report §3.
- All 137 migrations apply in canonical order locally (`scripts/integration-migration-chain-tests.ts`) and on the disposable hosted project, recorded in its migration history: 001–117, the timestamped set, the security baseline, and 118, which was written after the timestamped set was already applied.
- Reproduced conflict: #16's `20261119083811` in its slot makes #29's `20261123085926` abort (`sales_v2_credit_amount_anchor_missing`, a text-anchored patch of `sales_visit_command`). With #16's unapplied migration re-versioned after #29's, everything composes (SQL only). #16's order-details UI competes with #29's, so #16 is BLOCKED on the owner's Sales-authority decision.
- New: migrations rely on legacy grant-all default privileges; check staging's `pg_default_acl` read-only.
- Merge plan: report §10.

**Round 1 notes (kept):**

- **Migration ordering (re-checked).** In this branch, 001–117 are contiguous with no duplicates. Open PRs #16 (`20261119083811`) and #23 (three `20261122…` files) add timestamped migrations; #21 and #29 add none. Timestamped versions sort after `117`, so if one reaches the hosted history first, the Supabase CLI refuses 105–117 as out of order unless they are explicitly included. Decide the order and apply 105–117 as one batch. Nothing was merged.
- **Hosted default privileges (new).** On first apply, the disposable project (created recently) granted tables created by `postgres` only `Dxtm` to `anon`, `authenticated` and `service_role`, with no function `EXECUTE`. That is Supabase's newer default. 114 of 252 tables were then unreadable even by the service role (`permission denied for table businesses`), because roughly 160 migrations rely on the older defaults that grant everything. The test environment was reset and replayed with the legacy defaults, as the local harness models them. Before applying to staging or production, read `pg_default_acl` for role `postgres` in `public` (read-only). If it shows the newer default, the migrations need explicit grants first. Not verified here, because staging was off-limits.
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
| 2. Database migrations | **CONDITIONAL GO** for staging only | 001–118 plus all #21/#23/#29 migrations plus the security baseline pass locally and on the disposable hosted project (P1-6 round 2). Ship 115–118 with 105–114, before any timestamped migration. Run the read-only staging checks first (report §10.2). Not applied to staging or production. |
| 3. Authenticated workflow | **CONDITIONAL GO** | Round 2: 18/18 API checks and 10/11 browser checks PASS on the integrated stack. Camera capture is NOT TESTED. |
| 4. Controlled pilot | **NO-GO** | Pending: (1) read-only staging/production checks for S1–S3 and default privileges; (2) ~~Sales authority decision~~ decided: #29 authoritative; the #16 → V2 gap port is not a pilot blocker for Vision; (3) review and land this branch's fixes (117, 118, security baseline, V2, V4); (4) a camera capture check on a real phone. Retrieval latency is acceptable at pilot gallery sizes (≤ ~200 per branch). |
| 5. Research evaluation | **NO-GO** | Section I |
| 6. Production activation | **NO-GO** | All of the above |

**Proposed staged activation.** This was not executed. Use one staging environment with all flags default OFF.

1. **Apply 105–117 together.** Roll back if any pre-Vision function, policy or grant differs from §2's expectation.
2. **`THREADFLO_GUIDED_CAPTURE`** for named pilot users. Roll back on Purchase camera errors, failed sessions, or garment queue delay.
3. **`THREADFLO_REGION_SPECIALISTS`.** Roll back on specialist write errors.
4. **`THREADFLO_MOTIF_GALLERY`.** Roll back on feature-job failures or unacceptable retrieval latency.
5. **`THREADFLO_MOTIF_IDENTITIES`.**
6. **`THREADFLO_MOTIF_COMMERCE`.** Requires identities. Roll back on any coverage or permission anomaly.
7. **`THREADFLO_MOTIF_ATTRIBUTE_PROMOTION`.** Requires identities and commerce. Roll back on any unexpected Passport change; correct with Passport reviews, not by deleting.
8. **`THREADFLO_VISION_EVALUATION`.** Research only, independent of the operational chain, and never in production.

## K. Next steps (dependency order)

**Round 2 (2026-11-23).** The integration report §10 supersedes the list below. In short:
1. Run the read-only staging and production checks for S1–S3 and the default privileges. If they are exposed, ship the security baseline first, on its own.
2. Decide Sales authority (#16 vs #29).
3. Review `integration/vision-p1-5-p1-6`, then land #30 → #31 → #32 with 117 and 118 (105–118 as one batch), then #23 → #29, then #21, then the security baseline, then #16.
4. Do a camera capture pass on a phone.
5. Before galleries pass ~2,000 references per branch, implement the retrieval vector/norm change.

Round 1 list (kept):

1. Review the integration commits on the stacked PR and decide where 115–117 live: separate migrations, as here, or folded into 108, 110, 112, 113 and 114 before their PRs merge.
2. Review the P1-3 fix (product-scoped guided capture from the Passport).
3. Review the P1-4 fix (migration 116 and the reviewer revoke action).
4. Agree migration order and the Purchase-entry merge order with #16, #21, #23 and #29 (P1-6).
5. Review the P1-5 fix (migration 117 and the hosted-faithful harness). Read staging's default privileges, read-only (P1-6). Click through the Passport capture, review, identity, link and promotion screens signed in against the disposable project.
6. Only then begin the staged activation in section J on staging.

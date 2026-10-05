# Product analysis: one stored run, two presentations

## Scope and evidence

Implementation branch: `codex/product-analysis-trace`. Fetched `origin/main` before editing: `0acce42` (still the latest fetched main). Existing invoice-ingestion edits were preserved. No deployment, hosted SQL, customer mutation, or hosted inference probe was performed.

## Architecture, verified from imports and routes

```text
PurchaseEntry → ClothingEnrichment ─┐
SharedPassport → ProductPhotoCapture├→ private capture asset / retained upload outbox
                                   └→ POST capture/assets/:id/finalize
                                      product-photo-finalization + RPC 040
                                      clothing_profiles + capture_runs
                                      visual_pipeline_runs (lease protocol 031)
                                      standalone scripts/garment-worker
                                      runCaptureGarment / analyseGarmentBytes
                                      stored per-photo Decomposition + mapping snapshot
                                      appendVisual → canonical observations / review history
                                      resolveProductKnowledge
                                      SharedPassport / catalogue / Ask

Owner/admin Product Detail → Inspect analysis → exact read-only trace
                                             → Vision Lab saved mode
                                                (same stored Decomposition, no inference)
```

| Entry | Classification | Actual behavior |
|---|---|---|
| New PurchaseEntry | Canonical | ClothingEnrichment, private capture, finalization, durable run. Product links use PassportButton. |
| `/products/:id/passport` | Canonical | SharedPassport; ProductPhotoCapture; shared knowledge/review APIs. |
| SalesWorkspace | Canonical reader | PassportButton opens the same SharedPassport for the exact product. |
| ItemMasterV2 | Canonical | Existing product uses SharedPassport. |
| InventoryWorkspace / ProductionWorkspace | Canonical reader | PassportButton, no separate inference. |
| VoucherForm | Legacy compatibility | PurchaseVisionWatcher and rememberedVisual remain for historical draft candidates. Canonical-profile lines are excluded from legacy watcher/patching. Visible current enrichment uses ClothingEnrichment. |
| GarmentCapture / AnalysisScreen / AttributeReview exports | Unused legacy presentation | Only stale VoucherForm imports remain; no JSX call sites found. Retained rather than deleting compatibility code blindly. |
| `/products/:id` VisualFingerprintTab | Legacy compatibility | Older visualAttributes/components/media authoring. Not the canonical model-result authority and not migrated here. |
| Vision Lab uploads/fixtures | Technical research | Existing visual-decomposition job path; shared inference engine, separate research records. |
| Vision Lab saved-product mode | Technical inspection | GET-only exact authorized canonical run/photo; no queue, similarity mutation, correction write, or inference on open. |

The existing optional `clothingProposals` quick-details provider remains inside the canonical durable job; it is not a new pipeline. Its raw checkpoint and canonical observations remain preserved. SAM/DINO/Qwen outputs are stored under `output.views[assetId]`. New worker checkpoints also store `output.mappings[assetId]` with adapter version/profile revision. Historical runs have no mapping snapshot, so the debugger explicitly labels mapping re-evaluation against today's profile.

## Debugger and permissions

`/more/product-analysis` accepts exact product ID/code, profile, asset and capture run. Product Detail's owner/admin-only **Inspect analysis** link carries the selected source and exact scope. The API independently checks owner/admin, business, branch/product/profile, run and asset membership. Code lookup uses equality filters, not interpolated filter expressions. All responses are no-store.

Trace sections cover media accessibility/main/active state, profile, capture run, durable job/lease, heartbeat, stored stage runtime/errors, original semantic proposals/rejections, persisted mapping, current mapping, canonical observations/review history, and the same ProductKnowledge returned by shared Product Detail. Mapping rows correlate source, target, attribute, value and imported observation IDs; they explain human precedence, historical source filtering and missing imports. UI projection shows reviewed versus suggested versus unknown, with unknown fields remaining unknown.

Saved mode returns only one authorized decomposition and authorized image route. Raw breakdown now requires owner/admin too. Diagnostic serialization strips claim tokens, credentials, private object/local paths, signed URLs, prompts and excessive text. Regular polling returns counts and safe stage summaries, not vectors or raw model output. Retail ClothingEnrichment hides technical stage lists from ordinary staff.

Codes follow the requested taxonomy: A no photo; B legacy-only; C inaccessible/incomplete capture; D missing/ambiguous profile; E no run; F no recent worker; G failed job; H unavailable/invalid semantic stage; I rejected semantics; J adapter/import gap; K existing observation omitted by resolver; M human review wins. L is a frontend rendering discrepancy: compare the resolver/UI projection to the rendered screen, rather than claiming the server can inspect the browser. More than one code can apply. K can be intentional for superseded photos, not a resolver bug.

## Category bridge and mapping

`garmentMapping` preserves category as an unreviewed proposal and emits MAPPED, SKIPPED_UNKNOWN_VALUE, SKIPPED_CATEGORY, SKIPPED_REGION, SKIPPED_CONTRADICTION, SKIPPED_UNSUPPORTED_MAPPING and SKIPPED_EVIDENCE. Category proposals have CATEGORY_SUGGESTION status, not automatic acceptance.

`GET/POST /api/capture/profiles/:id/category` reads stored current-source output. Explicit confirmation is allowed only for an unknown single-component profile with no existing region structure, using existing permissions and revision CAS. It creates registry-compatible logical slots, records an idempotent staff-note confirmation, retains all evidence/review history and remaps compatible saved observations. It does not change product identity/code, manufacture region visibility, or call a model. Superseded sources and sources_changed jobs are excluded; concurrent profile changes fail CAS. Model suggestions never overwrite human selections.

The current Qwen adapter supports broad colour, neckline/collar, sleeve length/style, motif family and work appearance. Border and other unsupported vocabulary remain recorded with an explicit reason, not guessed. Material composition is never inferred. Whole-photo evidence is labelled unlocalized; SAM garment masks are not verified semantic part localization. Expired processing leases are presented as waiting for recovery rather than active model execution; polling does not mutate the queue.

## State presentation

No photo → Add photo. Local outbox → saved on device/uploading, analysis not started. Verified upload/finalization remain separate durable checkpoints; attachment and run creation are atomic under 040, so there is no artificial waiting screen between them. Attached photo without run → Analysis not started. Queued → Waiting for analysis; missing heartbeat → Analysis service unavailable. Processing → Finding details. Failed stages with useful suggestions → Some suggestions available. Completed with suggestions → Suggestions ready; without suggestions → No reliable details found; reviewed-only → Reviewed details saved. Failure/stale/cancelled retain explicit states. Human reviewed values remain visible independently of job state. Server counts come from the canonical resolver.

## Behavior audit (not accuracy)

| Stage | Verified implementation |
|---|---|
| Source | Canonical worker applies sharp auto-orientation and JPEG quality 94 before model analysis. Original private file is not overwritten. |
| Classical | Working max dimension 420; white alpha flatten, sRGB→CIELAB-D65, deterministic k-means; foreground border-distance plus center cluster; heuristic garment/component boxes; Sobel texture; decorative-colour connected components, overlap suppression and motif grouping; explicit 64D L2 descriptors. |
| Orientation caveat | Standalone lab engine sizes from pre-rotation metadata; raw EXIF-rotated research inputs need separate geometry validation. Canonical caller supplies already oriented bytes. No accuracy claim for these heuristics. |
| SAM | SAM 2.1 Hiera Tiny, revision `2b90b9f5ceec907a1c18123530e92e794ad901a4`; prompts from classical regions. Motif/border-band SAM prompts excluded. Invalid masks ignored; containment failures flagged. Masks remain geometric evidence, not semantic truth. |
| DINO | Local verified `dinov2_vits14`, source crop resized 224×224 bicubic; ImageNet mean/std normalization; 384D L2 vectors. Retrieval-only; cosine is not product identity/probability. |
| Qwen | Local Qwen/Qwen2-VL-2B-Instruct, revision manifest `895c3a49bc3fa70a340399125c650a463535e71c`; processor min256×28²/max512×28² pixels; deterministic generation max280 tokens; bounded vocabulary, sleeve/category contradictions rejected, original proposals/rejections retained. 180-second subprocess deadline. |
| Durability | Lease heartbeat, claim fencing, per-stage saved outputs, bounded retries, profile revision/source guards. Successful stage checkpoints can survive later failures. |

## Traced local failure

`scripts/product-analysis-trace-tests.ts` uses the saved kurta decomposition with **synthetic semantic proposals**, not fresh inference:

1. Unknown profile + Qwen-shaped V-neck proposal → SKIPPED_CATEGORY (**J**). Model stage is ready; no model-failure claim.
2. Explicit Kurta confirmation → neckline slot + saved-source observation → resolver pending `v_neck` → SharedPassport uses the shared projection.
3. Replace source → observation remains in history but resolver omits it (**K**, intentional stale-source filtering).
4. Human selects round neckline, then late V-neck arrives → round remains reviewed (**M**).

Code inspection also found **L**: whole-component observations (including unknown-category colour/motif/work) were resolvable but not rendered by region-focused Product Detail. Product Detail now reads `knowledgeDetails` and renders whole-component fields for every category.

No authorized staging product was supplied. This local fixture does not prove the cause of a particular customer's missing result.

## Readiness / rollout boundary

Local `garment-readiness.py`: CPU, torch2.14.0; SAM checkpoint verified, DINO checkpoint/source digest verified, semantic files and manifest verified. This checks files/capability, not successful inference or a running hosted service.

040/041 were exercised in isolated PGlite finalization fixtures; worker lease tests used a new loopback PostgreSQL database. Existing `/api/internal/product-capture-readiness` is linked by the debugger and reports schema RPC, heartbeat/capabilities, waiting count and oldest queued job for the authorized business.

Read-only hosted check of the repository's explicitly bound staging project (`zfxfdnwidxkwbznmnwoy`): `product_photo_finalizations` (040) and `product_profile_bindings` (038) are exposed (204 HEAD). `product_capture_readiness` returns 404/PGRST202; `product_worker_heartbeats` returns 404/PGRST205; the queue query with `lease_protocol` returns 400/42703. Thus 041's readiness/heartbeat surface is unavailable, and the durable queue schema is incompatible (missing lease column). Table presence alone does not prove every 040 function/trigger is installed. Backlog and oldest wait could not be measured with the required durable-queue filter. Worker activity cannot be established without heartbeat infrastructure; do not equate this with proof that no host process exists.

**Remaining:** staging migration inventory/reconciliation (031/040/041) requires approval; hosted worker deployment/heartbeat and one authorized real staging product/fresh photo probe still need verification. Fresh model execution and accuracy were not assessed this turn. No new migration is required for this product-debugger code. The separately pending invoice-ingestion 050 belongs to earlier work and was not deployed here. No remote SQL or writes were executed.

## Main changed areas

- New internal analysis API/page, `lib/server/product-analysis-trace.ts`, `lib/passport/analysis-trace.ts`.
- SharedPassport/More links; Vision Lab saved mode; raw breakdown role gate.
- `garment-mapping.ts` diagnostics and worker mapping checkpoints.
- Category endpoint/helper/CategorySuggestion control.
- Shared resolved projection and photo-state copy/counts.
- Legacy watcher canonical-profile guard.
- `product-analysis-trace-tests.ts`, updated photo-progress tests.

## Validation

Passed locally: product-photo experience/recovery/finalization; product knowledge integration; passport; capture-v2/schema/type generation; visual decomposition; intelligence; new mapping/category/trace/security tests; photo-progress labels; independent PostgreSQL worker lease/race/recovery/cancellation tests; TypeScript and production build. Targeted ESLint had no errors, existing native-image warnings remain. The npm `tsx` wrapper hit sandbox IPC restrictions; equivalent tests passed using `node --import tsx`. The separate garment-poll HTTP suite was not run (requires its own local API fixture). Full fresh-model garment integration was not claimed or substituted with a cached result.

Browser QA passed at `http://127.0.0.1:3151`: Chrome, 390×844 and 1280×900, Playwright fallback (Browser plugin and agent-browser CLI unavailable). Product Detail rendered V-neck as a suggestion; Inspect analysis opened the scoped trace; its link opened the saved canonical Lab result. Zero mutation/model-trigger requests; staff gate passed; meaningful pages, no framework overlay or page errors. All APIs were mocked. A late fixture-similarity response race found during QA was fixed with cancellation and stale-response protection. No real product was created, uploaded, reviewed or deleted. The preview's inherited staging banner was cosmetic; hosted Supabase was disabled for the passing run.

Screenshots: `/private/tmp/analysis-product-mobile.png`, `/private/tmp/analysis-trace-mobile.png`, `/private/tmp/analysis-lab-desktop.png`. Browser harness and generated fixture are outside the repository under `/private/tmp/threadflo-analysis-*`.

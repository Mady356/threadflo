# Product-photo integration handoff — 2026-10-03

Branch: `codex/product-photo-integration`, based on `main` at `1b54f81`.
Existing uncommitted product UI work was preserved and connected, not replaced.
No commit, push, remote migration, infrastructure provisioning or production deployment was performed.

## Status and boundaries

| Claim | Evidence/status |
| --- | --- |
| Implemented in code | Durable photo finalization, purchase binding, shared review/resolution/media, compact passport response, recovery/polling, worker readiness and partial retry |
| Tested locally | Isolated PostgreSQL/PGlite integration, independent worker/lease tests, actual kurta model execution, helper/contract tests, mocked browser journeys, operational regressions, typecheck/build |
| Verified against staging | Configuration host only, read-only: `zfxfdnwidxkwbznmnwoy.supabase.co`. No authenticated hosted upload or schema acceptance claim |
| Deployed to production | No. Production `hedaspnaeqwekzdeuukd` was not modified |
| Measured model accuracy | No. One fixture demonstrates execution/recovery, not accuracy |

Do not interpret passing local tests as release approval. Hosted Storage/TUS, authenticated cross-module journeys and the Linux worker package remain release gates.

## Implemented request flow

1. The browser retains the original and stable operation ID in the existing IndexedDB photo outbox.
2. The existing authorized capture reservation supplies private direct-upload credentials. Upload session/checkpoint information survives reload.
3. Small files use signed standard uploads; files above 6 MB use dynamically loaded TUS, 6 MB chunks and signed `x-signature`. The original bytes are preserved.
4. The server verifies the stored original. `POST /api/capture/assets/:id/finalize` authorizes the exact target and constructs the canonical profile/run data.
5. One short Postgres transaction attaches the asset, updates/creates the profile, records its relationship and enqueues on the **existing** garment job authority.
6. Only confirmed attachment clears the retained local file. A lost response replays the same operation; changed operation content conflicts.
7. The worker claims/renews/publishes independently. Status GET is read-only, lightweight and does not consume attempts.

Storage and Postgres are not one distributed transaction. An uploaded-but-unattached original is retained and retried, never falsely reported as attached. Closing a browser before upload finishes does not upload its unsent bytes; reopening is necessary.

The TUS implementation follows current [Supabase resumable-upload guidance](https://supabase.com/docs/guides/storage/uploads/resumable-uploads) and [standard-upload guidance](https://supabase.com/docs/guides/storage/uploads/standard-uploads). Hosted interoperability is not yet tested.

## Identity and receipt binding

- Capture reservation snapshots the creator-owned draft line's existing identity on the server.
- Finalization and receipt binding serialize on the same document identity; the browser's `clothingProfileId` is not the sole binding mechanism.
- Employee capture / manager receipt is permitted only through validated same-business/branch relationships and current membership.
- Removed lines, changed established identities, ambiguous drafts and mismatched scope produce conflicts while retaining originals.
- Initially unassigned product identity may be established at receipt. An already-known identity cannot silently change.
- Standalone Item Master captures use a server-recognized `item:<uuid>` pending scope, remain creator-private and do not invent a purchase or auto-merge into a product.
- No stock/accounting entries are created by capture or model completion.

## Shared contracts

### Product knowledge

`lib/passport/resolved.ts` defines the versioned `ProductKnowledge` projection: exact subject scope, profile revision, selected observation, pending suggestions, conflicting claims, explicit availability and original provenance/evidence references. Canonical selections win; later model observations do not automatically become selected. Legacy claims remain distinct rather than being rewritten as visual verification.

The active Product response, catalogue projection and product-context Ask path use this resolver. Ask's exact-product facts response is deterministic. Operational calculations still use existing domain services. This does not claim that every historical knowledge endpoint or every natural-language question has been migrated: the legacy knowledge endpoint remains separate, and product-context Ask currently returns the product-facts projection rather than a complete mixed operational/product tool planner.

`lib/server/passport-review.ts` is shared by active passport/profile review endpoints. Registry/category/component/region/evidence validation, actor identity, append-only history, operation replay and optimistic revision checks apply to accept, set/correct, reject, clear, unknown and not-visible. Unknown does not mean clear; closing a panel does not review anything.

Production database failures no longer silently redirect shared knowledge persistence to files. An explicit non-production local test store remains possible.

### Product media

`ProductMedia = { id, source, role, main, thumbnail, display, original }`.
IDs are stable capture IDs or namespaced legacy IDs, never signed URLs. Delivery uses permission-checked product routes. Capture lists use thumbnails, detail uses the existing display derivative, and explicit inspection uses originals. Legitimate linked legacy images remain display-only references with no invented observations. Duplicate legacy links are deduplicated by asset identity.

Gallery inclusion, role, main selection, exact replacement and analysis inputs are separate. Adding another Front does not retire the previous Front. Main selection does not enqueue inference. Analysis is bounded to eight selected/current inputs while the gallery may contain more.

### Passport response and frontend

`lib/passport/contract.ts` validates the existing passport endpoint's identity, permissions, gallery, knowledge and analysis envelope. `compact.ts` bounds initial proposal/review content; full sanitized history is fetched separately with `?view=history`. Stored append-only history is unchanged. Stock remains independently loaded through existing authorized services.

`photo-upload.ts` connects PurchaseEntry, ItemCapture, ClothingEnrichment and ProductPhotoCapture to the same durable finalization contract. Failed originals have explicit retry; Purchase resumes all pending additions, not only the newest thumbnail. `use-analysis-status.ts` provides non-overlapping polling, bounded backoff, hidden/offline pause, reconnect/visibility refresh and scope-change cancellation. Product refresh preserves the selected image and pending editor state.

## Additive migrations and rollout

- **040_product_photo_finalization.sql**: source-line snapshot, private idempotency receipts, receipt/finalization locking and binding, atomic finalization RPC. Service-role-only execution; browser roles are denied.
- **041_product_worker_readiness.sql**: private worker heartbeat, read-only capability RPC and partial-stage retry on the existing queue row.

These are new migrations, not edits to deployed predecessors. Check actual target schema against required predecessors through 039 before applying; do not blindly replay earlier migrations. The scripts are once-only migrations, not generally safe to paste repeatedly.

Proposed next remote validation, **requiring approval**:

1. Project: staging **zfxfdnwidxkwbznmnwoy**, never production. Read-only schema/storage/function/policy comparison first; report drift.
2. Apply only reviewed 040/041 after verifying predecessors and taking the normal backup/checkpoint.
3. Use a dedicated test tenant and named employee/manager accounts; create test products, draft lines and fixtures only.
4. Upload small/large real images via standard/TUS; interrupt/reload, replay finalization, inspect one attachment/job, then test before/after/racing receipt and deleted/remapped lines.
5. Start the approved worker with pinned model mounts, inspect readiness, prove fresh claim and fenced retry without an open browser.
6. Correct an attribute and read the same exact-product value in Product, Sales/catalogue and Ask. Verify denied roles/cross-tenant access and independent stock failures.
7. Keep fixtures identifiable. No customer record deletion or automated original cleanup is authorized.

## Local verification

New isolated databases were created; no pre-existing database containing user work was reset:

- `threadflo_photo_isolated_20261003_01` on local port 55439: two independent Postgres connections demonstrated both receipt-first and finalization-first locking/binding.
- `threadflo_garment_integration_20261003_new`: independent worker/lease and real-model integration.
- `threadflo_production_isolated_20261003_01`: existing Production operational suite.
- Fresh in-memory PGlite instances rerun the latest migration/standalone scope tests.

Commands/tests run successfully during this integration:

| Tests | Coverage and qualification |
| --- | --- |
| `scripts/product-photo-finalization-tests.ts` | Atomic attachment/enqueue, replay/conflict, before/after receipt, employee/manager, no browser profile ID, removed/remapped lines, denied creator/roles, rollback retains original, standalone private item scope, partial retry, RPC privileges. PGlite by default; independent connection race requires its fresh local PostgreSQL option |
| `scripts/product-photo-recovery-tests.ts` | Mocked storage/network lost-response recovery, stable operation, no re-upload/duplicate job, local bytes retained until confirmation |
| `scripts/product-knowledge-integration-tests.ts`, `scripts/passport-tests.ts` | Shared review/projection helpers, neckline consistency, late prediction preservation, clear/reject/unknown/not-visible, replay/CAS, component colour, bounded analysis/gallery, legacy media. Not authenticated HTTP end-to-end |
| `scripts/product-photo-browser-tests.cjs` | Local fixture UI with mocked bootstrap/uploads/mutations, recovery across reload, viewer/edit/shade flows; 320/390/1440 px, larger text, no JS errors. Not hosted Storage/auth verification |
| Garment lease/integration/capability suites | Independent owners, lease renewal/expiry, stale-write fencing, recovery, polling does not claim, missing-model reporting, late results versus human selections |
| Real kurta + partial retry | Actual model execution described below; no accuracy claim |
| `test:capture-v2`, product-photo-experience, intelligence | Contract/migration/generated types and related behavior |
| Voucher calculations, ops-security, inventory, Sales legacy, accounting, Production | Existing regression suites; accounting memory-backed, Sales PGlite, Production isolated PostgreSQL |
| Typecheck, targeted lint, production build | Passed during integration; targeted lint has existing image/hook warnings, not a zero-warning claim |

Browser evidence in `/private/tmp`: `product-integration-1a.png` through `product-integration-1f.png`, `product-integration-1f-failure.png`, `product-integration-responsive-320.png`, `product-integration-responsive-1440.png`, `product-integration-large-text.png`. Fixture colours/text are synthetic, not model conclusions.

The Production regression suite exposed two existing issues fixed here: reads of absent top-level product-code columns (now taken from metadata), and concurrent idempotent command replies leaking provisional loser IDs. Commands now return the authoritative committed snapshot and the UI refetches authorized stock/job state. Database idempotency was preserved.

## Worker package and actual measurements

See `workers/ai/README.md`, Dockerfile, pinned requirements, `scripts/model_manifest.py`, `garment-readiness.py` and `vision_device.py`.

- Independent Node worker uses existing DB leases, one model job per process, periodic lease/worker heartbeat, explicit project binding, graceful stop of new claims.
- Device policy supports explicit CUDA/MPS/CPU and auto CUDA → MPS → CPU; reports actual device. Explicit unavailable devices fail honestly.
- Existing SAM2.1 Tiny, DINOv2 ViT-S/14 and Qwen2-VL-2B retained. Offline code/checkpoints/revision checks; no downloads in page requests.
- Owner/admin readiness reports schema/function availability, private storage, heartbeat/capabilities and tenant queue state without inference.
- Real kurta first attempt: 205.7 s overall, SAM initialization 5.81 s / inference 4.60 s, DINO 4.68 s / 1.03 s, semantic timed out after 180 s. Actual device MPS.
- Partial retry completed semantic inference: initialization 13.05 s / inference 6.34 s. Persisted SAM/DINO output/runtime was unchanged. An intervening harness run omitted the source-directory setting and failed safely, consuming an attempt; restoring the explicit directory enabled the successful retry.
- Outputs included olive/green and V-neck suggestions, but also questionable sleeve/work labels. All remain suggestions; this is not a validated classifier or accuracy benchmark.

## Remaining limits / release gates

1. Docker CLI is installed but its engine was unavailable. The container has **not** been built/run; Linux/CUDA compatibility, dependency audit, peak memory and image digest must be verified before deployment. No approved hosted worker was deployed or freshly exercised.
2. No authenticated staging browser/API/Storage/TUS acceptance run or production schema verification. Credentials/explicit write approval and worker host approval are required.
3. Models remain subprocess-isolated; loaded-model warm reuse is not implemented. Successful **stage-output** reuse is tested; do not describe it as warm model reuse or guaranteed instant analysis.
4. Unknown-category profiles can retain whole-component colour without fabricated regions. Semantic category guesses are retained as raw evidence but are not yet a fully connected canonical category-review editor. Category-specific editors still depend on a known/manual category.
5. Active product-context Ask reads the canonical resolver, but complete natural-language operational/product tool routing and migration of every legacy knowledge consumer remain outside the verified path.
6. Some legacy media URLs lack separate derivatives; these remain authorized references. No insecure public fallback is introduced. Legacy storage formats that cannot be safely delivered report unavailable.
7. npm install reported 17 dependency advisories (2 low, 1 moderate, 13 high, 1 critical); these are not yet triaged and no destructive/major-version audit fix was run.
8. No automatic unbound-original cleanup/retention policy was introduced.

## Rollback

Stop new worker claims through its supervisor, allow active leases to finish or expire, and retain all originals, pending rows, jobs, profiles and append-only review records. Revert to a compatible web/worker build on an approved deployment; do not disable claim fencing. Do not blindly drop 040/041 tables/triggers after receiving new data. Review compatibility and target drift first. This branch is not merged/deployed, so production currently needs no rollback.

## Main changed areas

- Routes: capture asset finalization, profile reviews/catalogue, compact run status, passport/media delivery, internal readiness.
- Server services: product-photo-finalization, passport-review/shared-passport, product-media, capture-runs, garment queue/worker/import, Intelligence workspace, Production committed-response fix.
- Shared modules: passport resolved/media/contract/compact/photo-upload/status hook; capture client/TUS/views/profile validation/mapping; durable photo outbox.
- Frontend: existing Product passport/photo components, PurchaseEntry/VoucherForm/ItemCapture/ClothingEnrichment, Sales/Item Master consumers, product-context Intelligence and Production refresh.
- Worker: Node consumer, Python pretrained/semantic/device/readiness/manifest, Dockerfile/requirements/README.
- Tests: finalization/recovery/knowledge/browser/partial retry and operational regression updates.

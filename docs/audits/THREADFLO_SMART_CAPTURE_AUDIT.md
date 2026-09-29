### THREADFLO Smart Capture — Phase 0 Infrastructure Audit (Milestone A)

Scope: Audit only. No feature changes. Focus on Scan Invoice and Scan Item foundations; reuse existing infra; single source of truth (Supabase); scans produce drafts requiring human review; do not alter operational transaction functions, auth, accounting sync, production settings, or unrelated UI.

---

### What exists today (inventory and maturity)

- Document upload (generic, authenticated, stored)
  - `app/api/vision/documents/route.ts`: Stores uploaded files into `vision_documents` with per-business RLS, deduped by content hash; files saved to private Supabase Storage bucket (`satvaseekr-evidence`). Status: works.
  - `lib/server/vision-storage.ts`: Core helpers (auth/context, file bounds, hashing, object-paths, Supabase Storage I/O, duplication prevention, signed download links). Status: works.
  - `app/api/uploads/route.ts` and `app/api/uploads/file/[businessId]/[id]/route.ts`: Generic upload and secure fetch for hosted uploads; falls back to `/public/uploads` in local dev. Status: works.
  - `lib/server/invoice-upload.ts`: Hosted-object helpers for invoices and product photos including MIME sniffing and public URL indirection. Status: works.
  - Storage buckets and RLS: `supabase/migrations/009_vision_review.sql` creates private bucket `satvaseekr-evidence` and enables RLS for `vision_documents`/`document_extractions`/`item_image_analyses`/`vision_events`. Status: works.

- Invoice capture and extraction
  - UI: `components/vision/DocumentCapture.tsx` (camera/upload with validations) and `components/vision/InvoicePurchase.tsx` (orchestrates upload → queue extraction → poll → human review → save). Status: works.
  - API orchestration: `app/api/vision/documents/extract/route.ts` (enqueue), `app/api/vision/extractions/[id]/route.ts` (poll + retry), `lib/server/vision-jobs.ts` (queue/race/attempts + extraction run). Status: works.
  - Provider abstraction: `lib/server/vision-provider.ts` defines `DocumentExtractionService` and uses OpenAI Responses API with strict JSON schema; `lib/vision/contracts.ts` enforces stable schema; `lib/intelligence/ocr-contract.ts` maps extraction → purchase fields. Status: works (provider-dependent).
  - OCR service endpoints: `app/api/ocr/route.ts`, `app/api/ocr/invoice/route.ts`, `app/api/ocr/document/route.ts`, `app/api/ocr/product-photo/route.ts` share validation and caching via `lib/server/ocr-service.ts`. Status: works; returns review_required; blocked when `OPENAI_API_KEY` absent.
  - Pre-checks: `lib/intelligence/image-quality.ts` rejects unreadable photos (blur detection, EXIF rotate). Status: works; no deskew/crop yet.
  - Performance/ops docs: `docs/PERFORMANCE_AND_OCR.md`. Status: docs present.

- Image upload, storage, and product-photo processing
  - UI capture: `components/threadflo/ItemCapture.tsx` (shared photo-first editor) and `components/vision/ProductPhoto.tsx` (gallery/photo). Status: works.
  - Upload endpoints: `app/api/visual-decomposition/photos/route.ts` (save image, return hosted link/object-id), `app/api/visual-decomposition/photos/reconcile/route.ts` (adopt server-stored images). Status: works.
  - Local+hosted persistence: `lib/server/visual-store.ts` (durable local JSON+blobs with hash dedupe; optional Supabase mirror via `lib/server/visual-supabase-mirror.ts`), supports reprocessing without duplicates. Status: works.
  - Supabase mirror schema: `supabase/migrations/016_visual_decomposition.sql` (visual images, runs, regions, observations, embeddings, corrections; pgvector). Status: works.

- Product photo analysis and visual decomposition
  - Job pipeline: `lib/server/visual-decomposition-jobs.ts` (hybrid pipeline orchestration), `app/api/visual-decomposition/jobs/**` (enqueue stored/inline images, get job status). Status: works (classical CV baseline + optional pretrained).
  - Engine and contracts: `lib/visual-decomposition/*` (contracts/engine/registry/pretrained). Baseline runs without Python; optional `scripts/vision_pretrained.py` merges SAM/DINO outputs. Status: partial but functional; learned stages optional.
  - Review and corrections: `app/api/visual-decomposition/corrections/route.ts` with `lib/server/visual-supabase-mirror.ts` persisting human corrections. Status: works.
  - Docs: `docs/visual-decomposition-architecture.md`, `docs/visual-decomposition-implementation-report.md`. Status: docs present.

- Product taxonomy and attributes
  - Invoice-side taxonomy: validated via `lib/vision/contracts.ts` fields and review checks; not authoritative for Item Master. Status: works (invoice context).
  - Photo-side taxonomy: `app/api/vision/products/analyze/route.ts` accepts a bounded, client-supplied taxonomy snapshot; `productImageAnalysisService` (OpenAI JSON schema) suggests attributes, saved to `item_image_analyses`. Status: partial (suggestions need review; client snapshot by design).

- Item Masters and Product Passports
  - Item Masters: `lib/item-master.ts` build/link helpers (supplier+code/description matching), used throughout Masters/Inventory flows. Status: works.
  - Product Passport lifecycle and UI: `lib/product-passport-lifecycle.ts`, `components/os/ProductPassport*`, `components/master/*`. Status: works.
  - Product/Manufacturer identity and codes: `lib/business-product-codes.ts`, `lib/product-ids.ts`, `lib/scannable-codes.ts`. Status: works.

- Purchase entry forms and workflows
  - Desktop form: `components/purchase/PurchaseEntryForm.tsx` with attachments saved via `app/api/uploads`. Status: works.
  - OCR-assisted mobile flow: `components/vision/InvoicePurchase.tsx` integrates capture, supplier match, line linking/creation, duplicate check, and then posts via existing operational surface (`submitOperationalForm("purchase_entry", …)`). Status: works; human review enforced before posting.

- Supabase Storage buckets
  - `satvaseekr-evidence` configured private with allowed MIME types and 10 MB per file; direct object access avoided (server generates signed URLs). Status: works.

- Asynchronous job/extraction model
  - Invoice extraction: `document_extractions.status` in {queued, processing, ready, needs_review, failed}; requeue with attempt capping; event logging in `vision_events`. Status: works.
  - Visual jobs: `visual_pipeline_runs.status` in {queued, processing, ready, needs_review, failed}; local job recovery; hosted-mirror job recovery (`hostedProcessingJobs`). Status: works.

- OCR/AI provider integrations
  - OpenAI Responses API (vision+structured JSON) via `lib/server/vision-provider.ts` and `lib/server/ocr-service.ts`; provider gating with `getOCRProviderStatus()`. Status: works when configured; gracefully degrades to “not configured”.

---

### Reuse candidates (high confidence)

- Upload and storage: `vision_documents` + `satvaseekr-evidence` + `storeDocument`/`downloadFiles` + hash-dedupe. Proven and RLS-scoped.
- Extraction engine: `DocumentExtractionService` and `parseCompactInvoice` schema; `invoiceToPurchaseFields` mapping; review checks in `reviewInvoice`. Retain as the canonical path to draft purchase creation.
- Visual pipeline: `visual-store` + hosted mirroring + job orchestration; append-only runs, originals preserved, reprocessing without dupes.
- UI scaffolding: `DocumentCapture`, `InvoicePurchase`, `ItemCapture`, `PurchasePhotoReview`, `InvoiceExtractionReview`. Preserve flows and validations.
- Security and tenancy: `visionContext`/RLS, signed URL indirection, no browser service-role usage.

---

### Observed gaps vs planned Scan Invoice + Scan Item

- Document cleanup: lacks automatic de-skew, multi-page reordering heuristics, glare/crop warnings beyond blur. Only blur variance enforced before OCR.
- Unified state semantics: invoice uses “ready”; visual uses “ready/needs_review/failed”; the shared engine should standardize on {uploaded, processing, needs_review, completed, failed} across document and image jobs (aliases maintained).
- Draft purchase staging: current mobile OCR flow can post immediately after review; for Phase B we need a durable “draft purchase” queue with explicit confirm/merge into operational posting (no second source of truth).
- Taxonomy authority: product-photo suggestions use client-supplied taxonomy snapshot; clarify server-side snapshot and immutability window per job for auditability.
- Deterministic photo capture: no color-card/white-balance reference, lighting normalization, or fixed framing guides beyond a generic overlay. “True color/weave/motifs” preservation requires capture SOPs and optional calibration.
- Provider policy and usage metering: logs exist locally (`.satvaseekr/ocr-requests.jsonl`) but not aggregated per-tenant in DB for cost governance.
- Backfill/reprocess tooling: re-extraction and re-analysis exist but no unified reprocess UI for owners to re-run a job on newer models without duplicate records.

---

### Proposed shared smart-capture engine (provider-independent)

- Core ideas
  - Single “capture” envelope for both documents and photos with:
    - Entity: `capture_records` (logical) pointing to original `vision_documents`/`visual_product_images`.
    - State: {uploaded, processing, needs_review, completed, failed}, timestamps and attempts, provider metadata, and a “latest successful run” pointer.
    - Originals immutable; runs append-only; reprocess creates a new run and supersedes pointers without duplicating business records.
  - Interfaces
    - Document profile: use existing `DocumentExtractionService.extract(files)` returning strict `purchase_invoice_v1`.
    - Garment profile: use existing `VisualProcessor` and decomposition contract; keep suggestion outputs separate from accepted Item Master/Product Passport attributes.
  - Storage
    - Continue using `satvaseekr-evidence` and `vision_documents`/`visual_product_images`.
    - Hash-deduplicate (`document_hash`/`sha256`) to prevent dup uploads and simplify reprocessing.
  - Processing
    - Queue tables stay (`document_extractions`, `visual_pipeline_runs`); optionally add a thin view or materialized view to unify job visibility for the UI.
  - Review
    - Keep “needs_review” default; posting/inventory/accounting only after explicit user confirmation; record reviewer id/time and holds that were cleared.

States mapping:
- uploaded → queued (existing)
- processing → processing (existing)
- needs_review → needs_review (existing)
- completed → ready (invoice/visual)
- failed → failed (existing)

---

### Implementation plan (B–E)

- Milestone B: Document capture → cleanup → manual correction
  - Reuse `DocumentCapture`, `vision_documents`, and `DocumentExtractionService`.
  - Add light cleanup UX (page re-order/replace already present; add rotate/deskew client-side; keep originals).
  - Introduce durable “Draft Purchases” queue (server table with RLS) populated from OCR; link to existing Purchase Entry form for finalize.
  - Logging/telemetry: persist OCR usage per business to DB; surface month-to-date in UI; keep `.jsonl` for dev.

- Milestone C: Extraction to draft purchase (no auto-post)
  - Map `invoiceToPurchaseFields` into a draft entity; enforce “review_required” and block auto-posting.
  - Supplier and Item Master matching (already in `InvoicePurchase`); persist links/edits to draft before confirm.
  - On confirm, call existing operational mutation to post; attach original files via `media_assets` and evidence mapping.

- Milestone D: Garment pipeline (photo capture → visual decomposition → review)
  - Reuse `visual-store`/`visual-decomposition-jobs` and Supabase mirror; standardize job state mapping; add owner review queue.
  - Attribute suggestions continue into `item_image_analyses` with needs_review; human corrections mirrored to Supabase (`visual_human_corrections`).
  - Optional: capture SOP (exposure/lighting/background guide overlay).

- Milestone E: Product Passport and manufacturer-ready identity
  - Strengthen code generation and identity linking already in `lib/business-product-codes.ts`.
  - Use evidence files (`lib/evidence-files.ts`) to nominate “approved catalogue photo”; tie to Passport lifecycle “Visual Fingerprint” milestones.
  - Expose reprocess-on-new-model UI (append-only; preserve provenance).

---

### Dependencies and constraints

- Libraries/platforms
  - Next.js 15, React 18, Supabase JS, sharp (server), pgvector (Supabase), optional Python worker for SAM/DINO (see `docs/visual-decomposition-architecture.md`).
  - OpenAI Responses API for OCR/vision structured output (models via `OPENAI_OCR_MODEL`/`OPENAI_VISION_MODEL`).
- Environment
  - Supabase URL + service role on server only; no service-role in browser. Auth required for all capture endpoints (`visionContext`).
  - Private bucket `satvaseekr-evidence`; files served via signed URLs or server pass-through; tenant enforced in path and RLS.
- Explicit constraints to honor
  - Do not touch atomic operational transaction functions.
  - Scans never auto-post inventory/accounting; drafts until authorized confirm.
  - No second source of truth: Supabase remains the durable store; local JSON store is a development/cache mirror only.

---

### Cost considerations

- Prefer deterministic processing (classical CV, hashing, caching via `runCachedOCR`) and re-use results where possible.
- Keep AI to clearly valuable steps (invoice parsing; photo attribute suggestions gated by review).
- Usage tracking: persist per-tenant counters for OCR/vision runs (augment `.jsonl` with DB table and display in admin).
- Provider controls: expose service tier selection (e.g., `OPENAI_OCR_SERVICE_TIER=fast`) with clear cost warnings; default to standard.

---

### Security considerations

- Tenant isolation: verified via `visionContext` and Supabase RLS; business-scoped object paths.
- Private storage: no direct public bucket reads; signed URLs or server streaming only.
- No service-role in browser: admin client only on the server; endpoints validate origin and user role; write policies grant to `service_role` only.
- External AI: never call providers for private images/documents without configured keys and explicit policy; record provider/model/tier in job rows.

---

### Files inspected (highlights)

- Upload/storage: `app/api/vision/documents/route.ts`, `lib/server/vision-storage.ts`, `app/api/uploads/**`, `lib/server/invoice-upload.ts`, `supabase/migrations/009_vision_review.sql`
- Invoice OCR: `components/vision/DocumentCapture.tsx`, `components/vision/InvoicePurchase.tsx`, `lib/server/vision-jobs.ts`, `app/api/vision/documents/extract/route.ts`, `app/api/vision/extractions/[id]/route.ts`, `lib/server/vision-provider.ts`, `lib/server/ocr-service.ts`, `lib/intelligence/ocr-contract.ts`, `lib/vision/contracts.ts`, `lib/intelligence/image-quality.ts`
- Visual decomposition: `lib/server/visual-decomposition-jobs.ts`, `lib/server/visual-store.ts`, `lib/server/visual-supabase-mirror.ts`, `app/api/visual-decomposition/**`, `supabase/migrations/016_visual_decomposition.sql`, `lib/visual-decomposition/*`
- Purchase workflows and identity: `components/purchase/PurchaseEntryForm.tsx`, `lib/item-master.ts`, `lib/product-passport-lifecycle.ts`, `lib/business-product-codes.ts`, `lib/evidence-files.ts`
- Docs/tests: `docs/PERFORMANCE_AND_OCR.md`, `docs/visual-decomposition-architecture.md`, `scripts/ocr-smoke.ts`, `scripts/vision-storage-tests.ts`, `scripts/visual-decomposition-tests.ts`

---

### Key blockers/risks

- Provider keys: Without `OPENAI_API_KEY`, OCR endpoints degrade to “not configured”; extraction UI works but cannot read invoices automatically.
- Hosted durability: Without Supabase service role, hosted mirrors and durable job persistence are disabled; local dev still functions.
- Document cleanup: No deskew/crop; glare or multi-invoice-in-one-photo handling requires capture SOP or light preprocessing.
- Color fidelity: No capture calibration workflow (card/target), so “true color” claims are out of scope until added.

---

### PR link and next steps

- PR: https://github.com/Mady356/threadflo/pull/2
- This PR adds this audit doc only. Next milestone: design the Draft Purchase queue (server table + UI list) and integrate current OCR review into it without changing transaction posting logic.

---

### Appendix — Atomic operational transaction functions (do not modify)

Source: `lib/server/operational/mutations.ts` — each operation posts via a single Postgres function and enqueues accounting when configured.
- godown_transfer → `commit_godown_transfer`
- sale → `commit_sale`
- purchase_inward → `commit_purchase_inward`
- job_issue → `commit_job_issue`
- job_receive → `commit_job_receive`
- purchase_return → `commit_purchase_return`
- sales_return → `commit_sales_return`

---

### Milestone B – Document cleanup and draft staging (shipped in this PR)

- Document cleanup UX and pipeline
  - New server endpoint: `app/api/vision/documents/cleanup` applies rotate/deskew/crop with sharp; saves processed pages to `satvaseekr-evidence` under `processed/` while preserving originals.
  - New table: `vision_document_assets` (022) records per-page processed assets with transforms and dimensions; RLS-scoped.
  - New client UI: `components/vision/DocumentCleanup.tsx` (rotate/deskew/crop, original vs processed preview via canvas); integrated post-upload, pre-extraction in `InvoicePurchase`.
  - Quality warnings (heuristic): glare and framing estimates added server-side during cleanup.

- Draft Purchases staging
  - New table: `draft_purchases` (023) with RLS; `app/api/invoices/drafts` (POST create, GET list). Saved from the OCR review path without posting operational vouchers.

- Shared capture states
  - Added `lib/vision/states.ts`; `unified_status` now included in extraction and visual-job responses mapping to {uploaded, processing, needs_review, completed, failed}.

- Light telemetry
  - New table: `vision_usage` (024); best-effort increment hook in `/api/ocr` per business and month (safe to ignore if not configured).

- Reuse honored
  - Reused `DocumentCapture`, `vision_documents`, `satvaseekr-evidence`, `DocumentExtractionService`, existing invoice review path, and Supabase RLS model.

- Constraints honored
  - Originals always preserved; no changes to atomic operational functions; no auto-post from scans; single source of truth remains Supabase.

- Known limitations
  - Deskew/crop polygonal corner snapping and auto-detection are minimal; current crop is rectangular. Further heuristics can be added without breaking stores.
  - Telemetry increment uses a best-effort path; production can replace with an increment RPC.


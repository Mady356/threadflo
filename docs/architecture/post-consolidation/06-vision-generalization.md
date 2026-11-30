# 06 — Vision generalization

## 1. Current stack (evidence)

| Capability | Implementation | Category-specific? | Status |
|---|---|---|---|
| Capture & sessions | `lib/vision/capture-session.ts` (`CAPTURE_PROTOCOLS = { "saree-v1": … }`, views `overview, body_detail, border_detail, pallu_detail`, optional `motif_detail`; task map `TASK_EVIDENCE`); DB `vision_capture_sessions`, `vision_capture_session_assets` (`105`) with **CHECK on view_role** (`105:34`) and RPC view validation (`105:95`); whole-layout review requires `visibleRegions.{body,border,pallu}` (`105:198`) | **Saree** | Tested (`scripts/vision-capture-session-*.ts`) |
| Image quality | `lib/intelligence/image-quality.ts`, capture perspective `lib/server/capture-perspective.ts` | Shared | PROD-ORIENTED |
| Segmentation | SAM 2.1 Tiny via `workers/ai` + `scripts/garment-*`; `lib/visual-decomposition/engine.ts`, region kinds `garment, component, decorative_region, border_band, motif, surface, surface_patch` (`lib/vision/contracts.ts:65`) | Mixed | Local only |
| Colour extraction | classical palette in decomposition engine; `item_colour_identities`; colour purchase identity (`061`) | Shared mechanism | PROD-ORIENTED for purchase colours |
| Embeddings | DINOv2 ViT-S/14 → `visual_embeddings` (pgvector, dimension-checked, model key/version, preprocessing recorded) (`016:62-69`) | Shared | Local |
| Similarity retrieval | `lib/visual-decomposition/similarity.ts`, motif gallery `lib/vision/motif-gallery.ts`, `vision_motif_*` (`108–111`) | Motif concept is saree-centric; retrieval mechanism shared | Synthetic-scale measured (2,000 vectors ≈ 2.3–5.8 s retrieval, `PHASE7…md:95`) |
| Region specialists | `lib/vision/region-specialists.ts`; DB `region_type in (body, border, pallu, motif)` (`107:14`) | **Saree** | Experimental |
| Attribute extraction / VLM | Qwen2-VL-2B semantic stage; OpenAI vision provider (`lib/server/vision-provider.ts`, `OPENAI_VISION_MODEL`) | Prompts garment-specific | Qwen hit 180 s timeout on a real kurta (`PHASE7…md:101`) |
| Product naming | `item_naming_*`, `lib/threadflo/item-naming.ts` | Rules are data; defaults garment-flavoured | PROD-ORIENTED |
| Human review | motif review sessions/adjudications, independent review dataset (`20261123223000…`), attribute promotions (`113`) — `attributesAccepted: false` until review | Shared pattern | Tested |
| Evaluation & governance | `vision_eval_manifests`, verified evaluation (`112`, `114`), model cards (`vision_model_cards`), execution evidence; frozen splits; Recall@k; cosine labelled uncalibrated | Shared | **Real-garment evaluation NOT RUN; pilot NO-GO** (`PHASE7…md:7,110`) |
| Worker | Node lease consumer + Python models, one job/process, heartbeats, fenced publication (`workers/ai/README.md`) | Shared | Container build/hosted execution unverified |
| Storage & provenance | `capture_assets`, private buckets, sha256 per asset, generations/versions | Shared | PROD-ORIENTED |
| Hardware | measured on CPU/MPS only; CUDA "requires explicitly approved host" | — | No hosted GPU |

## 2. Shared vs category-specific split

Shared (reuse as is): asset storage/provenance, quality checks, SAM segmentation call, DINOv2 embedding, pgvector store, similarity retrieval, review/promotion workflow, evaluation manifests and model cards, worker lease infrastructure.

Category-specific (must become data): capture protocols and views, region vocabularies, analysis tasks, attribute taxonomies and VLM prompts, layout checks.

**Change required:** replace the CHECK lists in `105`/`107` with a `vision_protocols(protocol, category, views jsonb, tasks jsonb, region_types jsonb, version)` reference table and validate against it in the RPCs; seed `saree-v1` identically so the saree pipeline and its evidence boundaries are untouched. `capture-session.ts` already has the shape (`CAPTURE_PROTOCOLS` keyed by protocol with a `// shortcut:` comment anticipating more).

## 3. Cap attribute taxonomy (draft for review)

| Attribute | Values (draft) | From image? | Needs |
|---|---|---|---|
| Cap type | baseball, snapback, trucker, dad cap, fitted, bucket, beanie, visor, 5-panel/camp, other | Usually yes (front + side) | Confirmation for edge types |
| Crown profile | high/structured, mid, low/unstructured | Partly (side view) | Confirmation |
| Panel count | 5, 6, other | Sometimes (top/rear) | Supplier metadata preferred |
| Visor shape | curved, flat, pre-curved | Yes (side) | — |
| Closure | snapback, strapback (fabric/leather), velcro, buckle, fitted/elastic, none | Yes **only with rear view** | Rear photo or metadata |
| Primary/secondary colours | palette | Yes (reuse colour extraction) | Lighting caveats |
| Material | cotton twill, polyester, mesh, wool, corduroy, denim, nylon | Weakly (mesh is visible) | **Supplier metadata / inspection** |
| Front decoration | embroidery (flat/3D puff), print, patch, rubber/PVC, none | Partly (detail shot) | Confirmation for 3D vs flat |
| Logo / text | presence, position (front/side/rear) | Presence yes; **brand identity no** | Human; IP/brand rules |
| Mesh back (trucker) | yes/no | Yes (side/rear) | — |
| Size / fit | adjustable, S/M, L/XL | No | Metadata |
| Visual similarity / duplicates | embedding neighbours | Yes (reuse DINOv2) | Threshold calibration on Palitu photos |

Candidate views (not final): front, left side, rear, underside of visor, decoration detail. Decide after seeing Palitu's Shopify photos and the business use case (search, duplicate detection, catalogue tagging).

## 4. Existing Shopify photography

- **Authorization:** images are merchant content accessed via the merchant's OAuth grant; consent must name "product images for catalogue intelligence" and state no cross-tenant/model-training use (D-08). Third-party photography rights are the merchant's representation.
- **Preservation:** today the Shopify adapter stores only `media … image { url }` (`shopify.ts:30-31`) with `documents: false`. Implement `fetchDocument` for `MediaImage` to store original bytes + checksum in the evidence store (Shopify CDN host must be added to the endpoint allowlist as a `document` rule). Signed/expiring URL fields must stay out of version hashing (same fix as Zoho `*_url`).
- **Association:** `ProductVariant.image`/product media → `external_identities` → variant/design.
- **Duplicates:** sha256 exact dedup; DINOv2 near-dup as `candidate` links.
- **Quality/coverage report:** per product: number of images, views present (classified, unverified), resolution, background — tells Palitu what is missing before asking for new photos.
- **Incremental updates:** media ids are versioned records; new/changed media trigger the vision job only for that asset.

## 5. Model decisions — do not train yet

| Question | Answer now |
|---|---|
| Reuse unchanged | SAM 2.1 Tiny (segmentation), DINOv2 ViT-S/14 (embeddings/similarity), colour extraction, review & evaluation framework |
| New prompts/analysis contracts | VLM attribute extraction for the cap taxonomy (Qwen2-VL-2B locally or the existing OpenAI provider, subject to D-09) |
| New evaluation datasets | Cap attribute set: ≥ a few hundred authorized Palitu images with two independent human labels per attribute; similarity set: human-judged pairs. Sizes are planning floors, not validated requirements |
| Retraining/fine-tuning | **None justified yet.** Revisit only if zero-shot attribute accuracy on the reviewed set fails the agreed threshold |
| Costs | Local CPU/MPS for pilot batches (hundreds of images, overnight). Hosted GPU is not needed for a pilot; Qwen timeout behaviour must be fixed or the VLM call moved to an API with consent |
| Acceptance metrics | Per-attribute precision/recall vs reviewed labels with abstention rate; Recall@5 for similarity; duplicate-pair precision; all reported with sample sizes and confidence intervals, never from synthetic fixtures |

The saree pipeline stays exactly as is, including its NO-GO verdict. Vision is **P3 for Palitu** except image ingestion/coverage (P2) — the first pilot's commercial value does not depend on vision.

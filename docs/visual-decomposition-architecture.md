# Threadflo visual decomposition architecture

## Purpose and current boundary

The visual decomposition subsystem converts a product photograph into versioned image measurements, hierarchical regions, explicit visual descriptors and a spatial graph. Raw observations remain separate from semantic interpretations. Every generated value identifies its extraction method, model adapter, pipeline run, source image or region, observability, confidence and uncertainty.

The classical slice performs genuine pixel analysis with `sharp` and deterministic computer vision. A separate Python worker can then run SAM 2.1 and DINOv2 without loading PyTorch inside Next.js. If that worker or its weights are missing, the classical result is kept and those stages stay `unavailable`. Learned vectors use `threadflo.dinov2-vits14-384@1.0.0` and are never mixed with `threadflo.explicit-visual-64@1.0.0`.

## File-level implementation

- `lib/visual-decomposition/contracts.ts` defines the stable interchange contract.
- `lib/visual-decomposition/registry.ts` contains the controlled, versioned attribute registry.
- `lib/visual-decomposition/engine.ts` implements ingestion, quality measurements, CIELAB analysis, segmentation baseline, hierarchy, motifs, texture descriptors, explicit embeddings and graph edges.
- `lib/visual-decomposition/export.ts` creates product-level annotation exports.
- `lib/visual-decomposition/pretrained.ts` spawns `scripts/vision_pretrained.py` and merges SAM 2.1 masks and DINOv2 embeddings into the same decomposition contract.
- `lib/server/visual-decomposition-jobs.ts` provides the enqueue/read adapter. `lib/server/garment-worker.ts` and `scripts/garment-worker.ts` execute through durable database leases; classical analysis finishes first and pretrained inference is a child process.
- `app/api/visual-decomposition/jobs/**` accepts uploads and exposes status/results.
- `app/api/visual-decomposition/similarity/route.ts` searches only within one compatible descriptor space.
- `app/api/visual-decomposition/fixtures/**/annotations/route.ts` exports versioned annotations.
- `components/threadflo/VisualDecompositionLab.tsx` and `app/more/vision-lab/page.tsx` provide inspection and non-destructive label correction.
- `supabase/migrations/016_visual_decomposition.sql` adds durable relational storage and pgvector.
- `scripts/process-visual-fixtures.ts` reproducibly processes the acceptance fixtures.
- `scripts/visual-decomposition-tests.ts` verifies math, extensibility, versioning and the two-image pipeline.

## Processing contracts

1. **Ingestion** accepts JPEG, PNG and WebP, hashes original bytes, reads dimensions/profile/EXIF metadata, auto-orients a working copy and records its transform.
2. **Quality** measures discrete Laplacian variance, mean luminance, highlight/shadow clipping and usable pixel count.
3. **Segmentation** clusters CIELAB pixels and scores center-spanning clusters against border occupancy. It derives a row-run mask and reports the result as experimental and review-required.
4. **Hierarchy and geometry** preserve original-pixel and normalized-image coordinates. Garment-relative component semantics are a replaceable heuristic adapter with deliberately modest confidence. No physical dimensions are inferred.
5. **Color** stores the observed CIELAB distribution, covariance, quantiles and display range. A separate gray-world-normalized estimate records high illumination uncertainty. No physical color claim is made without a calibration target.
6. **Texture and patterns** store gradient orientation, local contrast, horizontal autocorrelation, decorative connected components, normalized motif spacing and horizontal decoration-density bands.
7. **Embeddings** use a 64-dimensional, L2-normalized explicit descriptor made from CIELAB histograms, gradient orientation and a 4×4 spatial grid. Its collection ID is distinct from future learned embeddings.
8. **Graph construction** produces typed `CONTAINS`, `PART_OF` and approximate symmetry relationships. Quantitative edge properties live with each relationship.

## Data model and versioning

The stable database layer consists of product images, pipeline runs, model artifacts, regions, landmarks, attribute definitions, observations, embeddings, spatial relationships and human corrections. Observations are append-only. A new run creates new observations; it does not update previous predictions. Human corrections are stored separately and may reference the prediction they correct.

Attribute values use typed JSON or object-storage references. Adding a new attribute creates a registry row and requires no table migration. Normalized-name uniqueness prevents attributes that differ only in punctuation or casing. The three namespaces correspond to canonical primitives, derived measurements and semantic interpretations.

Embeddings record model ID, version, dimension, preprocessing, normalization and source crop. Similarity queries must match collection, model and version. The migration uses pgvector but deliberately does not mix explicit descriptors with future DINO vectors.

## Model upgrade strategy

The classical segmentation adapter can be replaced by SAM-family or garment-parsing adapters that return the same `Region` contract. Learned encoders must create a new collection key for every incompatible model/preprocessing version. Model artifacts record weights hashes, parameters and license metadata. Reprocessing appends a pipeline run, leaving all older predictions available.

Recommended next adapters are:

1. A person/garment parser for the initial semantic garment mask.
2. SAM 2 or a successor for prompted mask refinement and correction propagation.
3. DINOv2/DINOv3 for whole, component and patch collections after licensing and runtime review.
4. A specialist fashion landmark head after a product-level split annotation set exists.

## Local development

Run `npm run vision:fixtures` to regenerate the two fixture decompositions, then `npm run test:visual-decomposition`. Start the normal Next.js development server and open `/more/vision-lab`. Apply migration `016_visual_decomposition.sql` before enabling durable Supabase persistence.

Migration 031 extends `visual_pipeline_runs` with atomic claims, leases and fenced publication. Upload/status routes do not execute or recover jobs. Run the supervised garment worker separately; no in-memory registry grants ownership. See [GARMENT_WORKER.md](GARMENT_WORKER.md) for isolated local setup, actual model results, migration/cutover, and unverified hosted release gates. Pending stages report “not checked”, not “weights missing”.

## Hardware and model constraints

The classical baseline is CPU-only and needs no downloaded weights. It resizes its working copy to a 420-pixel maximum dimension. SAM 2.1 Hiera Tiny (`models/sam2/sam2.1_hiera_tiny.pt`, SHA-256 `7402e0d864fa82708a20fbd15bc84245c2f26dff0eb43a4b5b93452deb34be69`, Apache-2.0, config `configs/sam2.1/sam2.1_hiera_t.yaml`) and DINOv2 ViT-S/14 (torch.hub `facebookresearch/dinov2`, Apache-2.0) run in `.venv-vision` on Python 3.13. The worker requests MPS and records the device that actually executed. On this Mac both models completed on MPS. Process high-water memory during the warm two-garment run was about 670–849 MB (`ru_maxrss`), which includes both models in one process and is not a GPU-only figure. xFormers is not required.

# Visual decomposition implementation report

## Working now

- Original-byte hashing, metadata capture, normalized working images and recorded transformations.
- Blur, exposure, clipping and resolution measurements.
- Experimental garment mask generation from real image pixels.
- Persistent hierarchical region IDs, parent IDs, bounding boxes, polygons, masks, confidence and model provenance.
- Original-pixel and normalized-image geometry plus review-required garment-relative component candidates.
- Observed CIELAB distributions with covariance, quantiles and display ranges.
- Separate uncertain white-balance-normalized color distributions.
- Gradient orientation, contrast, horizontal repeat estimates, decorative candidates, motif spacing and lower-border bands.
- Whole, component and motif-level 64-dimensional explicit visual descriptors.
- Compatible-space cosine similarity search.
- Typed spatial relationships and annotation export.
- Async upload/status API in local development and a Supabase/pgvector migration for durable production storage.
- Inspector overlays, hierarchy navigation, per-region observations, provenance, capability states and non-destructive label corrections.

## Experimental and review-required

- The classical garment mask can include skin or nearby foreground objects when their color joins the garment envelope.
- Component labels are garment-relative layout heuristics. They are useful for inspection and annotation bootstrapping, not accepted ground truth.
- Decorative candidates are based on contrast from the base field and may over-segment texture or shadows.
- Border bands use horizontal decoration density; perspective and folds can split or merge bands.
- Gray-world color normalization is an estimate under unknown lighting.
- The explicit descriptor supports deterministic baseline retrieval but is not a learned semantic fashion embedding.
- Label corrections persist locally in the current inspector. The database migration defines durable corrections; wiring production writes requires the deployed Supabase migration and worker.

## Pretrained inference now running locally

SAM 2.1 Hiera Tiny and DINOv2 ViT-S/14 run in `.venv-vision` (Python 3.13, PyTorch 2.14.0) through `scripts/vision_pretrained.py`. Next.js spawns that process from the existing visual-decomposition job after classical analysis. The worker asks for MPS and records the device that actually ran. On the development Mac both models stayed on MPS; there was no CPU fallback.

| Artifact | Identity |
|---|---|
| SAM weights | `models/sam2/sam2.1_hiera_tiny.pt` from `https://dl.fbaipublicfiles.com/segment_anything_2/092824/sam2.1_hiera_tiny.pt` |
| SAM checksum | SHA-256 `7402e0d864fa82708a20fbd15bc84245c2f26dff0eb43a4b5b93452deb34be69` |
| SAM code | `external/sam2` revision `2b90b9f5ceec907a1c18123530e92e794ad901a4`, config `configs/sam2.1/sam2.1_hiera_t.yaml`, Apache-2.0 |
| DINO | torch.hub `facebookresearch/dinov2` / `dinov2_vits14`, collection `threadflo.dinov2-vits14-384@1.0.0`, Apache-2.0 |
| DINO preprocess | RGB, bicubic resize to 224×224, ImageNet mean/std, then L2 normalization |

A cold kurta smoke test (one box prompt) took 3.63 s to initialize SAM and 3.36 s to infer on MPS, and returned one valid mask (12,208 pixels) plus a 384D embedding. The warm hybrid run below reuses downloaded weights.

| Image | Wall time | SAM device | SAM init / infer | DINO init / infer | SAM masks | DINO vectors | Classical∩SAM garment IoU | Process high-water |
|---|---|---|---|---|---|---|---|---|
| kurta_front.png | 3.75 s | mps | 951 ms / 771 ms | 336 ms / 192 ms | 7 | 14 | 0.547 | 721 MB |
| garment_patchwork.jpg | 3.27 s | mps | 813 ms / 521 ms | 434 ms / 74 ms | 7 | 14 | 0.276 | 849 MB |

Whole-garment cosine similarity between those two photographs is 0.835 in `threadflo.explicit-visual-64@1.0.0` and 0.323 in `threadflo.dinov2-vits14-384@1.0.0`. Those numbers come from different spaces and are not a quality ranking. The IoU figures measure agreement with the classical mask, not accuracy: there is no human-verified mask. A synthetic green rectangle on a plain background, with no garment-specific code, also produced a classical candidate, a SAM2.1 mask on MPS, and a 384D embedding.

Reproduce with `npm run vision:pretrained`. The script uses `.venv-vision/bin/python`, the SAM checkpoint, and the network only if the DINOv2 hub cache is empty. `npm run test:visual-decomposition` still checks the classical pipeline and that a 64D vector cannot be compared with a 384D vector.

## Unavailable rather than simulated

- A garment-specific parser separate from SAM box prompts.
- Fashion-specific landmarks.
- Physical fabric color without a calibration card or verified reference.
- Construction-method claims such as embroidery, print or metallic thread based only on appearance.
- Centimeter/inch measurements from a single uncalibrated photograph.

## Reference run

The supplied `kurta_front.png` produced a real classical decomposition with a garment mask candidate, component hierarchy, four lower-border bands, motif candidates, measured color/texture observations, graph edges and 64D descriptors. A visually different patchwork garment processed through the same code path. The explicit whole-garment cosine similarity between them is 0.8350 in `threadflo.explicit-visual-64@1.0.0`. The later pretrained section records the SAM and DINOv2 measurements on the same files.

## Priorities

1. Persist upload jobs, masks, observations and corrections through migration 016 and a durable worker. Label corrections in Vision Lab are still local to the browser.
2. Collect corrected product-level annotations and define frozen train/validation/test product splits.
3. Evaluate DINO retrieval against those corrections before any fine-tuning.
4. Add polygon/mask editing, accepted-value resolution and reviewer audit history to the inspector.

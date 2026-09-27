# Threadflo AI worker

This package runs outside Next.js. The web app queues a job and spawns, or on a server calls, the same Python entrypoints.

## Models

| Piece | Checkpoint | License | Role |
| --- | --- | --- | --- |
| Semantic attributes | `Qwen/Qwen2-VL-2B-Instruct` | Apache-2.0 | Category, colour, neckline, sleeve, decoration. Unknown stays null. |
| Not selected | `Qwen/Qwen2.5-VL-3B-Instruct` | Qwen Research License, non-commercial | Unsuitable for a retailer product. |
| Not selected | `Qwen/Qwen2.5-VL-7B-Instruct` | Apache-2.0 | Too large for the 16 GB development Mac. |
| Segmentation | SAM 2.1 Hiera Tiny | existing local checkpoint | Mask proposals. A mask that leaves the garment is not a verified collar. |
| Embeddings | DINOv2 ViT-S/14 | existing local checkpoint | Retrieval only. Cosine is not a match decision. |

Weights are not downloaded during a web request. Install them with:

```bash
.venv-vision/bin/python scripts/download_semantic_model.py
```

They land in `models/semantic/qwen2-vl-2b`, which is gitignored.

## Run locally

```bash
.venv-vision/bin/python scripts/vision_semantic.py path/to/garment.jpg
.venv-vision/bin/python scripts/vision_pretrained.py
```

If the semantic weights are absent, the script prints `status: unavailable` and no attribute. That is intentional.

## Cloud

Build from this directory only when a GPU host exists. This repository does not start that host.

```bash
docker build -f workers/ai/Dockerfile -t threadflo-ai-worker .
```

Mount the model directory read-only. Do not put supplier photographs in the image. A cloud worker is not running unless that container is actually deployed.

## Document OCR

Live invoice reading stays on the existing OpenAI `purchase_invoice_v1` schema. PaddleOCR (Apache-2.0, [PaddlePaddle/PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR)) was not installed. There are not yet 20 labeled invoices, so a second OCR engine would not show which failures it fixes.

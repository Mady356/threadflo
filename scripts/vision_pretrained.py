"""Local pretrained vision worker for Threadflo.

Reads a JSON request and writes SAM 2.1 masks plus DINOv2 embeddings.
PyTorch stays in this process. Next.js only spawns it.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import resource
import sys
import time
import traceback
import os
from functools import lru_cache
from vision_device import selected_device
from model_manifest import DINO_SOURCE_SHA256, source_digest
from vision_model_timing import measured_forward, ModelForwardFailure
from pathlib import Path

import numpy as np
import torch
from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parents[1]
CHECKPOINT = Path(os.environ.get("THREADFLO_SAM_CHECKPOINT", str(ROOT / "models" / "sam2" / "sam2.1_hiera_tiny.pt")))
CHECKPOINT_SHA256 = "7402e0d864fa82708a20fbd15bc84245c2f26dff0eb43a4b5b93452deb34be69"
CHECKPOINT_URL = "https://dl.fbaipublicfiles.com/segment_anything_2/092824/sam2.1_hiera_tiny.pt"
SAM_CONFIG = "configs/sam2.1/sam2.1_hiera_t.yaml"
SAM_REVISION = "2b90b9f5ceec907a1c18123530e92e794ad901a4"
DINO_CHECKPOINT_SHA256 = "b938bf1bc15cd2ec0feacfe3a1bb553fe8ea9ca46a7e1d8d00217f29aef60cd9"
DINO_PREPROCESS = {
    "id": "imagenet-resize-224-bicubic",
    "version": "1.0.0",
    "resize": 224,
    "interpolation": "bicubic",
    "mean": [0.485, 0.456, 0.406],
    "std": [0.229, 0.224, 0.225],
    "patch": 14,
    "backbone": "dinov2_vits14",
}


def peak_memory_bytes() -> int:
    usage = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    # macOS reports bytes. Linux reports kilobytes.
    return int(usage if sys.platform == 'darwin' else usage * 1024)


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def mask_runs(mask: np.ndarray) -> list[list[int]]:
    runs: list[list[int]] = []
    height, width = mask.shape
    for y in range(height):
        row = mask[y]
        x = 0
        while x < width:
            if row[x]:
                start = x
                while x < width and row[x]:
                    x += 1
                runs.append([y, int(start), int(x - 1)])
            else:
                x += 1
    return runs


def box_from_mask(mask: np.ndarray) -> dict[str, int] | None:
    ys, xs = np.where(mask)
    if len(xs) == 0:
        return None
    x0, x1, y0, y1 = int(xs.min()), int(xs.max()), int(ys.min()), int(ys.max())
    return {"x": x0, "y": y0, "width": x1 - x0 + 1, "height": y1 - y0 + 1}


def inside_fraction(mask: np.ndarray, runs: list[list[int]], width: int, height: int) -> float | None:
    if not runs or int(mask.sum()) == 0:
        return None
    classical = np.zeros((height, width), dtype=bool)
    for y, x1, x2 in runs:
        if 0 <= y < height:
            classical[y, max(0, x1): min(width, x2 + 1)] = True
    return float(np.logical_and(mask, classical).sum() / mask.sum())


def iou_runs(width: int, height: int, left: list[list[int]], right: np.ndarray) -> float | None:
    if not left:
        return None
    classical = np.zeros((height, width), dtype=bool)
    for y, x1, x2 in left:
        if 0 <= y < height:
            classical[y, max(0, x1) : min(width, x2 + 1)] = True
    union = np.logical_or(classical, right).sum()
    if union == 0:
        return None
    return float(np.logical_and(classical, right).sum() / union)


@lru_cache(maxsize=2)
def sam_model(device: str):
    from sam2.build_sam import build_sam2
    from sam2.sam2_image_predictor import SAM2ImagePredictor
    return build_sam2(SAM_CONFIG, str(CHECKPOINT), device=device)


def run_sam(image: Image.Image, prompts: list[dict], classical_runs: list[list[int]] | None) -> dict:
    requested = selected_device(torch)
    started = time.perf_counter()
    checksum = sha256_file(CHECKPOINT) if CHECKPOINT.exists() else None
    if checksum != CHECKPOINT_SHA256:
        return {
            "ok": False,
            "device": None,
            "requestedDevice": requested,
            "initMs": None,
            "inferMs": None,
            "peakMemoryBytes": peak_memory_bytes(),
            "fallbackReason": None,
            "error": f"SAM2.1 checkpoint missing or checksum mismatch at {CHECKPOINT}",
            "masks": [],
        }
    from sam2.build_sam import build_sam2
    from sam2.sam2_image_predictor import SAM2ImagePredictor

    def load(device: str):
        return SAM2ImagePredictor(sam_model(device))

    fallback = None
    device = requested
    try:
        predictor = load(device)
    except Exception as error:
        if device == "mps":
            fallback = f"MPS initialization failed: {error}"
            device = "cpu"
            predictor = load(device)
        else:
            raise
    init_ms = round((time.perf_counter() - started) * 1000, 1)
    array = np.array(image)
    infer_started = time.perf_counter()
    try:
        predictor.set_image(array)
    except Exception as error:
        if device == "mps":
            fallback = f"MPS image encoding failed: {error}"
            device = "cpu"
            predictor = load(device)
            predictor.set_image(array)
        else:
            raise
    masks = []
    for prompt in prompts:
        if not prompt.get("sam"):
            continue
        box = prompt.get("box")
        points = prompt.get("points") or []
        predict_args = {"multimask_output": False, "normalize_coords": True}
        if box:
            predict_args["box"] = np.array([box["x"], box["y"], box["x"] + box["width"], box["y"] + box["height"]], dtype=np.float32)
        if points:
            predict_args["point_coords"] = np.array([[point["x"], point["y"]] for point in points], dtype=np.float32)
            predict_args["point_labels"] = np.array([1 if point.get("label") else 0 for point in points], dtype=np.int32)
        if "box" not in predict_args and "point_coords" not in predict_args:
            continue
        try:
            predicted, scores, _ = predictor.predict(**predict_args)
        except Exception as error:
            if device == "mps":
                fallback = f"MPS mask decoding failed: {error}"
                device = "cpu"
                predictor = load(device)
                predictor.set_image(array)
                predicted, scores, _ = predictor.predict(**predict_args)
            else:
                raise
        binary = predicted[0] > 0
        area = int(binary.sum())
        total = binary.size
        score = float(scores[0])
        valid = area >= 32 and area / total < 0.98 and np.isfinite(score)
        masks.append({
            "id": prompt["id"],
            "label": prompt.get("label"),
            "level": prompt.get("level"),
            "score": round(score, 6),
            "area": area,
            "valid": bool(valid),
            "bbox": box_from_mask(binary),
            "runs": mask_runs(binary) if valid else [],
            "overlapWithClassicalGarment": iou_runs(image.width, image.height, classical_runs or [], binary) if prompt.get("level") == "whole" else None,
            "insideClassicalGarment": inside_fraction(binary, classical_runs or [], image.width, image.height),
        })
    return {
        "ok": True,
        "device": device,
        "requestedDevice": requested,
        "initMs": init_ms,
        "inferMs": round((time.perf_counter() - infer_started) * 1000, 1),
        "peakMemoryBytes": peak_memory_bytes(),
        "fallbackReason": fallback,
        "error": None,
        "checkpointSha256": checksum,
        "config": SAM_CONFIG,
        "revision": SAM_REVISION,
        "source": CHECKPOINT_URL,
        "license": "Apache-2.0",
        "masks": masks,
    }


@lru_cache(maxsize=1)
def dino_model(requested):
    device, fallback = requested, None
    source = Path(os.environ.get('THREADFLO_DINO_SOURCE', str(Path(torch.hub.get_dir()) / 'facebookresearch_dinov2_main')))
    weights = Path(os.environ.get('THREADFLO_DINO_CHECKPOINT', str(Path(torch.hub.get_dir()) / 'checkpoints' / 'dinov2_vits14_pretrain.pth')))
    if not source.is_dir() or not weights.is_file():
        raise RuntimeError('DINO source/checkpoint missing; provision offline before starting the worker')
    if sha256_file(weights) != DINO_CHECKPOINT_SHA256:
        raise RuntimeError('DINO checkpoint checksum mismatch')
    if source_digest(source) != DINO_SOURCE_SHA256:
        raise RuntimeError('DINO source checksum mismatch; use the approved offline source tree')
    model = torch.hub.load(str(source), 'dinov2_vits14', source='local', pretrained=False)
    model.load_state_dict(torch.load(weights, map_location='cpu', weights_only=True))
    try:
        model = model.to(device).eval()
    except Exception as error:
        fallback = f"Could not move DINOv2 to {device}: {error}"
        device = "cpu"
        model = model.to(device).eval()
    return model, device, fallback


def run_dino(image: Image.Image, prompts: list[dict], execution_context: dict | None = None) -> dict:
    requested = selected_device(torch)
    started = time.perf_counter()
    model, device, fallback = dino_model(requested)
    init_ms = round((time.perf_counter() - started) * 1000, 1)
    mean = torch.tensor(DINO_PREPROCESS["mean"]).view(3, 1, 1)
    std = torch.tensor(DINO_PREPROCESS["std"]).view(3, 1, 1)
    tensors = []
    kept = []
    for prompt in prompts:
        if not prompt.get("dino"):
            continue
        box = prompt["box"]
        crop = image.crop((box["x"], box["y"], box["x"] + box["width"], box["y"] + box["height"])).convert("RGB")
        if crop.width < 2 or crop.height < 2:
            continue
        resized = crop.resize((224, 224), Image.Resampling.BICUBIC)
        tensor = torch.from_numpy(np.array(resized)).permute(2, 0, 1).float() / 255
        tensors.append((tensor - mean) / std)
        kept.append(prompt)
    infer_started = time.perf_counter()
    context = execution_context or {}
    execution = {
        "schema": "threadflo.model-execution.v1", "executionId": context.get("executionId"),
        "jobId": context.get("jobId"), "jobAttempt": context.get("jobAttempt"),
        "modelId": "threadflo.dinov2-vits14-384", "modelVersion": "1.0.0",
        "checkpointSha256": DINO_CHECKPOINT_SHA256,
        "preprocessing": "imagenet-resize-224-bicubic@1.0.0", "recipe": "bbox-crop-v1", "dimension": 384,
        "measurement": "synchronized-forward-pass", "timer": "perf_counter_ns", "device": device,
        "startedAt": None, "endedAt": None, "elapsedMs": None, "status": "unavailable", "error": "no_assessable_crop",
        "failedAttempts": [],
    }
    def synchronize():
        if device == "mps":
            torch.mps.synchronize()
        elif device.startswith("cuda"):
            torch.cuda.synchronize(device)

    def forward(batch):
        # Host-to-device transfer and preprocessing are deliberately outside the timer.
        tensor = batch.to(device)
        with torch.inference_mode():
            return measured_forward(lambda: model(tensor), synchronize)
    embeddings = []
    if tensors:
        batch = torch.stack(tensors)
        try:
            output, measurement = forward(batch)
        except ModelForwardFailure as error:
            execution["failedAttempts"].append({**error.measurement, "device": device})
            if device == "mps":
                fallback = "MPS DINOv2 inference failed; CPU retry was required"
                device = "cpu"
                model = model.to(device).eval()
                try:
                    output, measurement = forward(batch)
                except ModelForwardFailure as retry_error:
                    execution.update({**retry_error.measurement, "device": device})
                    return {"ok": False, "error": "model_forward_failed", "embeddings": [], "modelExecution": execution}
            else:
                execution.update({**error.measurement, "device": device})
                return {"ok": False, "error": "model_forward_failed", "embeddings": [], "modelExecution": execution}
        execution.update({**measurement, "device": device})
        output = torch.nn.functional.normalize(output.float(), dim=-1).cpu()
        for prompt, vector in zip(kept, output):
            values = [round(float(value), 6) for value in vector.tolist()]
            embeddings.append({
                "id": prompt["id"],
                "label": prompt.get("label"),
                "level": prompt.get("level") or "component",
                "vector": values,
                "box": prompt["box"],
            })
    return {
        "ok": True,
        "device": device,
        "requestedDevice": requested,
        "initMs": init_ms,
        "inferMs": round((time.perf_counter() - infer_started) * 1000, 1),
        "peakMemoryBytes": peak_memory_bytes(),
        "fallbackReason": fallback,
        "error": None,
        "dimension": 384,
        "preprocessing": DINO_PREPROCESS,
        "checkpointSha256": DINO_CHECKPOINT_SHA256,
        "checkpointVerified": True,
        "recipe": "bbox-crop-v1",
        "embeddings": embeddings,
        "modelExecution": execution,
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--request", required=True)
    parser.add_argument("--output", required=True)
    args = parser.parse_args()
    request = json.loads(Path(args.request).read_text())
    image = ImageOps.exif_transpose(Image.open(request["image"])).convert("RGB")
    prompts = request.get("prompts") or []
    result = {"image": {"width": image.width, "height": image.height}, "sam": None, "dino": None}
    sam_start = time.process_time()
    try:
        result["sam"] = {"ok": True, "masks": [], "skipped": True} if request.get('skipSam') else run_sam(image, prompts, request.get("classicalGarmentRuns"))
    except Exception:
        result["sam"] = {"ok": False, "error": traceback.format_exc(), "masks": [], "device": None, "requestedDevice": os.environ.get('THREADFLO_VISION_DEVICE', 'auto'), "fallbackReason": None}
    if not request.get("skipSam"):
        result["sam"]["cpuMs"] = round((time.process_time() - sam_start) * 1000, 1)
    dino_start = time.process_time()
    if request.get("skipDino"):
        result["dino"] = {"ok": True, "embeddings": [], "skipped": True}
    else:
        try:
            result["dino"] = run_dino(image, prompts, request.get("executionContext"))
        except Exception:
            result["dino"] = {"ok": False, "error": traceback.format_exc(), "embeddings": [], "device": None, "requestedDevice": os.environ.get('THREADFLO_VISION_DEVICE', 'auto'), "fallbackReason": None}
    if not request.get("skipDino"):
        result["dino"]["cpuMs"] = round((time.process_time() - dino_start) * 1000, 1)
    Path(args.output).write_text(json.dumps(result))
    print(json.dumps({
        "samDevice": (result["sam"] or {}).get("device"),
        "samOk": (result["sam"] or {}).get("ok"),
        "samFallback": (result["sam"] or {}).get("fallbackReason"),
        "dinoDevice": (result["dino"] or {}).get("device"),
        "dinoOk": (result["dino"] or {}).get("ok"),
        "embeddings": len((result["dino"] or {}).get("embeddings") or []),
        "masks": len((result["sam"] or {}).get("masks") or []),
    }))


if __name__ == "__main__":
    main()

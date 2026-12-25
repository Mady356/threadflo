"""Listing Studio cut-out: one photo in, one greyscale alpha mask out.

Offline only. The weights file must already be on disk and must match the
pinned SHA-256 the caller passes; nothing is downloaded. The mask is the same
size as the input photo. Product pixels are never written here: Threadflo
composites the original pixels itself (lib/intelligence/listing-studio/background).

  python -I scripts/listing_studio_segment.py --model birefnet-general-lite \
      --weights /models/bg/BiRefNet-general-bb_swin_v1_tiny-epoch_232.onnx \
      --sha256 <hex> --in photo.png --out mask.png

Pre/post-processing follows the published model cards (as also used by rembg,
MIT): ImageNet normalisation for U2-Net and BiRefNet, mean 0.5 / std 1 for IS-Net.
"""

import argparse
import hashlib
import json
import sys
import time

import numpy as np
import onnxruntime as ort
from PIL import Image

MODELS = {
    "u2net": {"size": 320, "mean": (0.485, 0.456, 0.406), "std": (0.229, 0.224, 0.225), "sigmoid": False},
    "isnet-general-use": {"size": 1024, "mean": (0.5, 0.5, 0.5), "std": (1.0, 1.0, 1.0), "sigmoid": False},
    "birefnet-general-lite": {"size": 1024, "mean": (0.485, 0.456, 0.406), "std": (0.229, 0.224, 0.225), "sigmoid": True},
    "birefnet-general": {"size": 1024, "mean": (0.485, 0.456, 0.406), "std": (0.229, 0.224, 0.225), "sigmoid": True},
}


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--model", required=True, choices=sorted(MODELS))
    p.add_argument("--weights", required=True)
    p.add_argument("--sha256", required=True)
    p.add_argument("--in", dest="src", required=True)
    p.add_argument("--out", required=True)
    p.add_argument("--threads", type=int, default=2)
    a = p.parse_args()

    spec = MODELS[a.model]
    started = time.time()
    digest = sha256(a.weights)
    if digest != a.sha256.lower():
        print(json.dumps({"error": "weights_checksum_mismatch", "sha256": digest}))
        return 3

    photo = Image.open(a.src).convert("RGB")
    w, h = photo.size
    s = spec["size"]
    x = np.asarray(photo.resize((s, s), Image.LANCZOS), dtype=np.float32)
    x = x / max(float(x.max()), 1e-6)
    x = (x - np.array(spec["mean"], dtype=np.float32)) / np.array(spec["std"], dtype=np.float32)
    x = x.transpose(2, 0, 1)[None].astype(np.float32)

    opts = ort.SessionOptions()
    opts.intra_op_num_threads = a.threads
    opts.inter_op_num_threads = 1
    # Lower peak memory: BiRefNet's Swin backbone at 1024 px exceeds 6 GB with the default arena.
    opts.enable_cpu_mem_arena = False
    opts.enable_mem_pattern = False
    opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_BASIC
    session = ort.InferenceSession(a.weights, sess_options=opts, providers=["CPUExecutionProvider"])
    pred = session.run(None, {session.get_inputs()[0].name: x})[0][0, 0]
    if spec["sigmoid"]:
        pred = 1.0 / (1.0 + np.exp(-pred))
    lo, hi = float(pred.min()), float(pred.max())
    pred = (pred - lo) / (hi - lo) if hi - lo > 1e-6 else np.zeros_like(pred)
    mask = Image.fromarray(np.clip(pred * 255.0 + 0.5, 0, 255).astype(np.uint8), "L").resize((w, h), Image.LANCZOS)
    mask.save(a.out, format="PNG")
    print(json.dumps({
        "model": a.model,
        "sha256": digest,
        "width": w,
        "height": h,
        "device": "cpu",
        "seconds": round(time.time() - started, 2),
        "rawRange": [round(lo, 4), round(hi, 4)],
    }))
    return 0


if __name__ == "__main__":
    sys.exit(main())

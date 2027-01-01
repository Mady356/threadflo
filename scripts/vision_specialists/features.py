"""Feature cache. Render statistics and DINOv2 stay in different spaces."""

import os
from pathlib import Path

import numpy as np
from PIL import Image

from scripts.vision_specialists import DINO_FEATURE_RECIPE, DINO_VERSION, FEATURE_RECIPE
from scripts.vision_specialists.common import load_image, load_mask, sha256_file, write_json

DINO_SHA256 = "b938bf1bc15cd2ec0feacfe3a1bb553fe8ea9ca46a7e1d8d00217f29aef60cd9"


def dino_availability() -> dict:
    hub = Path(os.environ.get("TORCH_HOME", Path.home() / ".cache" / "torch")) / "hub"
    source = Path(os.environ.get("THREADFLO_DINO_SOURCE", hub / "facebookresearch_dinov2_main"))
    weights = Path(os.environ.get("THREADFLO_DINO_CHECKPOINT", hub / "checkpoints" / "dinov2_vits14_pretrain.pth"))
    if not source.is_dir() or not weights.is_file():
        return {"status": "NOT_RUN", "recipe": DINO_FEATURE_RECIPE, "version": DINO_VERSION,
                "reason": f"Pinned DINOv2 source or checkpoint is absent ({source}, {weights}). No embedding was invented."}
    digest = sha256_file(weights)
    if digest != DINO_SHA256:
        return {"status": "NOT_RUN", "recipe": DINO_FEATURE_RECIPE, "version": DINO_VERSION,
                "reason": "DINOv2 checkpoint checksum does not match the pinned file."}
    return {"status": "present", "recipe": DINO_FEATURE_RECIPE, "version": DINO_VERSION, "checkpointSha256": digest, "source": str(source)}


RENDER_STATISTIC = {
    "recipe": FEATURE_RECIPE,
    "pixels": [
        "RGB values inside the supplied mask",
        "the grayscale bounding box of that mask, resized to 24 by 24",
        "mean absolute difference between adjacent columns and adjacent rows of the resized crop",
        "mean RGB of the masked pixels, divided by 255, then L2-normalized with the differences",
    ],
    "notUsed": ["pattern labels", "generator parameters", "filenames", "split names", "colour names"],
}


def render_statistic(image: Image.Image, mask: np.ndarray) -> list[float] | None:
    selected = mask.astype(bool)
    if int(selected.sum()) < 8 or mask.shape[:2] != (image.height, image.width):
        return None
    rgb = np.asarray(image.convert("RGB"), np.float32)
    gray = rgb.mean(2)
    ys, xs = np.where(selected)
    crop = gray[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
    small = np.asarray(Image.fromarray(crop.astype(np.uint8)).resize((24, 24)), np.float32)
    vector = np.concatenate([np.abs(np.diff(small, axis=1)).mean(0), np.abs(np.diff(small, axis=0)).mean(1), rgb[selected].mean(0) / 255])
    vector /= max(float(np.linalg.norm(vector)), 1e-8)
    return vector.tolist()


def dino_region(image: Image.Image, mask: np.ndarray) -> dict:
    status = dino_availability()
    if status["status"] != "present":
        return {**status, "vector": None}
    import sys
    scripts = Path(__file__).resolve().parents[1]
    if str(scripts) not in sys.path:
        sys.path.insert(0, str(scripts))
    from scripts.vision_benchmark.candidates.surface_rules import dense_dino, features_for
    dense, runtime = dense_dino(image)
    vector = features_for(image, [mask], dense)[0]["dino"]
    return {**status, "vector": vector, "dimension": 384, "preprocessing": "448px dense tokens averaged over the mask", "runtime": runtime}


def extract(manifest_dir: Path, examples: list[dict], include_dino: bool = True) -> dict:
    rows, dino_rows = [], []
    dino_state = dino_availability() if include_dino else {"status": "NOT_RUN", "reason": "DINO extraction was not requested."}
    for example in examples:
        image, mask = load_image(manifest_dir / example["image"]), load_mask(manifest_dir / example["mask"])
        vector = render_statistic(image, mask)
        rows.append({"id": example["id"], "recipe": FEATURE_RECIPE, "dimension": None if vector is None else len(vector), "vector": vector})
        if include_dino and dino_state.get("status") == "present":
            try:
                encoded = dino_region(image, mask)
            except Exception as error:
                dino_state = {"status": "NOT_RUN", "recipe": DINO_FEATURE_RECIPE, "reason": str(error)}
                dino_rows.clear()
                include_dino = False
                continue
            dino_rows.append({"id": example["id"], "recipe": DINO_FEATURE_RECIPE, "vector": encoded.get("vector"), "status": encoded["status"]})
    payload = {"recipe": FEATURE_RECIPE, "rows": rows, "dino": {"status": dino_state, "rows": dino_rows}}
    write_json(manifest_dir / "features.json", payload)
    return payload

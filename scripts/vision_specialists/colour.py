"""Mask-based photographic colour. Names are a separate map and are not a confidence score."""

import numpy as np
from PIL import Image

from scripts.vision_benchmark.candidates.surface_rules import lab_pixels
from scripts.vision_specialists import COLOUR_MEASUREMENT_VERSION, COLOUR_NAME_VERSION

# Canonical colour.primary names only. Anchors are sRGB samples, converted with the same Lab function.
ANCHORS = {
    "black": (20, 20, 20), "white": (245, 245, 245), "red": (200, 30, 30), "maroon": (128, 0, 0),
    "pink": (240, 140, 170), "orange": (230, 120, 20), "yellow": (240, 210, 40), "green": (30, 140, 50),
    "teal": (20, 130, 130), "blue": (30, 70, 200), "navy": (15, 25, 90), "purple": (120, 40, 160),
    "brown": (120, 70, 30), "grey": (140, 140, 140), "beige": (220, 200, 170),
}


def _anchor_lab() -> dict[str, np.ndarray]:
    out = {}
    for name, rgb in ANCHORS.items():
        image = Image.new("RGB", (2, 2), rgb)
        out[name] = lab_pixels(image)[0, 0]
    return out


ANCHOR_LAB = _anchor_lab()


def name_lab(lab: np.ndarray) -> dict:
    distances = {name: float(np.linalg.norm(lab - anchor)) for name, anchor in ANCHOR_LAB.items()}
    name = min(distances, key=distances.get)
    if distances[name] > 35:
        name = "other"
    return {"name": name, "version": COLOUR_NAME_VERSION, "distance": distances.get(name)}


def measure(image: Image.Image, mask: np.ndarray) -> dict:
    if mask.shape[:2] != (image.height, image.width):
        return {"outcome": "unsupported", "version": COLOUR_MEASUREMENT_VERSION, "reason": "mask_misaligned", "confidence": None, "physicalFabricColour": False}
    selected = mask.astype(bool)
    if int(selected.sum()) < 1:
        return {"outcome": "insufficient_evidence", "version": COLOUR_MEASUREMENT_VERSION, "reason": "empty_mask", "confidence": None, "physicalFabricColour": False}
    lab = lab_pixels(image)[selected]
    rgb = np.asarray(image.convert("RGB"), float)[selected]
    mean_lab = lab.mean(0)
    light = lab[:, 0] >= np.median(lab[:, 0])
    return {
        "outcome": "measured",
        "version": COLOUR_MEASUREMENT_VERSION,
        "srgb": rgb.mean(0).tolist(),
        "lab": mean_lab.tolist(),
        "pixelCount": int(selected.sum()),
        "palette": [
            {"proportion": float(light.mean()), "lab": lab[light].mean(0).tolist()},
            {"proportion": float((~light).mean()), "lab": lab[~light].mean(0).tolist() if (~light).any() else mean_lab.tolist()},
        ],
        "name": name_lab(mean_lab),
        "confidence": None,
        "physicalFabricColour": False,
        "limitation": "Uncontrolled photograph colour. Not a fabric reflectance measurement.",
    }


def delta_e(left: list[float], right: list[float]) -> float:
    return float(np.linalg.norm(np.asarray(left, float) - np.asarray(right, float)))

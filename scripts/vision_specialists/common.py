import hashlib
import json
from pathlib import Path

import numpy as np
from PIL import Image

PATTERN_LABELS = ("solid", "stripes", "dots", "checks", "floral", "geometric")
FASHIONPEDIA_PATTERN = {
    "stripe": "stripes", "stripes": "stripes", "check": "checks", "checked": "checks",
    "plaid": "checks", "dot": "dots", "dots": "dots", "polka dot": "dots",
    "floral": "floral", "geometric": "geometric", "solid": "solid",
    "plain": "solid", "plain (pattern)": "solid",
}
PATTERN_PROTOCOL = "listed_textile_pattern_only"
FINISHING_SUPERCATEGORY = "textile finishing, manufacturing techniques"
# Paisley and other source names stay in the manifest. They are not added to the business vocabulary.
STATES = ("positive", "negative", "unknown", "not_applicable")


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def write_json(path: Path, value) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, indent=2))


def read_json(path: Path):
    return json.loads(path.read_text())


def ratio(numerator: int, denominator: int) -> dict:
    return {"numerator": numerator, "denominator": denominator, "rate": None if denominator == 0 else numerator / denominator}


def load_image(path: Path) -> Image.Image:
    with Image.open(path) as image:
        return image.convert("RGB")


def load_mask(path: Path) -> np.ndarray:
    with Image.open(path) as image:
        return np.asarray(image.convert("L")) > 0


def label_census(examples: list[dict]) -> dict:
    census = {}
    for label in PATTERN_LABELS:
        census[label] = {}
        for split in ("train", "development", "test"):
            subset = [example for example in examples if example["split"] == split]
            census[label][split] = {state: sum(example.get("pattern", {}).get(label) == state for example in subset) for state in STATES}
    return census


def assert_groups(examples: list[dict]) -> None:
    splits: dict[str, str] = {}
    hashes: dict[str, str] = {}
    for example in examples:
        group, split, digest = example["group"], example["split"], example["source"]["imageSha256"]
        if splits.setdefault(group, split) != split:
            raise ValueError(f"Source group {group} crosses splits")
        if hashes.setdefault(digest, split) != split:
            raise ValueError(f"Image {digest} crosses splits")

"""Seeded fixtures. A prototype and all of its renders stay in one split."""

import random
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

from scripts.vision_specialists import GENERATOR_VERSION
from scripts.vision_specialists.common import PATTERN_LABELS, sha256_bytes, write_json

KINDS = ("stripes", "dots", "checks", "floral", "solid")
COLOURS = ((180, 30, 40), (30, 70, 180), (20, 140, 70), (200, 140, 20), (90, 40, 140))


def assign_splits(indexed_groups: list[tuple[str, int, int]]) -> dict[str, str]:
    """Keep every variant of a prototype together. The last two indexes are development and test."""
    splits = {}
    for group, index, count in indexed_groups:
        splits[group] = "test" if index == count - 1 else "development" if index == count - 2 else "train"
    return splits


def _paint(kind: str, colour: tuple[int, int, int], size: int, role: str) -> tuple[Image.Image, Image.Image]:
    image = Image.new("RGB", (size, size), (236, 232, 224))
    mask = Image.new("L", (size, size), 0)
    draw, marks = ImageDraw.Draw(image), ImageDraw.Draw(mask)
    body = (12, 12, size - 12, size - 12)
    draw.rectangle(body, fill=(250, 246, 240))
    if role == "border":
        band = (12, 12, size - 12, 28)
        draw.rectangle(band, fill=colour)
        marks.rectangle(band, fill=255)
    elif role == "internal":
        band = (12, size // 2 - 6, size - 12, size // 2 + 6)
        draw.rectangle(band, fill=colour)
        marks.rectangle(band, fill=255)
    elif kind == "solid":
        draw.rectangle(body, fill=colour)
        marks.rectangle(body, fill=255)
    elif kind == "stripes":
        marks.rectangle(body, fill=255)
        for x in range(12, size - 12, 12):
            draw.rectangle((x, 12, x + 5, size - 12), fill=colour)
    elif kind == "dots":
        marks.rectangle(body, fill=255)
        for y in range(22, size - 12, 18):
            for x in range(22, size - 12, 18):
                draw.ellipse((x - 4, y - 4, x + 4, y + 4), fill=colour)
    elif kind == "checks":
        marks.rectangle(body, fill=255)
        for y in range(12, size - 12, 12):
            for x in range(12, size - 12, 12):
                if (x // 12 + y // 12) % 2 == 0:
                    draw.rectangle((x, y, x + 11, y + 11), fill=colour)
    else:
        marks.rectangle(body, fill=255)
        for y in range(20, size - 12, 20):
            for x in range(20, size - 12, 20):
                draw.polygon([(x, y - 6), (x + 5, y), (x, y + 6), (x - 5, y)], fill=colour)
    return image, mask


def _labels(kind: str) -> dict[str, str]:
    # The generator authored every pattern class, so absence is an explicit negative here.
    return {label: "positive" if label == kind else "negative" for label in PATTERN_LABELS}


def _variant(image: Image.Image, mask: Image.Image, name: str, old: tuple[int, int, int], colour: tuple[int, int, int]) -> tuple[Image.Image, Image.Image, tuple[int, int, int]]:
    if name == "recolour":
        array = np.array(image)
        match = (np.asarray(mask) > 0) & np.all(np.abs(array.astype(int) - old) < 12, axis=2)
        array[match] = colour
        return Image.fromarray(array), mask, colour
    if name == "rotate":
        return image.transpose(Image.Transpose.ROTATE_90), mask.transpose(Image.Transpose.ROTATE_90), old
    if name == "tight_crop":
        box = (20, 20, image.width - 20, image.height - 20)
        return image.crop(box).resize(image.size), mask.crop(box).resize(image.size, Image.Resampling.NEAREST), old
    return image, mask, old


def generate(out: Path, seed: int = 18, prototypes_per_kind: int = 4) -> dict:
    rng = random.Random(seed)
    specs = []
    indexed = []
    for kind in KINDS:
        for index in range(prototypes_per_kind):
            group = f"{kind}-{index:02d}"
            role = "border" if kind == "solid" and index == 0 else "internal" if kind == "solid" and index == 1 else "none"
            specs.append((group, kind, role, COLOURS[index % len(COLOURS)]))
            indexed.append((group, index, prototypes_per_kind))
    for index in range(2):
        group = f"band-border-{index:02d}"
        specs.append((group, "solid", "border", COLOURS[index]))
        indexed.append((group, index, 2))
    splits = assign_splits(indexed)
    examples = []
    out.mkdir(parents=True, exist_ok=True)
    for group, kind, role, colour in specs:
        image, mask = _paint(kind, colour, 96, role)
        names = ["base", "recolour", "rotate"]
        if splits[group] == "test":
            names.append("tight_crop")
        for name in names:
            rendered, rendered_mask, used = _variant(image, mask, name, colour, tuple(rng.choice(COLOURS)))
            factor = 0.72 if name == "base" else 1.0
            intended = np.asarray(rendered, np.float32)
            illuminated = Image.fromarray(np.clip(intended * factor, 0, 255).astype(np.uint8))
            illuminated.putpixel((1, 1), (len(examples) % 256, (len(examples) // 256) % 256, 17))
            example_id = f"{group}-{name}"
            image_path, mask_path = out / "images" / f"{example_id}.png", out / "masks" / f"{example_id}.png"
            image_path.parent.mkdir(parents=True, exist_ok=True)
            mask_path.parent.mkdir(parents=True, exist_ok=True)
            illuminated.save(image_path)
            rendered_mask.save(mask_path)
            digest = sha256_bytes(image_path.read_bytes())
            examples.append({
                "id": example_id,
                "source": {"dataset": "synthetic", "version": GENERATOR_VERSION, "seed": seed, "imageSha256": digest, "licence": "generated"},
                "group": group,
                "split": splits[group],
                "image": str(image_path.relative_to(out)),
                "mask": str(mask_path.relative_to(out)),
                "width": illuminated.width,
                "height": illuminated.height,
                "pattern": _labels(kind),
                "annotationCompleteness": "exhaustive_generator",
                "colour": {"intendedRgb": list(used), "illumination": factor, "physicalFabricColour": False},
                "motif": {"structureId": group, "assessable": True},
                "border": {"role": role, "reviewed": role != "none", "reviewer": "generator" if role != "none" else None},
                "permissions": {"permittedUse": "experiment_generated", "productionEligible": False},
                "transform": name,
            })
    manifest = {
        "version": GENERATOR_VERSION, "purpose": "research", "population": "synthetic", "seed": seed,
        "examples": examples, "productionEligible": False,
        "note": "Generator labels verify known transforms. They are not saree accuracy.",
    }
    write_json(out / "manifest.json", manifest)
    return manifest

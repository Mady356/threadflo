"""Fashionpedia import. Validation images never enter the training split."""

import hashlib
import io
import json
import zipfile
from collections import Counter
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

from scripts.vision_specialists.common import (
    FASHIONPEDIA_PATTERN, FINISHING_SUPERCATEGORY, PATTERN_LABELS, PATTERN_PROTOCOL, label_census, sha256_bytes, write_json,
)

RESEARCH_PERMIT = {
    "scope": "image",
    "off": "Every image is excluded with reason permission. No pixels are written.",
    "on": [
        "A safe archive member must exist and its decoded size must match the annotation record.",
        "The image licence stays research_only and productionEligible stays false.",
        "Validation-file images are final test. Training-file images are train or development, never test.",
        "Archive members with no annotation record are unlabelled and stay out of metrics.",
        "An instance with no mapped textile-pattern attribute stays unknown for every canonical pattern.",
        "A listed mapped textile-pattern attribute is positive. An unlisted pattern stays unknown.",
        "Textile finishing attributes are kept apart from the base pattern and are not turned into pattern labels.",
    ],
    "protocol": PATTERN_PROTOCOL,
    "maskSource": "fashionpedia_ground_truth_segmentation",
    "predictedMasks": False,
}


def _safe_member(name: str) -> bool:
    path = Path(name)
    return not path.is_absolute() and ".." not in path.parts and path.suffix.lower() in {".jpg", ".jpeg", ".png"}


def _rle_counts(encoded: str) -> list[int]:
    counts, pointer = [], 0
    while pointer < len(encoded):
        value = shift = 0
        more = 1
        while more:
            char = ord(encoded[pointer]) - 48
            value |= (char & 0x1f) << (5 * shift)
            more = char & 0x20
            pointer += 1
            shift += 1
            if not more and (char & 0x10):
                value |= -1 << (5 * shift)
        if len(counts) > 2:
            value += counts[-2]
        counts.append(int(value))
    return counts


def _runs_to_mask(counts: list[int], width: int, height: int) -> np.ndarray | None:
    expected = width * height
    if sum(counts) != expected or any(count < 0 for count in counts):
        return None
    flat = np.zeros(expected, np.uint8)
    index = value = 0
    for count in counts:
        if value:
            flat[index:index + count] = 1
        index += count
        value = 1 - value
    return flat.reshape((height, width), order="F") > 0


def _raster(segmentation, width: int, height: int) -> np.ndarray | None:
    if isinstance(segmentation, list):
        mask = Image.new("L", (width, height), 0)
        draw = ImageDraw.Draw(mask)
        for polygon in segmentation:
            if not isinstance(polygon, list) or len(polygon) < 6:
                continue
            draw.polygon(list(zip(polygon[0::2], polygon[1::2])), fill=255)
        return np.asarray(mask) > 0
    if isinstance(segmentation, dict) and isinstance(segmentation.get("counts"), list):
        return _runs_to_mask([int(count) for count in segmentation["counts"]], width, height)
    if isinstance(segmentation, dict) and isinstance(segmentation.get("counts"), str):
        size = segmentation.get("size") or [height, width]
        return _runs_to_mask(_rle_counts(segmentation["counts"]), int(size[1]), int(size[0]))
    return None


def pattern_states(names: list[str], categories: dict[str, str]) -> tuple[dict, list[dict], str]:
    """Listed textile-pattern attributes are positive. Unlisted names stay unknown."""
    mapped, unmapped = {}, []
    for name in names:
        key = " ".join(name.lower().replace("_", " ").split())
        target = FASHIONPEDIA_PATTERN.get(key)
        if target and categories.get(name) == "textile pattern":
            mapped[target] = "positive"
        else:
            unmapped.append({"name": name, "supercategory": categories.get(name), "mapped": target})
    protocol = PATTERN_PROTOCOL if mapped else "no_mapped_pattern"
    return {label: mapped.get(label, "unknown") for label in PATTERN_LABELS}, unmapped, protocol


def attribute_roles(names: list[str], categories: dict[str, str]) -> dict[str, list[str]]:
    return {
        "textilePattern": [name for name in names if categories.get(name) == "textile pattern"],
        "finishing": [name for name in names if categories.get(name) == FINISHING_SUPERCATEGORY],
    }


def split_for(role: str, image_id: int) -> str:
    if role == "validation":
        return "test"
    bucket = int(hashlib.sha256(f"fashionpedia:{image_id}".encode()).hexdigest()[:2], 16) % 10
    return "development" if bucket == 0 else "train"


def relabel_example(example: dict) -> dict:
    names = example["source"]["originalAttributeNames"]
    categories = {item["name"]: item.get("supercategory") for item in example["source"].get("unmappedLabels", [])}
    for name in names:
        key = " ".join(name.lower().replace("_", " ").split())
        if name not in categories and FASHIONPEDIA_PATTERN.get(key):
            categories[name] = "textile pattern"
    states, unmapped, protocol = pattern_states(names, categories)
    example["pattern"] = states
    example["annotationCompleteness"] = protocol
    example["source"]["unmappedLabels"] = unmapped
    example["source"].update(attribute_roles(names, categories))
    return example


def _select(images: dict[int, dict], quotas: dict[str, int | None]) -> set[int]:
    chosen, taken, per_class = set(), Counter(), {split: Counter() for split in quotas}
    pending = True
    while pending:
        pending = False
        for label in PATTERN_LABELS:
            for image_id, info in images.items():
                split = info["split"]
                limit = quotas.get(split)
                if image_id in chosen or label not in info["positives"]:
                    continue
                if limit is not None and (taken[split] >= limit or per_class[split][label] >= max(1, limit // len(PATTERN_LABELS))):
                    continue
                chosen.add(image_id)
                taken[split] += 1
                per_class[split].update(info["positives"])
                pending = True
                break
    for image_id, info in images.items():
        if quotas.get(info["split"]) is None and info["positives"]:
            chosen.add(image_id)
    return chosen


def import_fashionpedia(root: Path, out: Path, permit_research: bool, quotas: dict[str, int | None] | None = None) -> dict:
    quotas = {"train": 360, "development": 120, "test": None} if quotas is None else quotas
    sources = {"train": root / "instances_attributes_train2020.json", "validation": root / "instances_attributes_val2020.json"}
    archives = {"train": root / "train2020.zip", "validation": root / "val_test2020.zip"}
    if not sources["validation"].is_file() and not sources["train"].is_file():
        report = {"status": "MISSING", "included": 0, "productionEligible": False, "permit": RESEARCH_PERMIT,
                  "reason": "Fashionpedia JSON is not in data/vision-public/fashionpedia."}
        write_json(out / "import.json", report)
        return report
    examples, excluded, unlabelled, full_rows = [], Counter(), {}, []
    for role, json_path in sources.items():
        if not json_path.is_file():
            excluded[f"missing_{role}_json"] += 1
            continue
        payload = json.loads(json_path.read_text())
        attributes = {item["id"]: item for item in payload.get("attributes", [])}
        categories = {item["name"]: item.get("supercategory") for item in attributes.values()}
        images = {item["id"]: item for item in payload.get("images", [])}
        by_image: dict[int, list] = {}
        for annotation in payload.get("annotations", []):
            by_image.setdefault(annotation["image_id"], []).append(annotation)
        image_info = {}
        for image_id, image in images.items():
            split = split_for(role, image_id)
            positives = set()
            for annotation in by_image.get(image_id, []):
                names = [attributes[item]["name"] for item in annotation.get("attribute_ids", []) if item in attributes]
                states, _, protocol = pattern_states(names, categories)
                full_rows.append({"split": split, "pattern": states, "protocol": protocol})
                positives.update(label for label, state in states.items() if state == "positive")
            image_info[image_id] = {"split": split, "positives": positives, "image": image}
        if not permit_research:
            excluded["permission"] += len(image_info)
            continue
        chosen = _select(image_info, quotas)
        for image_id, info in image_info.items():
            if not info["positives"]:
                excluded["no_mapped_pattern"] += 1
            elif image_id not in chosen:
                excluded["subset_cap"] += 1
        archive = archives[role]
        if not archive.is_file():
            excluded[f"missing_{role}_archive"] += len(chosen)
            continue
        with zipfile.ZipFile(archive) as handle:
            members, rejected_members = {}, 0
            for info in handle.infolist():
                if info.is_dir():
                    continue
                if not _safe_member(info.filename):
                    rejected_members += 1
                    continue
                members.setdefault(Path(info.filename).name, info.filename)
            referenced = {Path(image["file_name"]).name for image in images.values()}
            unlabelled[role] = sum(1 for name in members if name not in referenced)
            excluded["unsafe_archive_members"] += rejected_members
            for image_id in sorted(chosen):
                image = image_info[image_id]["image"]
                member = members.get(Path(image["file_name"]).name)
                if member is None:
                    excluded["missing_image"] += 1
                    continue
                raw = handle.read(member)
                with Image.open(io.BytesIO(raw)) as opened:
                    rgb = opened.convert("RGB")
                if rgb.width != image.get("width") or rgb.height != image.get("height"):
                    excluded["size_mismatch"] += 1
                    continue
                digest = sha256_bytes(raw)
                suffix = ".png" if raw.startswith(b"\x89PNG") else ".jpg"
                image_path = out / "images" / f"{digest[:16]}{suffix}"
                image_path.parent.mkdir(parents=True, exist_ok=True)
                if not image_path.exists():
                    image_path.write_bytes(raw)
                included_here = 0
                for annotation in by_image.get(image_id, []):
                    try:
                        mask = _raster(annotation.get("segmentation"), rgb.width, rgb.height)
                    except Exception:
                        mask = None
                    area = int(annotation.get("area") or 0)
                    if mask is None:
                        excluded["unsupported_mask"] += 1
                        continue
                    if mask.shape != (rgb.height, rgb.width) or int(mask.sum()) == 0:
                        excluded["mask_misaligned"] += 1
                        continue
                    if isinstance(annotation.get("segmentation"), dict) and area and abs(int(mask.sum()) - area) / area > 0.02:
                        excluded["mask_misaligned"] += 1
                        continue
                    names = [attributes[item]["name"] for item in annotation.get("attribute_ids", []) if item in attributes]
                    states, unmapped, protocol = pattern_states(names, categories)
                    roles = attribute_roles(names, categories)
                    if protocol == "no_mapped_pattern":
                        continue
                    example_id = f"fashionpedia-{role}-{annotation['id']}"
                    mask_path = out / "masks" / f"{example_id}.png"
                    mask_path.parent.mkdir(parents=True, exist_ok=True)
                    Image.fromarray(mask.astype(np.uint8) * 255).save(mask_path)
                    examples.append({
                        "id": example_id, "group": f"fashionpedia:{role}:{image_id}", "split": image_info[image_id]["split"],
                        "image": str(image_path.relative_to(out)), "mask": str(mask_path.relative_to(out)),
                        "width": rgb.width, "height": rgb.height,
                        "source": {"dataset": "fashionpedia", "version": json_path.name, "imageSha256": digest, "role": role,
                                   "originalAttributeIds": annotation.get("attribute_ids", []), "originalAttributeNames": names,
                                   "unmappedLabels": unmapped, "textilePattern": roles["textilePattern"], "finishing": roles["finishing"],
                                   "licence": "source-specific; annotations CC BY 4.0"},
                        "pattern": states, "annotationCompleteness": protocol,
                        "maskSource": "fashionpedia_ground_truth_segmentation", "predictedMask": False,
                        "permissions": {"permittedUse": "research_only", "productionEligible": False},
                        "border": {"role": "none", "reviewed": False, "reviewer": None},
                        "motif": {"structureId": None, "assessable": False},
                    })
                    included_here += 1
                if included_here == 0:
                    excluded["no_aligned_pattern_mask"] += 1
    from scripts.vision_specialists.common import assert_groups
    assert_groups(examples)
    manifest = {
        "version": "fashionpedia-import-v1", "purpose": "research", "population": "public_fashion",
        "permit": RESEARCH_PERMIT, "examples": examples, "excluded": dict(excluded), "unlabelledArchives": unlabelled,
        "labelCensusFull": label_census(full_rows), "labelCensusSelected": label_census(examples),
        "includedImages": len({example["group"] for example in examples}), "includedInstances": len(examples),
        "productionEligible": False, "maskSource": "fashionpedia_ground_truth_segmentation", "predictedMasks": False,
        "classSupport": {label: sum(item["pattern"][label] == "positive" for item in examples) for label in PATTERN_LABELS},
    }
    write_json(out / "manifest.json", manifest)
    write_json(out / "import.json", {key: manifest[key] for key in ("permit", "excluded", "unlabelledArchives", "labelCensusFull", "labelCensusSelected", "includedImages", "includedInstances", "classSupport", "maskSource", "predictedMasks", "productionEligible")})
    return manifest


def annotation_census(root: Path) -> dict:
    """Instance and source-image counts. Unlisted patterns stay unknown."""
    sources = {"train": root / "instances_attributes_train2020.json", "validation": root / "instances_attributes_val2020.json"}
    instances = {label: {split: {state: 0 for state in ("positive", "negative", "unknown")} for split in ("train", "development", "test")} for label in PATTERN_LABELS}
    image_state: dict[tuple, dict] = {}
    images = {split: set() for split in ("train", "development", "test")}
    for role, path in sources.items():
        payload = json.loads(path.read_text())
        attributes = {item["id"]: item for item in payload.get("attributes", [])}
        categories = {item["name"]: item.get("supercategory") for item in attributes.values()}
        by_image: dict[int, list] = {}
        for annotation in payload.get("annotations", []):
            by_image.setdefault(annotation["image_id"], []).append(annotation)
        for image in payload.get("images", []):
            split = split_for(role, image["id"])
            key = (role, image["id"])
            images[split].add(key)
            slot = image_state.setdefault(key, {label: "unknown" for label in PATTERN_LABELS})
            for annotation in by_image.get(image["id"], []):
                names = [attributes[item]["name"] for item in annotation.get("attribute_ids", []) if item in attributes]
                states, _, _ = pattern_states(names, categories)
                for label, state in states.items():
                    instances[label][split][state] += 1
                    if state == "positive":
                        slot[label] = "positive"
    image_counts = {label: {split: {state: 0 for state in ("positive", "negative", "unknown")} for split in ("train", "development", "test")} for label in PATTERN_LABELS}
    for (role, image_id), states in image_state.items():
        split = split_for(role, image_id)
        for label, state in states.items():
            image_counts[label][split][state] += 1
    return {"instances": instances, "sourceImages": {split: len(found) for split, found in images.items()}, "sourceImagesByClass": image_counts}


def import_dtd(root: Path, out: Path) -> dict:
    archive = root / "dtd-r1.0.1.tar.gz"
    report = {"status": "MISSING" if not archive.is_file() else "EXCLUDED", "mapped": False, "productionEligible": False,
              "reason": "DTD is absent." if not archive.is_file() else "DTD labels are not mapped onto garment pattern labels. No reviewed mapping exists, so none are imported."}
    write_json(out / "dtd.json", report)
    return report

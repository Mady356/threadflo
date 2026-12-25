"""Per-attribute evaluation. Missing real data stays NOT_EVALUATED."""

import base64
import html
from pathlib import Path

import numpy as np
from PIL import Image

from scripts.vision_specialists.border import localize_automatically, measure_region
from scripts.vision_specialists.colour import delta_e, lab_pixels, measure
from scripts.vision_specialists.common import PATTERN_LABELS, load_image, load_mask, ratio, write_json
from scripts.vision_specialists.motif import evaluate_synthetic

POPULATIONS = ("software_checks", "synthetic", "public_fashion", "real_saree")


def pattern_metrics(predictions: list[dict], population: str) -> dict:
    rows = [row for row in predictions if row["population"] == population and row["split"] == "test"]
    labels = {}
    if not rows:
        return {"status": "NOT_EVALUATED", "reason": f"No held-out {population} pattern labels are available.", "labels": {}}
    names = rows[0]["attributes"]
    for label in names:
        eligible = [row["attributes"][label] for row in rows if row["attributes"][label]["truth"] in {"positive", "negative"}]
        answered = [item for item in eligible if item["prediction"] in {"positive", "negative"}]
        tp = sum(item["prediction"] == "positive" and item["truth"] == "positive" for item in answered)
        fp = sum(item["prediction"] == "positive" and item["truth"] == "negative" for item in answered)
        fn = sum(item["prediction"] == "negative" and item["truth"] == "positive" for item in answered)
        tn = sum(item["prediction"] == "negative" and item["truth"] == "negative" for item in answered)
        abstained = sum(item["prediction"] == "abstain" for item in eligible)
        correct = tp + tn
        labels[label] = {
            "precision": ratio(tp, tp + fp),
            "recall": ratio(tp, sum(item["truth"] == "positive" for item in eligible)),
            "answeredRecall": ratio(tp, tp + fn),
            "accuracy": {"overall": ratio(correct, len(eligible)), "answered": ratio(correct, len(answered))},
            "falsePositives": ratio(fp, sum(item["truth"] == "negative" for item in eligible)),
            "abstentions": ratio(abstained, len(eligible)),
            "accepted": ratio(0, len(eligible)),
            "support": {"positive": sum(item["truth"] == "positive" for item in eligible), "negative": sum(item["truth"] == "negative" for item in eligible)},
        }
    return {"status": "measured", "examples": len(rows), "labels": labels, "automaticAccept": False}


def colour_metrics(manifest_dir: Path, examples: list[dict]) -> dict:
    errors = []
    for example in examples:
        if example["source"]["dataset"] != "synthetic" or example["pattern"].get("solid") != "positive" or example.get("transform") == "tight_crop":
            continue
        image, mask = load_image(manifest_dir / example["image"]), load_mask(manifest_dir / example["mask"])
        measured = measure(image, mask)
        if measured["outcome"] != "measured":
            continue
        intended = np.clip(np.asarray(example["colour"]["intendedRgb"], float) * example["colour"]["illumination"], 0, 255)
        expected = lab_pixels(Image.new("RGB", (2, 2), tuple(int(round(v)) for v in intended)))[0, 0]
        errors.append(delta_e(measured["lab"], expected.tolist()))
    return {"population": "synthetic_uniform_regions", "photographicDeltaE": {"mean": None if not errors else float(np.mean(errors)), "n": len(errors)},
            "physicalFabricColour": {"status": "NOT_EVALUATED", "reason": "No controlled physical colour target was supplied."}}


def border_metrics(manifest_dir: Path, examples: list[dict]) -> dict:
    measured = []
    for example in examples:
        role = (example.get("border") or {}).get("role")
        if role not in {"border", "internal"}:
            continue
        region = measure_region(load_mask(manifest_dir / example["mask"]), "border" if role == "border" else "body")
        measured.append({**region, "role": role})
    return {"syntheticReviewedGeometry": measured, "automaticLocalization": localize_automatically(None),
            "realSareeMasks": {"status": "NOT_EVALUATED", "reason": "No authorized reviewed saree border masks were supplied."},
            "centimetres": None}


def routing(pattern: dict) -> dict:
    return {"specialist": pattern, "jev": {"status": "NOT_RUN", "reason": "Live Jev calls stay off. This command does not invent provider answers."},
            "specialistFirst": {"status": "replay_only", "providerCallsEstimated": 0, "liveLatency": None},
            "jevFirst": {"status": "NOT_RUN", "reason": "No authorized live Jev outputs."}}


def build_report(manifest_dir: Path, manifest: dict, predictions: list[dict], features: dict, dino: dict) -> dict:
    public = pattern_metrics(predictions, "fashionpedia")
    if public["status"] == "NOT_EVALUATED":
        public = {"status": "NOT_EVALUATED", "reason": "No permitted Fashionpedia import is loaded."}
    synthetic = pattern_metrics(predictions, "synthetic")
    return {
        "purpose": "research", "productionPromotion": False, "operationalEffect": "none",
        "populations": {"synthetic": synthetic, "public_fashion": public, "real_saree": {"status": "NOT_EVALUATED", "reason": "No authorized saree photographs or labels were supplied."}},
        "colour": colour_metrics(manifest_dir, manifest["examples"]),
        "motif": evaluate_synthetic(manifest["examples"], features),
        "border": border_metrics(manifest_dir, manifest["examples"]),
        "dinoPattern": dino,
        "routing": routing(synthetic),
        "predictions": predictions,
    }


def _crop(path: Path) -> str:
    image = Image.open(path).convert("RGB")
    image.thumbnail((160, 160))
    buffer = __import__("io").BytesIO()
    image.save(buffer, "PNG")
    return base64.b64encode(buffer.getvalue()).decode()


def _overlay(image_path: Path, mask_path: Path) -> str:
    image = Image.open(image_path).convert("RGB")
    mask = Image.open(mask_path).convert("L")
    tint = Image.new("RGB", image.size, (150, 30, 40))
    shown = Image.composite(Image.blend(image, tint, 0.4), image, mask)
    ys, xs = np.where(np.asarray(mask) > 0)
    if len(xs):
        pad = 8
        box = (max(0, int(xs.min()) - pad), max(0, int(ys.min()) - pad), min(image.width, int(xs.max()) + pad), min(image.height, int(ys.max()) + pad))
        shown = shown.crop(box)
    shown.thumbnail((220, 220))
    buffer = __import__("io").BytesIO()
    shown.save(buffer, "PNG")
    return base64.b64encode(buffer.getvalue()).decode()


def _cards(manifest_dir: Path, predictions: list[dict], examples: list[dict], population: str, failures: bool) -> list[str]:
    by_id = {example["id"]: example for example in examples}
    cards = []
    for row in predictions:
        if row["split"] != "test" or row["population"] != population:
            continue
        wrong = [f"{label}: {item['truth']} predicted {item['prediction']} ({item['score']:.2f})" for label, item in row["attributes"].items() if item["prediction"] in {"positive", "negative"} and item["prediction"] != item["truth"] and item["score"] is not None]
        right = [f"{label}: {item['truth']} ({item['score']:.2f})" for label, item in row["attributes"].items() if item["prediction"] == item["truth"] and item["prediction"] in {"positive", "negative"} and item["score"] is not None]
        if failures and not wrong:
            continue
        if not failures and (wrong or not right):
            continue
        example = by_id[row["id"]]
        caption = "; ".join(wrong or right)
        cards.append(f"<figure><img alt='{html.escape(row['id'])}' src='data:image/png;base64,{_overlay(manifest_dir / example['image'], manifest_dir / example['mask'])}'/><figcaption>{html.escape(row['id'])} · {html.escape(caption)}</figcaption></figure>")
        if len(cards) == 6:
            break
    return cards


def explicit_positive_report(predictions: list[dict], split: str) -> dict:
    rows = [row for row in predictions if row["population"] == "fashionpedia" and row["split"] == split]
    labels = {}
    for label in PATTERN_LABELS:
        positives = [row["attributes"][label] for row in rows if row["attributes"][label]["truth"] == "positive"]
        negatives = sum(row["attributes"][label]["truth"] == "negative" for row in rows)
        matched = sum(item.get("frozenPrediction", item["prediction"]) == "positive" for item in positives)
        labels[label] = {
            "positiveSupport": len(positives),
            "explicitNegatives": negatives,
            "listedPositiveMatches": ratio(matched, len(positives)),
            "listedPositiveMisses": ratio(len(positives) - matched, len(positives)),
            "precision": {"status": "NOT_EVALUATED", "reason": "The release has no explicit negative pattern attribute."},
        }
    return {"split": split, "examples": len(rows), "labels": labels, "automaticAccept": False}


def _outline_crop(image_path: Path, mask_path: Path) -> str:
    image = Image.open(image_path).convert("RGB")
    mask = np.asarray(Image.open(mask_path).convert("L")) > 0
    if mask.shape[:2] != (image.height, image.width):
        raise ValueError(f"Mask does not match {image_path.name}")
    above, below = np.zeros_like(mask), np.zeros_like(mask)
    left, right = np.zeros_like(mask), np.zeros_like(mask)
    above[1:], below[:-1] = mask[:-1], mask[1:]
    left[:, 1:], right[:, :-1] = mask[:, :-1], mask[:, 1:]
    edge = mask & ~(above & below & left & right)
    ys, xs = np.where(mask)
    pad = 8
    box = (max(0, int(xs.min()) - pad), max(0, int(ys.min()) - pad), min(image.width, int(xs.max()) + pad), min(image.height, int(ys.max()) + pad))
    shown = np.asarray(image.crop(box)).copy()
    shown[edge[box[1]:box[3], box[0]:box[2]]] = (180, 40, 30)
    frame = Image.fromarray(shown)
    frame.thumbnail((220, 220))
    buffer = __import__("io").BytesIO()
    frame.save(buffer, "PNG")
    return base64.b64encode(buffer.getvalue()).decode()


def _caption(example: dict, row: dict, label: str) -> str:
    item = row["attributes"][label]
    source = example["source"]
    return " · ".join([
        row["id"], label,
        f"listed {item['truth']}",
        f"score {item['score']:.2f}" if item.get("score") is not None else "no score",
        f"threshold {item.get('threshold')}",
        f"frozen call {item.get('frozenPrediction')} from {item.get('frozenTruth')}",
        f"textile pattern: {', '.join(source.get('textilePattern') or []) or 'none'}",
        f"finishing: {', '.join(source.get('finishing') or []) or 'none'}",
        f"attributes: {', '.join(source.get('originalAttributeNames') or [])}",
    ])


def _audit_cards(manifest_dir: Path, predictions: list[dict], examples: list[dict]) -> list[str]:
    by_id = {example["id"]: example for example in examples}
    body = ["<h2>Inspected regions</h2><p>Untinted crop, ground-truth mask outline. Finishing stays separate from the textile pattern.</p>"]
    pinned = [row for row in predictions if row["id"] in {"fashionpedia-validation-5294", "fashionpedia-validation-5761"}]
    for row in pinned:
        example = by_id[row["id"]]
        body.append(f"<figure><img alt='{html.escape(row['id'])}' src='data:image/png;base64,{_outline_crop(manifest_dir / example['image'], manifest_dir / example['mask'])}'/><figcaption>{html.escape(_caption(example, row, 'solid'))}</figcaption></figure>")
    for label in PATTERN_LABELS:
        hits, misses = [], []
        for row in predictions:
            if row["split"] != "test" or row["population"] != "fashionpedia" or row["attributes"][label]["truth"] != "positive":
                continue
            (hits if row["attributes"][label].get("frozenPrediction") == "positive" else misses).append(row)
        body.append(f"<h2>{html.escape(label)}</h2>")
        body.append("<h3>Listed positive, frozen head agreed</h3>")
        body.extend(_audit_figures(manifest_dir, by_id, hits[:2], label) or ["<p>No listed positive was called positive.</p>"])
        body.append("<h3>Listed positive, frozen head missed</h3>")
        body.extend(_audit_figures(manifest_dir, by_id, misses[:2], label) or ["<p>No listed positive was missed.</p>"])
    return body


def _audit_figures(manifest_dir: Path, by_id: dict, rows: list[dict], label: str) -> list[str]:
    figures = []
    for row in rows:
        example = by_id[row["id"]]
        figures.append(f"<figure><img alt='{html.escape(row['id'])}' src='data:image/png;base64,{_outline_crop(manifest_dir / example['image'], manifest_dir / example['mask'])}'/><figcaption>{html.escape(_caption(example, row, label))}</figcaption></figure>")
    return figures


def write_html(path: Path, manifest_dir: Path, report: dict, examples: list[dict]) -> None:
    if report.get("labelAudit"):
        shown = {key: report[key] for key in ("labelAudit", "splitSummary", "explicitLabels", "comparison", "leakage") if key in report}
        body = ["<h1>Pattern specialist audit</h1>",
                "<p>Automatic acceptance is off. Crops are untinted and the outline is the supplied ground-truth mask. Unlisted pattern attributes stay unknown. The frozen sibling-negative test file is unchanged. Complete tables are in evaluation.json and training-metadata.json.</p>",
                f"<pre>{html.escape(__import__('json').dumps(shown, indent=2))}</pre>",
                *_audit_cards(manifest_dir, report["predictions"], examples)]
        path.write_text("<!doctype html><meta charset='utf-8'><title>Pattern specialist audit</title><style>body{font:15px system-ui;margin:24px;color:#17333a;max-width:1100px}img{width:220px;background:#f3f5f5}figure{display:inline-block;margin:8px;width:280px;vertical-align:top}figcaption{font-size:12px}</style>" + "".join(body))
        return
    population = "fashionpedia" if any(row["population"] == "fashionpedia" for row in report["predictions"]) else "synthetic"
    failures = _cards(manifest_dir, report["predictions"], examples, population, True)
    successes = _cards(manifest_dir, report["predictions"], examples, population, False)
    shown = {key: report[key] for key in report if key != "predictions"}
    body = ["<h1>Pattern specialist</h1>",
            "<p>Automatic acceptance is off. Crops use the supplied ground-truth mask, tinted. Real saree results stay unevaluated. Render-statistic scores are not mixed into a DINO result.</p>",
            f"<pre>{html.escape(__import__('json').dumps(shown, indent=2)[:12000])}</pre>",
            "<h2>Final-test failures</h2>", *(failures or ["<p>No thresholded mistakes in the shown population.</p>"]),
            "<h2>Final-test successes</h2>", *(successes or ["<p>No thresholded successes in the shown population.</p>"])]
    path.write_text("<!doctype html><meta charset='utf-8'><title>Pattern specialist</title><style>body{font:15px system-ui;margin:24px;color:#17333a}img{width:220px;background:#f3f5f5}figure{display:inline-block;margin:8px;width:230px;vertical-align:top}figcaption{font-size:12px}</style>" + "".join(body))


def emit(manifest_dir: Path, manifest: dict, predictions: list[dict], features: dict, dino: dict, out: Path, extra: dict | None = None) -> dict:
    report = build_report(manifest_dir, manifest, predictions, features, dino)
    if extra:
        report.update(extra)
    stored = {key: value for key, value in report.items() if key != "predictions"}
    write_json(out / "evaluation.json", stored)
    with (out / "predictions.jsonl").open("w") as handle:
        for row in predictions:
            handle.write(__import__("json").dumps(row) + "\n")
    write_html(out / "report.html", manifest_dir, report, manifest["examples"])
    return stored

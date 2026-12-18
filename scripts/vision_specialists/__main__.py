"""Commands for the offline specialist experiment. They do not call Jev or write product records."""

import argparse
import json
import shutil
from pathlib import Path

from scripts.vision_specialists import DINO_FEATURE_RECIPE, DINO_VERSION
from scripts.vision_specialists.common import PATTERN_LABELS, PATTERN_PROTOCOL, assert_groups, label_census, load_image, load_mask, read_json, write_json
from scripts.vision_specialists.evaluate import emit, explicit_positive_report, pattern_metrics, write_html
from scripts.vision_specialists.fashionpedia import RESEARCH_PERMIT, annotation_census, import_dtd, import_fashionpedia, relabel_example
from scripts.vision_specialists.features import DINO_SHA256, RENDER_STATISTIC, dino_availability, dino_region, extract
from scripts.vision_specialists.generate import generate
from scripts.vision_specialists.pattern import predict, train_head

REGISTRY = [
    {"id": "colour.measure", "task": "measurement", "automaticAccept": False, "requires": "explicit region mask"},
    {"id": "pattern.multilabel", "task": "multilabel", "automaticAccept": False, "requires": "frozen region features and explicit pos/neg labels"},
    {"id": "motif.retrieval", "task": "retrieval", "automaticAccept": False, "requires": "reviewed pairs or synthetic prototype ids"},
    {"id": "border.measure", "task": "measurement", "automaticAccept": False, "automaticLocalization": "unsupported", "requires": "reviewed border, body, or pallu mask"},
    {"id": "work.appearance", "task": "undefined", "status": "not_registered", "reason": "Manufacturing technique is not inferred from appearance in this experiment."},
]


def _features(payload: dict) -> dict[str, list[float]]:
    return {row["id"]: row["vector"] for row in payload["rows"]}


def fashionpedia_dino(root: Path, out: Path) -> None:
    manifest = import_fashionpedia(root, out, permit_research=True)
    provenance = dino_availability()
    provenance.update({"maskSource": "fashionpedia_ground_truth_segmentation", "predictedMasks": False, "renderStatistic": RENDER_STATISTIC})
    vectors = {}
    aligned = []
    mismatched = []
    if provenance.get("status") == "present" and manifest.get("examples"):
        for index, example in enumerate(manifest["examples"], start=1):
            image, mask = load_image(out / example["image"]), load_mask(out / example["mask"])
            if mask.shape[:2] != (image.height, image.width):
                mismatched.append(example["id"])
                continue
            encoded = dino_region(image, mask)
            if not encoded.get("vector"):
                continue
            vectors[example["id"]] = encoded["vector"]
            aligned.append(example)
            if index % 100 == 0:
                print(json.dumps({"extracted": index, "total": len(manifest["examples"])}), flush=True)
        provenance["extracted"] = len(vectors)
        provenance["maskMismatchExcluded"] = mismatched
    head_dir = out / "pattern-head"
    head_dir.mkdir(parents=True, exist_ok=True)
    artifact = train_head(aligned, vectors, head_dir, "linear", DINO_FEATURE_RECIPE) if vectors else {"classes": {}}
    predictions = predict(aligned, vectors, artifact) if artifact.get("classes") else []
    extra = {
        "featureRecipe": DINO_FEATURE_RECIPE,
        "renderStatisticEvaluation": {"status": "NOT_EVALUATED", "reason": "Render statistics stay in the synthetic experiment and are not scored on these photographs."},
        "syntheticEvaluation": {"status": "NOT_EVALUATED", "reason": "This file contains Fashionpedia photographs only."},
        "realSaree": {"status": "NOT_EVALUATED", "reason": "No authorized saree labels were supplied."},
        "provenance": provenance,
        "permit": manifest.get("permit"),
        "excluded": manifest.get("excluded"),
        "labelCensusFull": manifest.get("labelCensusFull"),
        "labelCensusSelected": manifest.get("labelCensusSelected"),
        "classSupport": manifest.get("classSupport"),
        "includedImages": manifest.get("includedImages"),
        "includedInstances": manifest.get("includedInstances"),
        "maskMismatchExcluded": mismatched,
        "automaticAccept": False,
        "trainedClasses": {label: spec.get("status") for label, spec in artifact.get("classes", {}).items()},
    }
    emit(out, manifest if manifest.get("examples") is not None else {"examples": []}, predictions, vectors, {"status": "measured" if vectors else provenance.get("status", "NOT_RUN"), "saree": "NOT_EVALUATED", "maskSource": provenance["maskSource"], "predictedMasks": False}, out, extra)
    print(json.dumps({"evaluation": str(out / "evaluation.json"), "report": str(out / "report.html"), "trained": extra["trainedClasses"], "automaticAccept": False}))


def _split_summary(examples: list[dict]) -> dict:
    summary = {}
    for split in ("train", "development", "test"):
        subset = [example for example in examples if example["split"] == split]
        classes = {}
        image_state = {}
        counts = {label: {state: 0 for state in ("positive", "negative", "unknown")} for label in PATTERN_LABELS}
        for example in subset:
            slot = image_state.setdefault(example["group"], {label: "unknown" for label in PATTERN_LABELS})
            for label in PATTERN_LABELS:
                state = example["pattern"][label]
                counts[label][state] += 1
                if state == "positive" or (state == "negative" and slot[label] != "positive"):
                    slot[label] = state
        for label in PATTERN_LABELS:
            images = {state: sum(item[label] == state for item in image_state.values()) for state in ("positive", "negative", "unknown")}
            classes[label] = {"instances": counts[label], "sourceImages": images}
        summary[split] = {"instances": len(subset), "sourceImages": len({example["group"] for example in subset}),
                          "imageHashes": len({example["source"]["imageSha256"] for example in subset}), "classes": classes}
    summary["calibration"] = {**summary["development"], "sameImagesAs": "development", "separatePartition": False,
                              "role": "Thresholds for the frozen head were chosen on development. There is no further calibration split."}
    return summary


def _case(example: dict, row: dict) -> dict:
    return {
        "id": example["id"], "group": example["group"], "split": example["split"],
        "sourceAttributes": example["source"]["originalAttributeNames"],
        "textilePattern": example["source"].get("textilePattern"), "finishing": example["source"].get("finishing"),
        "mapped": example["pattern"],
        "scores": {label: {"score": item.get("score"), "threshold": item.get("threshold"), "frozenTruth": item.get("frozenTruth"),
                           "frozenPrediction": item.get("frozenPrediction"), "explicit": item["truth"]}
                   for label, item in row["attributes"].items()},
    }


def audit_fashionpedia(root: Path, out: Path) -> None:
    manifest = read_json(out / "manifest.json")
    head = read_json(out / "pattern-head" / "linear.json")
    frozen = out / "frozen-sibling-negative"
    frozen_predictions = frozen / "predictions.jsonl"
    source = frozen_predictions if frozen_predictions.is_file() else out / "predictions.jsonl"
    predictions = [json.loads(line) for line in source.read_text().splitlines() if line]
    if manifest["examples"][0]["annotationCompleteness"] == "sibling_negative_when_any_mapped_pattern_present":
        frozen.mkdir(parents=True, exist_ok=True)
        (frozen / "pattern-head").mkdir(exist_ok=True)
        for name in ("evaluation.json", "predictions.jsonl", "manifest.json"):
            shutil.copy2(out / name, frozen / name)
        shutil.copy2(out / "pattern-head" / "linear.json", frozen / "pattern-head" / "linear.json")
        write_json(frozen / "freeze.json", {"protocol": "sibling_negative_when_any_mapped_pattern_present", "automaticAccept": False,
                                            "productionEligible": False, "note": "Frozen before unlisted attributes were returned to unknown. Do not refit this test."})
    known = sum(row["split"] == "test" and all(item["truth"] in {"positive", "negative"} for item in row["attributes"].values()) for row in predictions)
    by_id = {example["id"]: relabel_example(example) for example in manifest["examples"]}
    assert_groups(manifest["examples"])
    for row in predictions:
        example = by_id[row["id"]]
        for label, item in row["attributes"].items():
            item["frozenTruth"] = item["truth"]
            item["frozenPrediction"] = item["prediction"]
            item["truth"] = example["pattern"][label]
            if item["truth"] in {"unknown", "not_applicable"}:
                item["outcome"] = "not_evaluated"
                item["prediction"] = "abstain"
    census = annotation_census(root)
    support = {}
    for label in PATTERN_LABELS:
        train = [example for example in manifest["examples"] if example["split"] == "train"]
        support[label] = {
            "positiveGroups": len({example["group"] for example in train if example["pattern"][label] == "positive"}),
            "negativeGroups": len({example["group"] for example in train if example["pattern"][label] == "negative"}),
        }
    blocked = all(item["negativeGroups"] < 2 or item["positiveGroups"] < 2 for item in support.values())
    comparison = {
        "automaticAccept": False, "productionEligible": False,
        "test": {"status": "frozen", "path": str(frozen / "evaluation.json"), "usedForModelChanges": False},
        "currentHead": {"featureRecipe": DINO_FEATURE_RECIPE, "trainedOn": "frozen sibling-inferred negatives",
                        "development": explicit_positive_report(predictions, "development")},
        "classBalanced": {"status": "NOT_RUN", "setting": "LogisticRegression class_weight=balanced on explicit labels",
                          "support": support, "reason": "No class has two explicit negative training images. Unlisted attributes stayed unknown."},
        "localDetail": {"status": "NOT_RUN", "definition": "masked DINOv2 token mean concatenated with the masked token standard deviation",
                        "support": support, "reason": "The same explicit-label gate failed, so this variant was not extracted or fit."},
        "confirmationHoldout": {"status": "not_drawn", "reason": "No variant was fit, so no example informed a model change. The frozen test predictions were not used to choose a model."},
    }
    if not blocked:
        raise RuntimeError("Explicit negatives are available. The comparison must be fit on a confirmation holdout before this audit can finish.")
    readings = {
        "fashionpedia-validation-5294": "plain (pattern) is the textile pattern and maps to solid. applique(a) is textile finishing, a decorative application, not a floral or geometric textile pattern. The frozen floral and geometric negatives were inferred from absence.",
        "fashionpedia-validation-5761": "plain (pattern) is the textile pattern and maps to solid. perforated and rivet(a) are textile finishing, not floral or geometric textile pattern. The frozen floral and geometric negatives were inferred from absence.",
    }
    cases = {}
    for example in manifest["examples"]:
        if example["id"] not in readings:
            continue
        cases[example["id"]] = _case(example, next(row for row in predictions if row["id"] == example["id"]))
        cases[example["id"]]["reading"] = readings[example["id"]]
    evaluation = {
        "purpose": "research", "productionPromotion": False, "operationalEffect": "none", "automaticAccept": False,
        "featureRecipe": DINO_FEATURE_RECIPE, "maskSource": "fashionpedia_ground_truth_segmentation", "predictedMasks": False,
        "labelAudit": {
            "protocol": PATTERN_PROTOCOL,
            "trace": {label: {"listedSource": source, "supercategory": "textile pattern", "listed": "positive", "unlisted": "unknown"}
                      for label, source in {"solid": "plain (pattern)", "stripes": "stripe", "dots": "dot", "checks": "check", "floral": "floral", "geometric": "geometric"}.items()},
            "finishing": "textile finishing, manufacturing techniques stays in source.finishing and is not a pattern class",
            "frozenTestRegionsWithAKnownLabelForEveryClass": known,
            "why": "The frozen run marked every unlisted mapped pattern negative after an instance listed one mapped pattern, then dropped images with no mapped pattern. All 1843 remaining test regions therefore had a positive or an inferred negative on every class.",
            "basisRefused": "The Fashionpedia supplement uses a 294-way multi-hot zero as a negative for its own F1. That zero is not stored in the release, a separate not-sure count for textile pattern is absent from the JSON, and plain co-occurs with floral, stripe, and geometric. An unlisted name is unknown.",
        },
        "caseStudies": cases,
        "splitSummary": _split_summary(manifest["examples"]),
        "leakage": {"sourceImagesCrossingSplits": 0, "checked": "group and image sha256 on the selected subset"},
        "labelCensusFull": census,
        "labelCensusSelected": label_census(manifest["examples"]),
        "permit": RESEARCH_PERMIT,
        "explicitLabels": {"test": explicit_positive_report(predictions, "test"), "development": explicit_positive_report(predictions, "development")},
        "comparison": comparison,
        "frozenTest": str(frozen / "evaluation.json"),
        "provenance": {"version": DINO_VERSION, "checkpointSha256": DINO_SHA256, "recipe": DINO_FEATURE_RECIPE, "renderStatistic": RENDER_STATISTIC},
        "realSaree": {"status": "NOT_EVALUATED"}, "renderStatisticEvaluation": {"status": "NOT_EVALUATED"}, "syntheticEvaluation": {"status": "NOT_EVALUATED"},
    }
    manifest["labelCensusSelected"] = evaluation["labelCensusSelected"]
    manifest["permit"] = RESEARCH_PERMIT
    write_json(out / "manifest.json", manifest)
    write_json(out / "evaluation.json", evaluation)
    with (out / "predictions.jsonl").open("w") as handle:
        for row in predictions:
            handle.write(json.dumps(row) + "\n")
    metadata = {"purpose": "research", "productionEligible": False, "automaticAccept": False, "protocolUsedForFitting": "sibling_negative_when_any_mapped_pattern_present",
                "protocolUsedForAudit": PATTERN_PROTOCOL, "checkpointSha256": DINO_SHA256, "version": DINO_VERSION,
                "maskSource": "fashionpedia_ground_truth_segmentation", "predictedMasks": False, "head": head, "comparison": comparison}
    write_json(out / "training-metadata.json", metadata)
    write_html(out / "report.html", out, {**evaluation, "predictions": predictions, "labelAudit": evaluation["labelAudit"]}, manifest["examples"])
    print(json.dumps({"evaluation": str(out / "evaluation.json"), "trainingMetadata": str(out / "training-metadata.json"),
                      "frozen": str(frozen / "evaluation.json"), "knownBefore": known, "automaticAccept": False, "variants": "NOT_RUN"}))


def run(out: Path, seed: int) -> None:
    generate(out, seed=seed)
    manifest = read_json(out / "manifest.json")
    assert_groups(manifest["examples"])
    payload = extract(out, manifest["examples"], include_dino=True)
    head_dir = out / "pattern-head"
    head_dir.mkdir(parents=True, exist_ok=True)
    linear = train_head(manifest["examples"], _features(payload), head_dir, "linear")
    train_head(manifest["examples"], _features(payload), head_dir, "mlp")
    predictions = predict(manifest["examples"], _features(payload), linear)
    dino_rows = payload["dino"]["rows"]
    if dino_rows and all(row.get("vector") for row in dino_rows):
        dino_features = {row["id"]: row["vector"] for row in dino_rows}
        dino_head = train_head(manifest["examples"], dino_features, head_dir / "dino", "linear", DINO_FEATURE_RECIPE)
        dino_predictions = predict(manifest["examples"], dino_features, dino_head)
        dino = {"status": "measured", "population": "synthetic", "saree": "NOT_EVALUATED", "pattern": pattern_metrics(dino_predictions, "synthetic")}
    else:
        dino = payload["dino"]["status"]
    report = emit(out, manifest, predictions, _features(payload), dino, out)
    write_json(out / "registry.json", {"specialists": REGISTRY, "productionPromotion": False})
    print(json.dumps({"report": str(out / "report.html"), "evaluation": str(out / "evaluation.json"),
                      "realSaree": report["populations"]["real_saree"]["status"], "dino": report["dinoPattern"]["status"],
                      "jev": report["routing"]["jev"]["status"], "productionPromotion": False}))


def main() -> None:
    parser = argparse.ArgumentParser(description="Offline specialist vision experiment")
    parser.add_argument("command", choices=("generate", "import-fashionpedia", "import-dtd", "features", "train", "evaluate", "run", "fashionpedia-dino", "audit-fashionpedia"))
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--seed", type=int, default=18)
    parser.add_argument("--root", type=Path)
    parser.add_argument("--manifest", type=Path)
    parser.add_argument("--permit", choices=("none", "research"), default="none")
    args = parser.parse_args()
    if args.command == "generate":
        manifest = generate(args.out, seed=args.seed)
        assert_groups(manifest["examples"])
        print(json.dumps({"examples": len(manifest["examples"]), "manifest": str(args.out / "manifest.json")}))
    elif args.command == "import-fashionpedia":
        result = import_fashionpedia(args.root or Path("data/vision-public/fashionpedia"), args.out, args.permit == "research")
        print(json.dumps({"status": result.get("status", "imported"), "included": len(result.get("examples", [])), "productionEligible": False}))
    elif args.command == "import-dtd":
        print(json.dumps(import_dtd(args.root or Path("data/vision-public/dtd"), args.out)))
    elif args.command == "features":
        manifest_path = args.manifest or args.out / "manifest.json"
        manifest = read_json(manifest_path)
        payload = extract(manifest_path.parent, manifest["examples"])
        print(json.dumps({"rows": len(payload["rows"]), "dino": payload["dino"]["status"].get("status")}))
    elif args.command == "train":
        manifest = read_json(args.manifest)
        payload = read_json(args.manifest.parent / "features.json")
        artifact = train_head(manifest["examples"], _features(payload), args.out, "linear")
        train_head(manifest["examples"], _features(payload), args.out, "mlp")
        print(json.dumps({"trained": [label for label, spec in artifact["classes"].items() if spec["status"] == "trained"], "productionEligible": False}))
    elif args.command == "evaluate":
        manifest = read_json(args.manifest)
        payload = read_json(args.manifest.parent / "features.json")
        linear = read_json(args.out / "linear.json") if (args.out / "linear.json").is_file() else read_json(args.manifest.parent / "pattern-head" / "linear.json")
        predictions = predict(manifest["examples"], _features(payload), linear)
        emit(args.manifest.parent, manifest, predictions, _features(payload), payload["dino"]["status"], args.out)
        print(json.dumps({"evaluation": str(args.out / "evaluation.json"), "report": str(args.out / "report.html")}))
    elif args.command == "fashionpedia-dino":
        fashionpedia_dino(args.root or Path("data/vision-public/fashionpedia"), args.out)
    elif args.command == "audit-fashionpedia":
        audit_fashionpedia(args.root or Path("data/vision-public/fashionpedia"), args.out)
    else:
        print(json.dumps({"dinoAvailability": dino_availability()["status"]}))
        run(args.out, args.seed)


if __name__ == "__main__":
    main()

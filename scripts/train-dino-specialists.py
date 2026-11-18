"""Offline CPU experiment. No network, no Qwen training, no production writes.
Install requirements-training.txt in a separate environment only after data gates pass.
"""
import argparse
import hashlib
import json
import pathlib
import subprocess
import time

GATES = {"category": 500, "neckline.shape": 300, "collar.type": 300,
         "sleeve.length": 300, "sleeve.style": 300}
UNKNOWN = {"unknown", "not_visible"}


def gate(dataset, attribute):
    if attribute not in GATES:
        raise ValueError("Attribute requires a separate training protocol")
    rows = [r for r in dataset["examples"] if r["attribute"] == attribute]
    if any(not isinstance(r.get("value"), str) for r in rows):
        raise ValueError("Single-label classifier requires scalar labels")
    rows = [r for r in rows if len(r.get("embedding") or []) == 384 and
            r.get("embeddingVersion") == "threadflo.dinov2-vits14-384@1.0.0"]
    positive = [r for r in rows if r["value"] not in UNKNOWN]
    products = {(r["businessId"], r["productId"]) for r in positive}
    classes = sorted({r["value"] for r in positive})
    groups = {}
    for r in dataset["examples"]:
        for identity in ("group:" + r["group"], "image:" + r["imageHash"],
                         "product:" + r["businessId"] + ":" + r["productId"],
                         "design:" + r["businessId"] + ":" + r["designId"],
                         "asset:" + r["businessId"] + ":" + r["assetId"]):
            if identity in groups and groups[identity] != r["split"]:
                raise ValueError("Train/test leakage")
            groups[identity] = r["split"]
    enough = len(products) >= GATES.get(attribute, float("inf")) and len(classes) >= 2
    for c in classes:
        for split in ("train", "validation", "holdout"):
            enough = enough and len({r["group"] for r in positive if r["value"] == c and r["split"] == split}) >= 5
    return rows, classes, bool(enough)


def write_once(path, value):
    with path.open("x") as f:
        json.dump(value, f, indent=2, allow_nan=False)


def main():
    p = argparse.ArgumentParser()
    p.add_argument("dataset", type=pathlib.Path)
    p.add_argument("--attribute", choices=GATES, default="category")
    p.add_argument("--baseline", type=pathlib.Path)
    p.add_argument("--output", type=pathlib.Path, required=True)
    args = p.parse_args()
    dataset = json.loads(args.dataset.read_text())
    if dataset.get("purpose") != "production":
        raise ValueError("Research data cannot create a production candidate")
    for r in dataset["examples"]:
        public = r.get("publicSource")
        if (not r.get("reviewed") or not r.get("reviewer") or not r.get("reviewedAt") or
                r.get("synthetic") or r.get("deleted") or not r.get("accessible") or not r.get("relationshipValid")):
            raise ValueError("Unverified or invalid example")
        if public:
            if public.get("status") != "commercial_safe" or public.get("mapping") != "mapped":
                raise ValueError("Unlicensed/ambiguous public example")
        elif r.get("consent") != "business_improvement" or not r.get("consentRevision"):
            raise ValueError("Business consent missing")
    rows, classes, enough = gate(dataset, args.attribute)
    if not enough:
        print(json.dumps({"status": "insufficient_verified_training_data", "labels": len(rows),
                          "minimum": GATES[args.attribute], "trained": False}))
        return
    if not args.baseline:
        raise ValueError("Run canonical Qwen holdout baseline first; --baseline is required")
    baseline = json.loads(args.baseline.read_text())
    if (baseline["datasetChecksum"] != dataset["checksum"] or baseline["model"] != "Qwen/Qwen2-VL-2B-Instruct" or
            baseline.get("datasetFileChecksum") != hashlib.sha256(args.dataset.read_bytes()).hexdigest()):
        raise ValueError("Baseline dataset/model mismatch")
    # Imports deliberately occur AFTER minimum-data checks.
    import numpy as np
    from sklearn.linear_model import LogisticRegression
    from sklearn.svm import LinearSVC
    from sklearn.neural_network import MLPClassifier
    from sklearn.preprocessing import StandardScaler
    from sklearn.metrics import precision_recall_fscore_support

    def matrix(items):
        x = np.asarray([r["embedding"] for r in items], dtype=float)
        if not np.isfinite(x).all():
            raise ValueError("Invalid embedding")
        return x

    train = [r for r in rows if r["split"] == "train" and r["value"] not in UNKNOWN]
    validation = [r for r in rows if r["split"] == "validation"]
    # Disjoint design groups for score calibration versus confidence-threshold selection.
    cal = [r for r in validation if int(hashlib.sha256(r["group"].encode()).hexdigest()[:8], 16) % 2 == 0]
    tune = [r for r in validation if r not in cal]
    hold = [r for r in rows if r["split"] == "holdout"]
    if any(sum(r["value"] == c for r in cal) < 3 or sum(r["value"] == c for r in tune) < 3 for c in classes):
        raise ValueError("Insufficient separate calibration/threshold groups")
    if not all(r["id"] in baseline["predictions"] for r in hold):
        raise ValueError("Missing paired Qwen holdout predictions")
    scaler = StandardScaler().fit(matrix(train))
    x = scaler.transform(matrix(train))
    y = np.asarray([r["value"] for r in train])

    def metrics(items, values, failures=0, contradictions=0, unsupported=0, ms=0):
        actual = [r["value"] for r in items]
        pred = ["unknown" if v in UNKNOWN or v is None else v for v in values]
        answered = [i for i, v in enumerate(pred) if v != "unknown"]
        precision, recall, f1, support = precision_recall_fscore_support(actual, pred, labels=classes, zero_division=0)
        correct = sum(actual[i] == pred[i] for i in answered)
        n = len(items)
        return {"n": n, "correct": correct, "incorrect": len(answered)-correct,
                "unknown": n-len(answered), "precision": correct/len(answered) if answered else None,
                "recall": float(np.mean(recall)), "macroF1": float(np.mean(f1)),
                "coverage": len(answered)/n if n else 0, "abstention": 1-len(answered)/n if n else 1,
                "contradictions": contradictions, "unsupported": unsupported,
                "inferenceFailures": failures, "inferenceMs": ms,
                "perClass": {c: {"precision": float(precision[i]), "recall": float(recall[i]), "f1": float(f1[i]), "support": int(support[i])} for i, c in enumerate(classes)}}

    args.output.mkdir(parents=True, exist_ok=False)
    results = []
    models = [("logistic-regression", LogisticRegression(class_weight="balanced", max_iter=1500, random_state=42)),
              ("linear-svm", LinearSVC(class_weight="balanced", random_state=42)),
              ("small-mlp", MLPClassifier(hidden_layer_sizes=(32,), max_iter=300, random_state=42, early_stopping=False))]
    for name, model in models:
        start = time.perf_counter()
        if name == "small-mlp":
            rng = np.random.default_rng(42)
            counts = [sum(y == c) for c in classes]
            indices = np.concatenate([rng.choice(np.where(y == c)[0], max(counts), replace=True) for c in classes])
            model.fit(x[indices], y[indices])
        else:
            model.fit(x, y)
        train_seconds = time.perf_counter()-start

        def scores(items):
            z = scaler.transform(matrix(items))
            if name == "small-mlp":
                return np.log(np.clip(model.predict_proba(z), 1e-8, 1))
            z = model.decision_function(z)
            return z.reshape(-1, 1) if z.ndim == 1 else z

        positive_cal = [r for r in cal if r["value"] not in UNKNOWN]
        calibrator = LogisticRegression(max_iter=1000, random_state=42).fit(scores(positive_cal), [r["value"] for r in positive_cal])
        def predict(items, threshold):
            probabilities = calibrator.predict_proba(scores(items))
            return [str(calibrator.classes_[int(np.argmax(v))]) if max(v) >= threshold else "unknown" for v in probabilities]

        threshold = 1.01  # Explicit all-abstain when no validation operating point qualifies.
        best_coverage = -1
        for t in np.arange(.5, 1.001, .01):
            m = metrics(tune, predict(tune, float(t)))
            if m["precision"] is not None and m["precision"] >= .9 and m["n"]*m["coverage"] >= 20 and m["coverage"] > best_coverage:
                threshold, best_coverage = float(t), m["coverage"]
        validation_metrics = metrics(tune, predict(tune, threshold))
        start = time.perf_counter()
        values = predict(hold, threshold)
        inference_ms = (time.perf_counter()-start)*1000/len(hold)
        q = [baseline["predictions"][r["id"]] for r in hold]
        qvalues = [v["value"] for v in q]
        combined = ["unknown" if s not in UNKNOWN and b not in UNKNOWN and b is not None and s != b else s if s not in UNKNOWN else b for s, b in zip(values, qvalues)]
        reports = {"specialist": metrics(hold, values, ms=inference_ms),
                   "qwen": metrics(hold, qvalues, sum(v["status"] == "inference_failure" for v in q), sum(v["status"] == "contradiction" for v in q), sum(v["status"] == "unsupported" for v in q)),
                   "combined": metrics(hold, combined, contradictions=sum(s not in UNKNOWN and b not in UNKNOWN and b is not None and s != b for s, b in zip(values, qvalues)))}
        for system, predicted in (("specialist", values), ("qwen", qvalues), ("combined", combined)):
            reports[system]["conditions"] = {}
            for condition in sorted({c for r in hold for c in r["conditions"]}):
                ids = [i for i, r in enumerate(hold) if condition in r["conditions"]]
                reports[system]["conditions"][condition] = metrics([hold[i] for i in ids], [predicted[i] for i in ids])
        artifact = {"classifier": name, "classes": model.classes_.tolist(), "mean": scaler.mean_.tolist(), "scale": scaler.scale_.tolist(),
                    "weights": [w.tolist() for w in model.coefs_] if name == "small-mlp" else model.coef_.tolist(),
                    "bias": [b.tolist() for b in model.intercepts_] if name == "small-mlp" else model.intercept_.tolist(),
                    "calibration": {"classes": calibrator.classes_.tolist(), "weights": calibrator.coef_.tolist(), "bias": calibrator.intercept_.tolist()}, "threshold": threshold}
        artifact_path = args.output/(name+".json")
        write_once(artifact_path, artifact)
        result = {"modelId": "threadflo.dino-"+args.attribute, "version": dataset["version"]+"-"+name,
                  "datasetVersion": dataset["version"], "datasetChecksum": dataset["checksum"], "classifier": name,
                  "attribute": args.attribute, "status": "candidate", "threshold": threshold,
                  "calibrationVersion": "platt-disjoint-validation-v1", "validation": validation_metrics,
                  "heldout": reports, "artifactChecksum": hashlib.sha256(artifact_path.read_bytes()).hexdigest(),
                  "bytes": artifact_path.stat().st_size, "commit": subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip(),
                  "compute": {"provider": "local", "GPU": None, "trainingSeconds": train_seconds, "cloudCost": 0},
                  "trainedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "leakageChecked": True}
        results.append(result)
        write_once(args.output/(name+"-result.json"), result)
    # Selection uses ONLY validation. Holdout is for final reporting, not threshold/model search.
    selected = max(results, key=lambda r: r["validation"]["macroF1"])
    write_once(args.output/"experiment.json", {"results": results, "validationSelected": selected["version"], "autoPromoted": False})
    print("Experiment saved. No production model changed.")


if __name__ == "__main__":
    main()

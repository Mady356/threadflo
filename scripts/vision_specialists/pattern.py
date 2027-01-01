"""Multi-label pattern head over one frozen feature space. Unknown labels are masked."""

from pathlib import Path

import numpy as np

from scripts.vision_specialists import PATTERN_HEAD_VERSION
from scripts.vision_specialists.common import PATTERN_LABELS, ratio, write_json


def _sigmoid(value: np.ndarray) -> np.ndarray:
    return 1 / (1 + np.exp(-np.clip(value, -30, 30)))


def _fit_binary(x: np.ndarray, y: np.ndarray, kind: str):
    if kind == "mlp":
        from sklearn.neural_network import MLPClassifier
        model = MLPClassifier(hidden_layer_sizes=(8,), max_iter=200, random_state=18)
        model.fit(x, y)
        return model.coefs_[0], model.intercepts_[0], model
    from sklearn.linear_model import LogisticRegression
    model = LogisticRegression(max_iter=300, random_state=18)
    model.fit(x, y)
    return model.coef_.ravel(), model.intercept_.ravel(), model


def _score(model, x: np.ndarray, kind: str) -> np.ndarray:
    if kind == "mlp":
        return model.predict_proba(x)[:, 1]
    return _sigmoid(x @ model.coef_.ravel() + model.intercept_.ravel())


def _threshold(scores: np.ndarray, truth: np.ndarray) -> float | None:
    if truth.sum() < 2 or (1 - truth).sum() < 2:
        return None
    best, chosen = -1.0, None
    for threshold in np.linspace(0.2, 0.8, 7):
        predicted = scores >= threshold
        tp = int((predicted & (truth == 1)).sum())
        fp = int((predicted & (truth == 0)).sum())
        fn = int((~predicted & (truth == 1)).sum())
        precision = tp / (tp + fp) if tp + fp else 0
        recall = tp / (tp + fn) if tp + fn else 0
        f1 = 0 if precision + recall == 0 else 2 * precision * recall / (precision + recall)
        if f1 > best:
            best, chosen = f1, float(threshold)
    return chosen


def train_head(examples: list[dict], features: dict[str, list[float]], out: Path, kind: str = "linear", feature_recipe: str = "render-statistic-v1") -> dict:
    by_id = {example["id"]: example for example in examples}
    usable = [example_id for example_id, vector in features.items() if vector and by_id.get(example_id, {}).get("pattern")]
    classes = {}
    for label in PATTERN_LABELS:
        rows = []
        for example_id in usable:
            state = by_id[example_id]["pattern"].get(label, "unknown")
            if state in {"unknown", "not_applicable"}:
                continue
            rows.append((by_id[example_id], features[example_id], 1 if state == "positive" else 0))
        train = [row for row in rows if row[0]["split"] == "train"]
        development = [row for row in rows if row[0]["split"] == "development"]
        groups_pos = {row[0]["group"] for row in train if row[2] == 1}
        groups_neg = {row[0]["group"] for row in train if row[2] == 0}
        if len(groups_pos) < 2 or len(groups_neg) < 2:
            classes[label] = {"status": "NOT_RUN", "reason": "Fewer than two independent positive and negative training groups.",
                              "support": {"positiveGroups": len(groups_pos), "negativeGroups": len(groups_neg)}}
            continue
        x = np.asarray([row[1] for row in train], float)
        y = np.asarray([row[2] for row in train])
        coef, intercept, model = _fit_binary(x, y, kind)
        dev_x = np.asarray([row[1] for row in development], float) if development else np.empty((0, x.shape[1]))
        dev_scores = _score(model, dev_x, kind) if len(development) else np.asarray([])
        threshold = _threshold(dev_scores, np.asarray([row[2] for row in development])) if len(development) else None
        classes[label] = {
            "status": "trained", "threshold": threshold, "automaticAccept": False,
            "support": {"train": len(train), "positiveGroups": len(groups_pos), "negativeGroups": len(groups_neg), "development": len(development)},
            "coef": coef.tolist() if kind == "linear" else None,
            "intercept": float(np.ravel(intercept)[0]) if kind == "linear" else None,
            "modelPath": str(out / f"mlp-{label}.joblib") if kind == "mlp" else None,
        }
        if kind == "mlp":
            import joblib
            joblib.dump(model, out / f"mlp-{label}.joblib")
    artifact = {"version": PATTERN_HEAD_VERSION, "kind": kind, "featureRecipe": feature_recipe, "purpose": "research",
                "productionEligible": False, "classes": {label: {key: value for key, value in spec.items() if key != "model"} for label, spec in classes.items()}}
    write_json(out / f"{kind}.json", artifact)
    return artifact


def predict(examples: list[dict], features: dict[str, list[float]], artifact: dict) -> list[dict]:
    rows = []
    for example in examples:
        vector = features.get(example["id"])
        attributes = {}
        for label, spec in artifact["classes"].items():
            truth = example.get("pattern", {}).get(label, "unknown")
            if spec["status"] != "trained" or not vector:
                attributes[label] = {"outcome": "not_evaluated", "truth": truth, "prediction": "abstain", "score": None}
                continue
            if spec.get("coef") is not None:
                score = float(_sigmoid(np.dot(spec["coef"], vector) + spec["intercept"]))
            elif spec.get("modelPath"):
                import joblib
                score = float(joblib.load(spec["modelPath"]).predict_proba(np.asarray(vector, float).reshape(1, -1))[0, 1])
            else:
                attributes[label] = {"outcome": "not_evaluated", "truth": truth, "prediction": "abstain", "score": None}
                continue
            if spec["threshold"] is None or truth in {"unknown", "not_applicable"}:
                prediction = "abstain"
                outcome = "insufficient_evidence" if spec["threshold"] is None else "not_evaluated"
            else:
                prediction = "positive" if score >= spec["threshold"] else "negative"
                outcome = "proposed"
            attributes[label] = {"outcome": outcome, "truth": truth, "prediction": prediction, "score": score,
                                 "accepted": False, "threshold": spec["threshold"], "limitations": ["research head", "not a production promotion"]}
        rows.append({"id": example["id"], "split": example["split"], "group": example["group"], "population": example["source"]["dataset"], "attributes": attributes})
    return rows

"""Crop retrieval. Rank 1 is not a match."""

import numpy as np

from scripts.vision_specialists.common import ratio


def rank_gallery(query: dict, gallery: list[dict], k: int = 5) -> dict:
    scored = []
    for item in gallery:
        if item["imageSha256"] == query["imageSha256"] or item["vector"] is None or query["vector"] is None:
            continue
        scored.append({"id": item["id"], "structureId": item["structureId"], "score": float(np.dot(query["vector"], item["vector"]))})
    scored.sort(key=lambda item: (-item["score"], item["id"]))
    return {"ranked": scored[:k], "accepted": False, "outcome": "proposed" if scored else "insufficient_evidence"}


def evaluate_synthetic(examples: list[dict], features: dict[str, list[float]]) -> dict:
    pool = []
    for example in examples:
        motif = example.get("motif") or {}
        if example["source"]["dataset"] != "synthetic" or not motif.get("structureId"):
            continue
        pool.append({"id": example["id"], "split": example["split"], "group": example["group"], "structureId": motif["structureId"],
                     "imageSha256": example["source"]["imageSha256"], "vector": features.get(example["id"])})
    queries = [item for item in pool if item["split"] == "test"]
    gallery = [item for item in pool if item["split"] == "test"]
    hits1 = hits5 = false_top = answered = 0
    for query in queries:
        result = rank_gallery(query, gallery)
        if not result["ranked"]:
            continue
        answered += 1
        ids = [item["structureId"] for item in result["ranked"]]
        hits1 += ids[0] == query["structureId"]
        hits5 += query["structureId"] in ids
        false_top += ids[0] != query["structureId"]
        if result["accepted"]:
            raise ValueError("Retrieval rank is not an acceptance")
    return {"population": "synthetic_held_out_prototypes", "recallAt1": ratio(hits1, answered), "recallAt5": ratio(hits5, answered),
            "falseTop1": ratio(false_top, answered), "accepted": 0, "reviewedPairs": {"status": "NOT_EVALUATED", "reason": "No independently reviewed motif pairs were supplied."}}

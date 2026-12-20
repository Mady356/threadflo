"""Verify the frozen source cohort and request bytes without inference or labels."""
import argparse
import hashlib
import json
from pathlib import Path


def sha(data):
    return hashlib.sha256(data).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    source, output = args.source, args.output
    protocol = json.loads((output / "protocol.json").read_text())
    files = {"protocol": "results/protocol.json", "rankings": "results/ranked-results.json",
             "anonymousReview": "results/blind-review/review.html", "anonymousPacketZip": "results/blind-review-packet.zip"}
    artifact_hashes = {}
    for key, file in files.items():
        artifact_hashes[file] = sha((source / file).read_bytes())
        assert artifact_hashes[file] == protocol["sourceArtifacts"][key], file
    original = json.loads((source / files["protocol"]).read_text())
    original_hash = original.pop("protocol_sha256")
    assert sha(json.dumps(original, sort_keys=True, separators=(",", ":")).encode()) == original_hash == protocol["sourceProtocol"]
    assert original["base_sha"] == protocol["sourceBase"]
    assert len(original["gallery_ids"]) == 31
    images = json.loads((source / "pack/manifest.json").read_text())
    for image in images:
        assert sha((source / "pack" / image["file"]).read_bytes()) == image["sha256"]
    ranks = json.loads((source / files["rankings"]).read_text())
    for query in ("C18", "C08", "C29"):
        top = next(r["top5"] for r in ranks if r["query"] == query and r["method"] == "fingerprint_whole")
        tasks = [t for t in protocol["tasks"] if t.get("query") == query]
        assert [(r["id"], r["score"]) for r in top] == [(t["candidate"], t["dinoScore"]) for t in tasks]
    for task in protocol["tasks"]:
        for side in ("left", "right"):
            image = task[side]
            assert sha(Path(image["file"]).read_bytes()) == image["sha256"]
            assert sha((output / image["preparedFile"]).read_bytes()) == image["preparedSha256"]
        request = (output / task["requestFile"]).read_bytes()
        assert sha(request) == task["requestSha256"]
        body = json.loads(request)
        assert body["questions"] == protocol["questions"] and len(body["assets"]) == 2
    report = {"source_base": protocol["sourceBase"], "source_protocol": protocol["sourceProtocol"],
              "verifier_protocol": protocol["hash"], "gallery_ids_unchanged": original["gallery_ids"],
              "source_images_verified": len(images), "comparisons_verified": len(protocol["tasks"]),
              "artifact_hashes_unchanged": artifact_hashes, "exact_dino_scores_and_candidate_order_unchanged": True,
              "prepared_image_hashes_verified": True, "source_bytes_modified": False}
    (output / "preservation.json").write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps({"gallery": 31, "source_images": len(images), "comparisons": 27, "preserved": True}))


if __name__ == "__main__":
    main()

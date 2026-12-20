"""Bounded public source verification, separate from inference."""
import argparse
import hashlib
import json
import time
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urlparse
from PIL import Image, ImageOps

def sha(data):
    return hashlib.sha256(data).hexdigest()

def verify(pack):
    records = json.loads((pack / "manifest.json").read_text())
    for row in records:
        path = (pack / row["file"]).resolve()
        if pack.resolve() not in path.parents:
            raise ValueError("Source path escapes pack")
        if sha(path.read_bytes()) != row["sha256"]:
            raise ValueError(f"Pack hash mismatch {row['id']}")
        with Image.open(path) as image:
            image.load()
            if list(ImageOps.exif_transpose(image).size) != row["size"]:
                raise ValueError("Upright dimensions differ")
    return records

def download_originals(pack, output):
    output.mkdir(parents=True, exist_ok=True)
    def fetch(row):
        path = output / (row["id"] + ".source")
        url = row["original_url"]
        parsed = urlparse(url)
        if parsed.scheme != "https" or parsed.hostname != "upload.wikimedia.org":
            raise ValueError("Only supplied Wikimedia image URLs allowed")
        result = {"id": row["id"], "url": url, "supplied_resolution": row["source_resolution"]}
        try:
            if not path.exists():
                partial = path.with_suffix(".part")
                subprocess.run(["curl", "--fail", "--silent", "--show-error", "--proto", "=https",
                                "--max-time", "45", "--retry", "2", "--retry-delay", "2", "--max-filesize", "50000000", "--output", str(partial), url],
                               check=True, capture_output=True, timeout=50)
                partial.rename(path)
            data = path.read_bytes()
            with Image.open(path) as image:
                image.load()
                size = list(ImageOps.exif_transpose(image).size)
            result.update(status="verified", sha256=sha(data), size=size, bytes=len(data),
                          equals_supplied_download=sha(data) == row["downloaded_source_sha256"])
            if row["source_resolution"] == "original" and not result["equals_supplied_download"]:
                result["status"] = "source_changed"
        except Exception as error:
            result.update(status="unavailable", error=f"{type(error).__name__}: {error}", detail=getattr(error,"stderr",b"").decode(errors="replace")[-500:])
        return result
    started = time.perf_counter()
    with ThreadPoolExecutor(max_workers=2) as executor:
        rows = list(executor.map(fetch, verify(pack)))
    payload = {"rows": rows, "wall_seconds": time.perf_counter() - started}
    (output / "audit.json").write_text(json.dumps(payload, indent=2))
    return payload

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("pack", type=Path)
    parser.add_argument("--originals", type=Path)
    args = parser.parse_args()
    records = verify(args.pack)
    if args.originals:
        result = download_originals(args.pack, args.originals)
        print(json.dumps({"verified": sum(r["status"] == "verified" for r in result["rows"]),
                          "unavailable": [r["id"] for r in result["rows"] if r["status"] != "verified"]}))
    else:
        print(f"Verified {len(records)} packaged images")

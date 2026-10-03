#!/usr/bin/env python3
"""Download Qwen2-VL-2B-Instruct into models/semantic. Does not run during a web request."""
from pathlib import Path

def main():
    from huggingface_hub import snapshot_download
    target = Path(__file__).resolve().parents[1] / "models" / "semantic" / "qwen2-vl-2b"
    target.mkdir(parents=True, exist_ok=True)
    snapshot_download("Qwen/Qwen2-VL-2B-Instruct", revision='895c3a49bc3fa70a340399125c650a463535e71c', local_dir=str(target))
    print(target)

if __name__ == "__main__":
    main()

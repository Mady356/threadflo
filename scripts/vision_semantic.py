#!/usr/bin/env python3
"""Open-weight garment attributes. Missing weights return unavailable. They do not invent a label."""
import json
import sys
import time
from vision_device import selected_device
from pathlib import Path
from functools import lru_cache

@lru_cache(maxsize=1)
def load_model(device):
    import torch
    from transformers import AutoProcessor, Qwen2VLForConditionalGeneration
    processor = AutoProcessor.from_pretrained(LOCAL, local_files_only=True, min_pixels=256 * 28 * 28, max_pixels=512 * 28 * 28)
    model = Qwen2VLForConditionalGeneration.from_pretrained(LOCAL, local_files_only=True, torch_dtype=torch.float16 if device in ('mps','cuda') else torch.float32)
    model.to(device)
    model.eval()
    return processor, model

MODEL_ID = "Qwen/Qwen2-VL-2B-Instruct"
MODEL_VERSION = "qwen2-vl-2b-instruct"
LOCAL = Path(__file__).resolve().parents[1] / "models" / "semantic" / "qwen2-vl-2b"
VOCAB = {
    "category": ["Kurta", "Saree", "Dupatta", "Lehenga", "Blouse", "Fabric", "Other"],
    "dominant_color": ["Olive green", "Green", "Blue", "Red", "Gold", "Ivory", "Black", "White", "Brown", "Grey", "Other"],
    "secondary_color": ["Olive green", "Green", "Blue", "Red", "Gold", "Ivory", "Black", "White", "Brown", "Grey", "Other"],
    "neckline": ["Stand collar", "Shirt collar", "Round neck", "V-neck", "Boat neck", "Other"],
    "sleeve_type": ["Set-in", "Raglan", "Sleeveless", "Other"],
    "sleeve_length": ["Full", "Three-quarter", "Half", "Short", "Sleeveless"],
    "decorative_style": ["Plain", "Printed", "Embroidered", "Woven pattern", "Other"],
    "border": ["None visible", "Along the lower edge", "Along the edges"],
    "motif_category": ["Floral", "Geometric", "Paisley", "Figurative", "None visible"],
}


def emit(payload):
    print(json.dumps(payload), flush=True)


def unavailable(error):
    emit({"status": "unavailable", "modelId": MODEL_ID, "modelVersion": MODEL_VERSION, "license": "Apache-2.0", "device": None, "initMs": None, "inferMs": None, "error": error, "proposals": []})


def main():
    if len(sys.argv) < 2:
        unavailable("No image path")
        return 0
    if not LOCAL.exists():
        unavailable("Qwen2-VL-2B weights are not installed. Run scripts/download_semantic_model.py. No attribute was guessed.")
        return 0
    try:
        import torch
        from PIL import Image
        from transformers import AutoProcessor, Qwen2VLForConditionalGeneration
    except Exception as exc:
        unavailable(f"Semantic runtime is not installed: {exc.__class__.__name__}")
        return 0
    try:
        device = selected_device(torch)
    except RuntimeError as exc:
        unavailable(str(exc))
        return 0
    started = time.perf_counter()
    try:
        processor, model = load_model(device)
    except Exception as exc:
        unavailable(str(exc)[:400])
        return 0
    init_ms = round((time.perf_counter() - started) * 1000, 1)
    prompt = (
        "Return one JSON object only. Key proposals is a list. Each item is {\"attribute\",\"value\",\"confidence\"}. "
        "Allowed attributes and values: "
        + json.dumps(VOCAB)
        + ". confidence is a number from 0 to 1 or null. If the photo does not show an attribute, set value to null. Do not add fabric, size, or stitching method."
    )
    image = Image.open(sys.argv[1]).convert("RGB")
    messages = [{"role": "user", "content": [{"type": "image"}, {"type": "text", "text": prompt}]}]
    text = processor.apply_chat_template(messages, add_generation_prompt=True)
    inputs = processor(text=[text], images=[image], padding=True, return_tensors="pt")
    inputs = {key: value.to(device) if hasattr(value, "to") else value for key, value in inputs.items()}
    infer_started = time.perf_counter()
    with torch.no_grad():
        output = model.generate(**inputs, max_new_tokens=280, do_sample=False)
    trimmed = output[:, inputs["input_ids"].shape[-1]:]
    decoded = processor.batch_decode(trimmed, skip_special_tokens=True)[0]
    infer_ms = round((time.perf_counter() - infer_started) * 1000, 1)
    start = decoded.find("{")
    end = decoded.rfind("}")
    excerpt = decoded.strip().replace("\n", " ")[:240]
    if start < 0 or end < start:
        emit({"status": "invalid", "modelId": MODEL_ID, "modelVersion": MODEL_VERSION, "license": "Apache-2.0", "device": device, "initMs": init_ms, "inferMs": infer_ms, "error": f"Model did not return JSON: {excerpt}", "modelOutput": excerpt, "proposals": []})
        return 0
    try:
        parsed = json.loads(decoded[start:end + 1])
    except json.JSONDecodeError:
        emit({"status": "invalid", "modelId": MODEL_ID, "modelVersion": MODEL_VERSION, "license": "Apache-2.0", "device": device, "initMs": init_ms, "inferMs": infer_ms, "error": f"Model JSON could not be parsed: {excerpt}", "modelOutput": excerpt, "proposals": []})
        return 0
    raw_items = parsed.get("proposals") if isinstance(parsed, dict) else None
    if not isinstance(raw_items, list) and isinstance(parsed, dict):
        raw_items = [{"attribute": key, "value": value, "confidence": None} for key, value in parsed.items() if key in VOCAB]
    proposals = []
    for item in raw_items or []:
        if not isinstance(item, dict):
            continue
        attribute = item.get("attribute")
        if attribute not in VOCAB:
            continue
        value = item.get("value")
        if value not in VOCAB[attribute]:
            value = None
        confidence = item.get("confidence")
        proposals.append({"attribute": attribute, "value": value, "confidence": confidence if isinstance(confidence, (int, float)) else None})
    if not any(item["value"] for item in proposals):
        emit({"status": "invalid", "modelId": MODEL_ID, "modelVersion": MODEL_VERSION, "license": "Apache-2.0", "device": device, "initMs": init_ms, "inferMs": infer_ms, "error": f"No vocabulary attribute was returned: {excerpt}", "modelOutput": excerpt, "proposals": []})
        return 0
    emit({"status": "ready", "modelId": MODEL_ID, "modelVersion": MODEL_VERSION, "license": "Apache-2.0", "device": device, "initMs": init_ms, "inferMs": infer_ms, "error": None, "modelOutput": excerpt, "proposals": proposals})
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

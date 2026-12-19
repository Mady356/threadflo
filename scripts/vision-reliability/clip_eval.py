"""Descriptive zero-shot artwork comparisons with locally cached OpenAI CLIP weights."""
import json, sys, time
from pathlib import Path

import open_clip
import torch
from PIL import Image, ImageOps

source, out, weights = map(Path, sys.argv[1:4])
torch.set_num_threads(4)
start = time.perf_counter()
model, _, preprocess = open_clip.create_model_and_transforms("ViT-B-32", pretrained=str(weights))
model.eval()
tokenizer = open_clip.get_tokenizer("ViT-B-32")
descriptors = {
    "wordmark": "a visible word or phrase used as decoration",
    "letter": "a standalone letter or monogram separate from a word",
    "emblem": "a recognizable symbol or insignia",
    "illustration": "a drawn scene or object",
    "photograph_print": "a printed photographic image with tonal detail",
    "abstract": "a nonrepresentational abstract graphic",
    "character": "a recognizable depicted character",
    "number": "a standalone numeral design",
    "badge": "a visually bounded badge-like design",
    "other": "a visible graphic outside common artwork categories",
}
prompts = [prompt for desc in descriptors.values() for prompt in (
    f"a close photo of a cap decorated with {desc}",
    f"a photo of a cap with no decoration resembling {desc}",
)]
roster = json.loads((out/"question-study.json").read_text())["sample"]
products = {p["id"]: p for p in json.loads((source/"products.prepared.json").read_text())}
with torch.inference_mode():
    encoded = torch.nn.functional.normalize(model.encode_text(tokenizer(prompts)), dim=-1)
    load_ms = 1000*(time.perf_counter()-start)
    rows=[]
    for row in roster:
        started=time.perf_counter()
        f=products[row["id"]]["photos"][0]
        image=preprocess(ImageOps.exif_transpose(Image.open(source/f["file"])).convert("RGB"))
        vector=torch.nn.functional.normalize(model.encode_image(image.unsqueeze(0)),dim=-1)
        scores=(vector @ encoded.T).reshape(-1,2)
        margins=(scores[:,0]-scores[:,1]).tolist()
        rows.append({"product":row["id"],"labels":[k for k,m in zip(descriptors,margins) if m>0],
                     "margins":dict(zip(descriptors,margins)),"ms":1000*(time.perf_counter()-started)})
(out/"clip.json").write_text(json.dumps(rows,indent=2))
(out/"clip-protocol.json").write_text(json.dumps({"model":"OpenAI CLIP ViT-B/32","initializationMs":load_ms,
    "weightsFile":weights.name,"prompts":prompts,"rule":"Positive cosine must exceed its paired negative cosine, with no label cap or tuned threshold."},indent=2))

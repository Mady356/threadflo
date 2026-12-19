"""CPU Qwen and frozen DINO nearest-neighbour comparison, using the same photos."""
import json, sys, time
from pathlib import Path
import numpy as np
import torch
from PIL import Image, ImageOps
from transformers import AutoProcessor, Qwen2VLForConditionalGeneration

source, out, weights = map(Path, sys.argv[1:4])
read = lambda path: json.loads(path.read_text())
sample = read(out / "question-study.json")["sample"]
products = {p["id"]: p for p in read(source / "products.prepared.json")}
field = "cap.decoration.type"
mapping = read(source / "reviewer-mapping.private.json")
new_mapping = read(source / "heldout-review-mapping.private.json")
reviews = {}
for reviewer in ("a", "b"):
    for split in ("reviewer", "heldout"):
        packet = source / "independent-reviews" / f"{split}-{reviewer}"
        index = next(f["index"] for f in read(packet / "packet.json")["fields"] if f["id"] == field)
        ids = ({m["id"]: m for m in mapping if m["reviewer"] == reviewer}
               if split == "reviewer" else new_mapping[reviewer])
        for review in read(packet / "labels.json")["reviews"]:
            reviews.setdefault(ids[review["id"]]["sha256"], {})[reviewer] = (
                review["statuses"][index], review["values"][index])
def reference(sha):
    pair = reviews.get(sha, {})
    a, b = pair.get("a", ("U",None)), pair.get("b", ("U",None))
    if a[0] == b[0] == "V" and isinstance(a[1],list) and sorted(a[1]) == sorted(b[1]):
        return sorted(a[1])
    return None

sample_ids = {r["id"] for r in sample}
vectors = {}
for p in products.values():
    sha = p["photos"][0]["sha256"]
    vectors[p["id"]] = np.array(read(source/"specialists"/f"{sha}.json")["dino"]["embeddings"][0]["vector"])
library = {p["id"]: reference(p["photos"][0]["sha256"]) for p in products.values() if p["id"] not in sample_ids}
library = {k:v for k,v in library.items() if v is not None}
def dot(a,b):
    return float(np.dot(a,b)/(np.linalg.norm(a)*np.linalg.norm(b)))
dino=[]
for row in sample:
    start=time.perf_counter()
    nearest = max(library, key=lambda p: dot(vectors[p], vectors[row["id"]]))
    similarity=dot(vectors[nearest], vectors[row["id"]])
    dino.append({"product":row["id"],"labels":library[nearest] if similarity>=.65 else [],"source":nearest,"cosine":similarity,"ms":1000*(time.perf_counter()-start)})
(out/"dino.json").write_text(json.dumps(dino,indent=2))
taxonomy=read(Path(__file__).resolve().parents[2]/"lib/vision/category/taxonomies/cap.v1.1.json")
attribute=next(a for a in taxonomy["attributes"] if a["id"]==field)
torch.set_num_threads(4)
start=time.perf_counter()
processor = AutoProcessor.from_pretrained(weights,local_files_only=True,min_pixels=128*28*28,max_pixels=256*28*28)
model=Qwen2VLForConditionalGeneration.from_pretrained(weights,local_files_only=True,dtype=torch.float32).eval()
init=(time.perf_counter()-start)*1000
forms=attribute["permitted_values"]
results=[]
for row in sample:
    start=time.perf_counter()
    image=ImageOps.exif_transpose(Image.open(source/products[row["id"]]["photos"][0]["file"])).convert("RGB")
    prompt=f'{attribute["definition"]} {attribute["classification_criteria"]} Inspect the decoration on the most prominent cap only. Ignore the wearer, background and bill stickers. Include independently supported forms and omit uncertain ones. Return a JSON array containing zero or more of these strings: {json.dumps(forms)}. If hidden, uncertain or plain, return [].'
    message=[{"role":"user","content":[{"type":"image"},{"type":"text","text":prompt}]}]
    formatted=processor.apply_chat_template(message,add_generation_prompt=True)
    inp=processor(text=[formatted],images=[image],return_tensors="pt")
    with torch.inference_mode():
        tokens=model.generate(**inp,max_new_tokens=70,do_sample=False)
    raw=processor.batch_decode(tokens[:,inp["input_ids"].shape[-1]:],skip_special_tokens=True)[0]
    try:
        values=json.loads(raw[raw.index("["):raw.rindex("]")+1])
        assert isinstance(values,list) and all(isinstance(v,str) and v in forms for v in values)
        status="completed"
        values=sorted(set(values))
    except (AssertionError, ValueError):
        status="invalid_output"
        values=[]
    results.append({"product":row["id"],"labels":values,"raw":raw,"status":status,"ms":1000*(time.perf_counter()-start),"initMs":init})
    (out/"qwen.json").write_text(json.dumps(results,indent=2))
    print(row["id"],status,flush=True)

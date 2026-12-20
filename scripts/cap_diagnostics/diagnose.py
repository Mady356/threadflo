"""Apply the existing V6 repeat search and gate to frozen automatic crops."""
import json
from .protocol import check_protocol
from .experiment import save
from scripts.vision_benchmark.motif_v6 import repeats
from scripts.vision_benchmark.motif_quality import quality
from scripts.vision_benchmark.candidates.grounded import mask_array
from PIL import Image
import numpy as np

def diagnose(output):
    plan=json.loads((output/"protocol.json").read_text())
    check_protocol(plan)
    index=json.loads((output/"features-index.json").read_text())
    rows=[]
    for iid,ref in index.items():
        folder=output/"cache"/ref["cache_key"]
        features=json.loads((folder/"features.json").read_text())
        image=Image.open(folder/"input.png").convert("RGB")
        regions=features["fingerprint"]["regions"]
        masks=[mask_array(region["mask"],image.size) for region in regions]
        for candidate in features["automatic"]:
            box=candidate["bbox"]
            parent=max(masks,key=lambda mask:mask[box[1]:box[3],box[0]:box[2]].mean())
            excluded=np.zeros_like(parent)
            sightings=repeats(image,box,parent,excluded)
            gate=quality(image,box,parent,excluded,sightings)
            rows.append({"id":iid,"crop":candidate["id"],"bbox":box,"quality":gate,
                         "occurrences":sightings,"evaluation_coordinate_space":"512px analysis copy",
                         "full_original_native_detail_evaluated":False})
    save(output/"v6-gate-diagnostics.json",rows)
    print("V6 diagnostics",len(rows),"crops",sum(r["quality"]["status"]=="SEARCHABLE_UNVERIFIED_CANDIDATE" for r in rows),"gate passes")

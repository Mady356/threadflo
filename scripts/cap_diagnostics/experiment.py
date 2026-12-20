"""Pixel-only adapters around the existing pinned SAM/DINO/fingerprint implementations."""
import json
import platform
import resource
import subprocess
import sys
import time
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageOps
from .protocol import check_protocol, canonical_hash, pixels, native_box
from .sources import verify, sha
from scripts.vision_benchmark import fingerprint as fp
from scripts.vision_benchmark.fingerprint_features import proposals, descriptors, shape_view
from scripts.vision_benchmark.fingerprint_search import compare, rank_value, set_similarity, cosine
from scripts.vision_benchmark.candidates.surface_rules import dense_dino
from scripts.vision_benchmark.motif_quality import quality as crop_quality
from scripts.vision_benchmark.design_benchmark import embedding_batch
sys.path.insert(0,str(Path(__file__).parents[1]))
from scripts.vision_pretrained import run_sam, DINO_CHECKPOINT_SHA256, CHECKPOINT_SHA256

def save(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, indent=2, allow_nan=False))

def code_hash():
    paths = [Path(__file__), Path(__file__).with_name("protocol.py"),
             Path(fp.__file__), Path(fp.__file__).with_name("fingerprint_features.py"),
             Path(fp.__file__).with_name("fingerprint_search.py"),
             Path(fp.__file__).with_name("motif_quality.py"),
             Path(fp.__file__).parents[1]/"vision_pretrained.py"]
    return canonical_hash({str(p.relative_to(Path(__file__).parents[2])):sha(p.read_bytes()) for p in paths})

def analysis_image(image, maximum=512):
    image = Image.fromarray(np.asarray(image.convert("RGB")).copy())
    image.thumbnail((maximum, maximum), Image.Resampling.LANCZOS)
    return image

def cheap(image):
    w,h=image.size
    center=image.crop((w//4,h//4,3*w//4,3*h//4))
    array=np.asarray(center.resize((96,96),Image.Resampling.BILINEAR),int)//32
    bins=array[:,:,0]*64+array[:,:,1]*8+array[:,:,2]
    histogram=np.sqrt(np.bincount(bins.ravel(),minlength=512)/(96*96))
    return {"palette":histogram.tolist(),"shape":descriptors(center)["edge_orientation_histogram"]}

def cheap_score(a,b):
    palette=float(np.dot(a["palette"],b["palette"]))
    shape=1-float(np.abs(np.asarray(a["shape"])-b["shape"]).sum())/2
    return .75*palette+.25*shape

def mask_from_sam(payload, size):
    masks=[]
    for item in payload.get("masks",[]):
        if not item.get("valid"):
            continue
        mask=np.zeros((size[1],size[0]),bool)
        for y,x,X in item["runs"]:
            mask[int(y),int(x):int(X)+1]=True
        masks.append(mask)
    return masks

def crop_embeddings(image, boxes, output, prefix):
    crops=[]
    for i,box in enumerate(boxes):
        crop=image.crop(box)
        crop.save(output/f"{prefix}-{i}.png")
        shape_view(crop).save(output/f"{prefix}-{i}-gray.png")
        crops.extend([crop,shape_view(crop)])
    vectors=[]
    timings=[]
    for start in range(0,len(crops),16):
        features,timing=embedding_batch(crops[start:start+16])
        vectors.extend(features)
        timings.append(timing)
    return [{"id":f"{prefix}-{i}","bbox":box,
             "appearance_embedding":fp.embedding(vectors[2*i],"rgb-context-v1"),
             "structure_embedding":fp.embedding(vectors[2*i+1],"gray-autocontrast-context-v1"),
             "crop":f"{prefix}-{i}.png"} for i,box in enumerate(boxes)],timings

def extract(image, marked_boxes, output):
    """Inference sees no filenames, credits, source groups, labels or expected mates."""
    output.mkdir(parents=True,exist_ok=True)
    start=time.perf_counter()
    image=analysis_image(image)
    w,h=image.size
    prompt={"id":"region-0","sam":True,"dino":False,"label":None,"level":"whole",
            "box":{"x":w*.05,"y":h*.05,"width":w*.9,"height":h*.9}}
    sam_start=time.perf_counter()
    sam=run_sam(image,[prompt],None)
    sam_wall=(time.perf_counter()-sam_start)*1000
    masks=mask_from_sam(sam,image.size)
    excluded=np.zeros((h,w),bool)
    dense,dense_runtime=dense_dino(image)
    original=fp.extract(image,masks,excluded,dense,output)
    candidates=[]
    for mask in masks:
        for region in proposals(image,mask,excluded):
            candidate={**region,"quality_check":crop_quality(image,region["bbox"],mask,excluded,[])}
            candidates.append(candidate)
    # Same pixel rule for every image. V6 repeat gates remain visible, never relaxed for caps.
    candidates=sorted(candidates,key=lambda x:(-x["quality"],x["bbox"]))[:6]
    auto,auto_runtime=crop_embeddings(image,[c["bbox"] for c in candidates],output,"auto")
    for item,source in zip(auto,candidates):
        item["quality"]=source["quality_check"]
    manual,manual_runtime=crop_embeddings(image,[native_box(b,image.size) for b in marked_boxes],output,"marked")
    preview=image.copy()
    draw=ImageDraw.Draw(preview)
    for box in [item["bbox"] for item in auto]:
        draw.rectangle(box,outline="#f97316",width=2)
    preview.save(output/"automatic-overlay.png")
    return {"image_size":list(image.size),"cheap":cheap(image),"fingerprint":original,
            "automatic":auto,"marked":manual,
            "runtime":{"wall_ms":(time.perf_counter()-start)*1000,"sam_wall_ms":sam_wall,
                       "sam":{k:sam.get(k) for k in ("ok","device","initMs","inferMs","peakMemoryBytes","error")},
                       "dense":dense_runtime,"automatic_dino":auto_runtime,"marked_dino":manual_runtime},
            "original_detail_claim":False}

def rank(method, query, target):
    if method=="palette_shape":
        return cheap_score(query["cheap"],target["cheap"]),None
    if method.startswith("fingerprint"):
        evidence=compare({**query["fingerprint"],"feature_version":fp.VERSION},
                         {**target["fingerprint"],"feature_version":fp.VERSION})
        mode={"fingerprint_whole":None,"fingerprint_overall":"similar_overall_design",
              "fingerprint_repeat_structure":"color_independent_design"}[method]
        score=evidence["scores"]["whole_image_similarity"]["value"] if mode is None else rank_value(evidence,mode)
        return score,evidence
    key="structure_embedding" if method.endswith("gray") else "appearance_embedding"
    field="automatic" if method.startswith("automatic") else "marked"
    score,pairs,coverage=set_similarity(query[field],target[field],key)
    return score,{"pairs":pairs,"set_coverage":coverage}

def ranked_results(plan, features):
    results=[]
    lookup={r["id"]:r for r in plan["rows"]}
    for iid in plan["gallery_ids"]:
        row=lookup[iid]
        for method in plan["methods"]:
            timings=time.perf_counter()
            rankings=[]
            unavailable=[]
            query=features.get(iid)
            for target in row["pool"]:
                if query is None or features.get(target) is None:
                    unavailable.append({"id":target,"reason":"feature_extraction_unavailable"})
                    continue
                score,evidence=rank(method,query,features[target])
                if score is None:
                    unavailable.append({"id":target,"reason":"missing_comparable_region_or_feature"})
                    continue
                rankings.append({"id":target,"score":score,"evidence":evidence})
            rankings.sort(key=lambda x:(-x["score"],x["id"]))
            ranks={r["id"]:i+1 for i,r in enumerate(rankings)}
            results.append({"query":iid,"method":method,"candidate_pool_count":len(row["pool"]),
               "comparable_candidates":len(rankings),"status":"ranked_unverified" if rankings else "abstained",
               "skip_reason":None if rankings else "no_comparable_evidence",
               "top5":rankings[:5],"full_order":[r["id"] for r in rankings],"unavailable":unavailable,
               "appearance_mate_ranks":{mate:ranks.get(mate) for mate in row["appearance_mate_hypotheses"]},
               "decoration_mate_ranks":{mate:ranks.get(mate) for mate in row["decoration_mate_hypotheses"]},
               "visibility_context":row["visibility"],"ranking_ms":(time.perf_counter()-timings)*1000,
               "independent_human_labels":0})
    return results

def run(pack, output):
    import os
    import torch
    if os.environ.get("HF_HUB_OFFLINE")!="1" or os.environ.get("TRANSFORMERS_OFFLINE")!="1":
        raise ValueError("Explicit offline model flags required")
    plan=json.loads((output/"protocol.json").read_text())
    check_protocol(plan)
    records=verify(pack)
    sources={r["id"]:r for r in records}
    rows={r["id"]:r for r in plan["rows"]}
    code=code_hash()
    config={"code_sha256":code,"protocol_sha256":plan["protocol_sha256"],
            "dino_checkpoint":DINO_CHECKPOINT_SHA256,"sam_checkpoint":CHECKPOINT_SHA256,
            "torch":torch.__version__,"device":os.environ.get("THREADFLO_VISION_DEVICE","auto")}
    features={}
    attempts=[]
    for iid in plan["gallery_ids"]:
        source=sources[iid];row=rows[iid]
        key=canonical_hash({**config,"source":source["sha256"]})
        path=output/"cache"/key/"features.json"
        started=time.perf_counter()
        try:
            cached=path.exists()
            if cached:
                record=json.loads(path.read_text())
            else:
                record=extract(pixels(pack,source),[r["bbox_normalized_xyxy"] for r in row["marked_regions"]],path.parent)
                record.update(source_sha256=source["sha256"],cache_identity=config)
                save(path,record)
            features[iid]=record
            attempts.append({"id":iid,"status":"complete","cache_hit":cached,
                             "wall_ms":(time.perf_counter()-started)*1000,"cache_key":key})
        except Exception as error:
            attempts.append({"id":iid,"status":"failed","error":f"{type(error).__name__}: {error}",
                             "wall_ms":(time.perf_counter()-started)*1000})
        save(output/"attempts.json",attempts)
        print(f"{iid} {attempts[-1]['status']} cache={attempts[-1].get('cache_hit')}",flush=True)
    save(output/"features-index.json",{iid:{"cache_key":a["cache_key"]} for a in attempts if a["status"]=="complete" for iid in [a["id"]]})
    finish(pack,output)

def finish(pack, output):
    import torch
    plan=json.loads((output/"protocol.json").read_text())
    check_protocol(plan)
    sources={r["id"]:r for r in verify(pack)}
    index=json.loads((output/"features-index.json").read_text())
    features={}
    for iid,ref in index.items():
        record=json.loads((output/"cache"/ref["cache_key"]/"features.json").read_text())
        if record["source_sha256"]!=sources[iid]["sha256"] or record["cache_identity"]["protocol_sha256"]!=plan["protocol_sha256"]:
            raise ValueError("Cached source or frozen cohort changed")
        features[iid]=record
    rankings=ranked_results(plan,features)
    save(output/"ranked-results.json",rankings)
    scene=plan["scene_diagnostic"]
    source=sources[scene["parent"]]
    image=pixels(pack,source)
    target=output/"same-scene"
    target.mkdir(exist_ok=True)
    crops=[image.crop(native_box(box,image.size)) for box in scene["regions"]]
    vectors,_=embedding_batch([view for crop in crops for view in (crop,shape_view(crop))])
    for i,crop in enumerate(crops):
        crop.save(target/f"region-{i}.png")
    save(output/"same-scene.json",{"parent":scene["parent"],"regions":scene["regions"],
        "rgb_similarity":cosine(fp.embedding(vectors[0],"rgb-context-v1"),fp.embedding(vectors[2],"rgb-context-v1")),
        "gray_similarity":cosine(fp.embedding(vectors[1],"gray-autocontrast-context-v1"),fp.embedding(vectors[3],"gray-autocontrast-context-v1")),
        "independent_photo_metric":False,"commercial_colorway_verified":False})
    save(output/"environment.json",{"base_sha":plan["base_sha"],"ranking_code_sha256":code_hash(),
       "extraction_configs":list({canonical_hash(r["cache_identity"]):r["cache_identity"] for r in features.values()}.values()),
       "python":sys.version,"platform":platform.platform(),"torch":torch.__version__,
       "numpy":np.__version__,"images_completed":len(features),
       "inference_provider_calls":0,"model_training":False,"hosted_writes":False,
       "process_peak_rss_bytes":resource.getrusage(resource.RUSAGE_SELF).ru_maxrss*(1 if sys.platform=="darwin" else 1024)})

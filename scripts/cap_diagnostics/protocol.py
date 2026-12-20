"""Freeze outcome-blind candidate pools and assistant-marked diagnostic crops."""
import hashlib
import json
import subprocess
from pathlib import Path
import numpy as np
from PIL import Image, ImageOps
from scipy.fft import dctn
from .sources import verify, sha

VERSION = "cap-diagnostics-v1"
MULTI = {"C01": "group scene", "C15": "three caps", "C16": "three caps", "C32": "two caps", "C34": "view collage"}
# Normalized upright packaged-image boxes, manually inspected by the assistant before scoring.
# These are development crop controls. Human annotations remain a separate review packet.
BOXES = {
 "C02":[[.34,.40,.75,.66]], "C03":[[.33,.14,.67,.55]],
 "C04":[[.23,.12,.34,.53],[.43,.51,.69,.76]], "C05":[[.28,.36,.75,.53]],
 "C06":[[.28,.56,.66,.75]], "C07":[[.53,.49,.66,.60]],
 "C08":[[.74,.69,.81,.85]], "C09":[[.16,.57,.32,.65]],
 "C12":[[.48,.30,.66,.54]], "C13":[[.38,.22,.68,.49]],
 "C14":[[.27,.28,.88,.53]], "C17":[[.73,.32,.83,.56]],
 "C18":[[.10,.45,.34,.64]], "C19":[[.15,.20,.79,.57]],
 "C20":[[.30,.33,.69,.52]], "C21":[[.26,.45,.65,.66]],
 "C22":[[.30,.33,.62,.58]], "C23":[[.35,.50,.70,.70]],
 "C24":[[.23,.12,.58,.49]], "C25":[[.31,.38,.68,.63]],
 "C27":[[.29,.24,.38,.61]], "C28":[[.28,.22,.64,.57]],
 "C29":[[.20,.36,.44,.59]], "C30":[[.35,.14,.69,.41]],
 "C31":[[.28,.40,.68,.55]], "C33":[[.56,.40,.86,.61]],
 "C35":[[.38,.39,.59,.59]], "C38":[[.34,.47,.77,.65]],
}
VIEWS = {"C03":"front","C04":"side","C05":"rear","C06":"side","C08":"top/front",
         "C09":"side","C17":"side","C18":"front","C27":"top/side",
         "C29":"side/front","C30":"front","C31":"rear","C36":"rear/top","C37":"rear/interior","C38":"front"}
DECORATION_MATES = {"C03":["C04"],"C04":["C03"],"C08":["C09"],"C09":["C08"],
                    "C17":["C18"],"C18":["C17"],"C28":["C29"],"C29":["C28"]}
PARTIAL = {"C04", "C17", "C27"}
HIDDEN = {"C10","C36","C37"}
METHODS = ["palette_shape", "fingerprint_whole", "fingerprint_overall", "fingerprint_repeat_structure",
           "automatic_region_rgb", "automatic_region_gray", "marked_region_rgb", "marked_region_gray"]

def canonical_hash(value):
    return sha(json.dumps(value, sort_keys=True, separators=(",", ":")).encode())

def pixels(pack, row):
    with Image.open(pack / row["file"]) as image:
        return ImageOps.exif_transpose(image).convert("RGB").copy()

def phash(image):
    gray = np.asarray(image.convert("L").resize((32,32), Image.Resampling.LANCZOS), float)
    values = dctn(gray, norm="ortho")[:8,:8].ravel()[1:]
    return values > np.median(values)

def native_box(box, size):
    w,h = size
    x,y,X,Y = [round(v*s) for v,s in zip(box, [w,h,w,h])]
    return [max(0,x),max(0,y),min(w,X),min(h,Y)]

def freeze(pack, output):
    output.mkdir(parents=True, exist_ok=True)
    path = output / "protocol.json"
    if path.exists():
        return json.loads(path.read_text())
    records = verify(pack)
    hashes = {r["id"]: phash(pixels(pack,r)) for r in records}
    duplicates = []
    for i,a in enumerate(records):
        for b in records[i+1:]:
            distance = int(np.sum(hashes[a["id"]] != hashes[b["id"]]))
            if a["sha256"] == b["sha256"] or distance <= 4:
                duplicates.append({"left":a["id"],"right":b["id"],"phash_distance":distance})
    members = [r["id"] for r in records if r["id"] not in MULTI]
    rows = []
    for row in records:
        iid = row["id"]
        same_series = [r["id"] for r in records if r["source_group"] == row["source_group"] and r["id"] != iid and r["id"] in members]
        excluded = {iid}
        excluded.update(d["right"] if d["left"] == iid else d["left"] for d in duplicates if iid in (d["left"],d["right"]))
        rows.append({"id":iid,"sha256":row["sha256"],"size":row["size"],"source_group":row["source_group"],
          "view":VIEWS.get(iid,"oblique/front"),"pool":[m for m in members if m not in excluded],
          "appearance_mate_hypotheses":same_series,
          "decoration_mate_hypotheses":DECORATION_MATES.get(iid,[]),
          "marked_regions":[{"bbox_normalized_xyxy":b,"bbox_packaged_xyxy":native_box(b,row["size"]),
                             "provenance":"assistant_manual_pre_score","partial":iid in PARTIAL} for b in BOXES.get(iid,[])],
          "visibility":"not_visible_or_unassessable" if iid in HIDDEN else "partial" if iid in PARTIAL else "visible",
          "skip":MULTI.get(iid), "independent_human_labels":0})
    plan = {"version":VERSION,"base_sha":subprocess.check_output(["git","rev-parse","HEAD"],text=True).strip(),
       "source_manifest_sha256":sha((pack/"manifest.json").read_bytes()),
       "comparison_cases_sha256":sha((pack/"comparison-cases.csv").read_bytes()),
       "scope":"public-development-only","models_may_see":"upright RGB pixels and anonymous crop geometry only",
       "methods":METHODS,"analysis_max_side":512,"automatic_crop_limit":6,
       "sam_prompt":"fixed central 5%-95% box, no category/text input",
       "automatic_regions":"existing contrast proposals, cap SAM parent, quality order; regions stay unverified",
       "crop_preprocess":"existing 224px DINO RGB and gray-autocontrast-context-v1, Hungarian set ranker",
       "near_duplicate_policy":{"phash_max_hamming":4,"matches":duplicates,"self_excluded":True,
           "source_series_different_photos_retained":True},
       "rows":rows,"gallery_ids":members,
       "scene_diagnostic":{"parent":"C32","regions":[[.10,.35,.42,.51],[.65,.33,.93,.47]],
           "provenance":"supplied_assistant_proposed_dev_only","independent_photo_metric":False},
       "slices":{"independent_natural_lighting":"NOT_EVALUATED: no verified lighting pairs",
                 "commercial_colorways":"NOT_EVALUATED: no supplier verification",
                 "reviewed_no_match":"NOT_EVALUATED: no independent reviewed no-match labels",
                 "verifier":"NOT_EVALUATED: Jev kept offline"},
       "validation":"PENDING_TWO_INDEPENDENT_HUMANS_AND_ADJUDICATION"}
    plan["protocol_sha256"] = canonical_hash(plan)
    with path.open("x") as file:
        json.dump(plan,file,indent=2)
    return plan

def check_protocol(plan):
    payload = {k:v for k,v in plan.items() if k != "protocol_sha256"}
    if canonical_hash(payload) != plan["protocol_sha256"]:
        raise ValueError("Frozen protocol changed")

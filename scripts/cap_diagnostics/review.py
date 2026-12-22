"""Anonymous human packet. Never imports predictions or assistant crop boxes."""
import csv
import json
import random
import shutil
import zipfile
from pathlib import Path
from PIL import Image, ImageOps
from .protocol import check_protocol
from .sources import sha

def packet(pack, output):
    plan=json.loads((output/"protocol.json").read_text())
    check_protocol(plan)
    folder=output/"blind-review"
    (folder/"assets").mkdir(parents=True,exist_ok=True)
    sources={r["id"]:r for r in json.loads((pack/"manifest.json").read_text())}
    audit=pack.parent/"originals/audit.json"
    originals={r["id"]:r for r in json.loads(audit.read_text())["rows"] if r["status"]=="verified"} if audit.exists() else {}
    cases=list(csv.DictReader((pack/"comparison-cases.csv").open()))
    random.Random(20261206).shuffle(cases)
    ids=sorted({c[k] for c in cases for k in ("image_a","image_b")})
    random.Random(91206).shuffle(ids)
    assets={};mapping={}
    for index,iid in enumerate(ids):
        name=f"assets/A{index+1:03}.jpg"
        original=originals.get(iid)
        source=pack.parent/"originals"/(iid+".source") if original else pack/sources[iid]["file"]
        if sha(source.read_bytes())!=(original["sha256"] if original else sources[iid]["sha256"]):
            raise ValueError("Review source changed")
        with Image.open(source) as im:
            image=ImageOps.exif_transpose(im).convert("RGB")
            image.save(folder/name,quality=95)
            size=list(image.size)
        assets[iid]={"file":name,"size":size,"resolutionNote":
            "Full original obtained and hashed. Boxes use its upright pixels." if original else
            "Packaged working copy. Full original unavailable. Boxes use working-copy pixels."}
        mapping[name]={"source_id":iid,"file_sha256":sha((folder/name).read_bytes()),"source_sha256":sha(source.read_bytes()),
                       "size":size,"original_verified":bool(original)}
    pairs=[]
    key=[]
    for index,case in enumerate(cases):
        left,right=case["image_a"],case["image_b"]
        if random.Random(index+7).choice([True,False]):
            left,right=right,left
        pair={"id":f"P{index+1:03}","left":assets[left],"right":assets[right]}
        if left==right:
            source=pack/sources[left]["file"]
            with Image.open(source) as source_image:
                image=ImageOps.exif_transpose(source_image).convert("RGB")
                for side,b in [("left",[.03,.10,.50,.96]),("right",[.54,.05,.99,.94])]:
                    box=[round(x*s) for x,s in zip(b,[image.width,image.height,image.width,image.height])]
                    crop=image.crop(box)
                    name=f"assets/scene-{side}.jpg"
                    crop.save(folder/name,quality=95)
                    pair[side]={"file":name,"size":list(crop.size),
                                "resolutionNote":"Working-copy crop. Boxes use crop pixels. Parent photograph is shared."}
                    mapping[name]={"source_id":left,"parent_file":assets[left]["file"],"parent_bbox_xyxy":box,
                                   "view":"front","file_sha256":sha((folder/name).read_bytes()),
                                   "size":list(crop.size),"original_verified":False}
        pairs.append(pair)
        key.append({"pair_id":pair["id"],"left_source":left,"right_source":right,"case":case})
    data={"packet":plan["protocol_sha256"],"pairs":pairs}
    template=Path(__file__).with_name("review.template.html").read_text()
    (folder/"review.html").write_text(template.replace("__DATA__",json.dumps(data).replace("<","\\u003c")))
    (folder/"review-key.json").write_text(json.dumps({"assets":mapping,"pairs":key},indent=2))
    with (folder/"labels-template.csv").open("w",newline="") as file:
        writer=csv.writer(file)
        writer.writerow(["pair_id","reviewer_1","label_1","reviewer_2","label_2","adjudicator","final_label","evidence"])
        writer.writerows([[p["id"],"","","","","","",""] for p in pairs])
    shutil.copyfile(pack/"ATTRIBUTION.txt",folder/"ATTRIBUTION.txt")
    (folder/"README.txt").write_text(
        "Open review.html in a browser. Pair judgments and boxes are blank. Reviewers work independently.\n"
        "Export two files with different actual reviewer identities and adjudicate disagreements.\n"
        "Keep review-key.json and model results hidden from reviewers. C32 is a same-scene diagnostic.\n"
        "This packet contains public development images. Credits are in ATTRIBUTION.txt.\n"
        "No labels in this packet have been completed or independently validated.\n")
    with zipfile.ZipFile(output/"blind-review-packet.zip","w",compression=zipfile.ZIP_DEFLATED) as archive:
        for path in sorted(folder.rglob("*")):
            if path.is_file() and path.name!="review-key.json":
                archive.write(path,path.relative_to(folder))
    return data

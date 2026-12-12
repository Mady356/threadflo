"""Collect licensed candidates for a sealed human evaluation."""
import hashlib, json, re, subprocess, sys, urllib.parse
from pathlib import Path
from io import BytesIO
from PIL import Image, ImageOps
import numpy as np

source, output = map(Path, sys.argv[1:3])
products = json.loads((source/"products.prepared.json").read_text())
def perceptual(data):
    im = ImageOps.exif_transpose(Image.open(BytesIO(data))).convert("L").resize((9,8))
    x=np.asarray(im)
    return x[:,1:]>x[:,:-1]
frozen=[(f["sha256"],perceptual((source/f["file"]).read_bytes())) for p in products for f in p["photos"]]
names=["Baseball cap.jpg","SCO baseball cap.jpg","Advanced Computer Techniques baseball cap.jpg","Baseball-Cap-c.jpg","The Cap.jpg","Snapback Hat.jpg","United States Navy ball cap.jpg"]
def get(url):
    return subprocess.check_output(["curl","-fsSL","--max-time","15","--max-filesize","10000000","-A","ThreadfloVisualResearch/1.0",url])
query=urllib.parse.urlencode(dict(action="query",format="json",titles="|".join("File:"+n for n in names),prop="imageinfo",iiprop="url|extmetadata",iiurlwidth=640))
pages=json.loads(get("https://commons.wikimedia.org/w/api.php?"+query))["query"]["pages"]
records=[]
errors=[]
(output/"fresh").mkdir(exist_ok=True)
for page in sorted(pages.values(),key=lambda p:p["title"]):
    try:
        info=page["imageinfo"][0]
        meta=info["extmetadata"]
        license=meta["LicenseShortName"]["value"]
        if not re.match(r"CC BY(?:-SA)? [1-4]|CC0|Public domain",license): raise ValueError("license not admitted")
        if any(p["source_record_id"]==f'commons:{page["pageid"]}' for p in products): raise ValueError("source previously used")
        data=get(info.get("thumburl",info["url"]))
        sha=hashlib.sha256(data).hexdigest()
        ph=perceptual(data)
        if min(np.count_nonzero(ph^old) for _,old in frozen)<=5:raise ValueError("near duplicate")
        frozen.append((sha,ph))
        fmt=Image.open(BytesIO(data)).format.lower()
        file=f"fresh/{sha}.{fmt}"
        (output/file).write_bytes(data)
        records.append(dict(id=f"F{len(records)+1:02}",file=file,sha256=sha,source=info["descriptionurl"],creator=re.sub("<[^>]*>","",meta.get("Artist",{}).get("value","")),license=license,licenseUrl=meta.get("LicenseUrl",{}).get("value"),delivery=info.get("thumburl",info["url"]),title=page["title"]))
    except Exception as e:errors.append(dict(title=page["title"],reason=str(e)))
(output/"fresh-candidates.json").write_text(json.dumps(dict(candidates=records,excluded=errors),indent=2))
print(len(records),errors)

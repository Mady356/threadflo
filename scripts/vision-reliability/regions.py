"""Compare saved SAM and Jev boxes, and replay region-anchored OCR."""
import html,json,re,subprocess,sys,time
from pathlib import Path
from PIL import Image,ImageOps,ImageDraw
source,out=map(Path,sys.argv[1:3])
read=lambda p:json.loads(p.read_text())
manifest={p["id"]:p for p in read(source/"products.prepared.json")}
mapping=read(source/"reviewer-mapping.private.json")
held=read(source/"heldout-review-mapping.private.json")
refs={}
for kind in ("reviewer","heldout"):
    labels=read(source/"independent-reviews"/f"{kind}-b"/"labels.json")["reviews"]
    keys={m["id"]:m for m in mapping if m["reviewer"]=="b"} if kind=="reviewer" else held["b"]
    for x in labels:refs[keys[x["id"]]["sha256"]]=x
def box(values):
    if isinstance(values,list):x,y,w,h=values
    else:x,y,w,h=(values[k] for k in ("x","y","width","height"))
    return (x,y,x+w,y+h)
def iou(a,b):
    overlap=max(0,min(a[2],b[2])-max(a[0],b[0]))*max(0,min(a[3],b[3])-max(a[1],b[1]))
    return overlap/((a[2]-a[0])*(a[3]-a[1])+(b[2]-b[0])*(b[3]-b[1])-overlap)
def ocr(image):
    import io
    buf=io.BytesIO()
    image.save(buf,format="PNG")
    p=subprocess.run(["tesseract","stdin","stdout","--psm","11"],input=buf.getvalue(),capture_output=True,timeout=15)
    if p.returncode:raise RuntimeError("OCR execution failed")
    return p.stdout.decode().strip()
results=[]
(out/"overlays").mkdir(exist_ok=True)
for r in read(source/"instances.normalized.json"):
    p=manifest[r["product"]]
    f=next(f for f in p["photos"] if f["sha256"]==r["sha256"])
    ref=refs[r["sha256"]]
    data=read(source/"specialists"/(r["sha256"]+".json"))
    im=ImageOps.exif_transpose(Image.open(source/f["file"])).convert("RGB")
    cap=read(source/r["rawResponse"])
    answer=json.loads(cap["raw"])["answers"]["cap"]["box"]
    jev=(answer["left"],answer["top"],answer["right"],answer["bottom"])
    sam=next((box(c["box"]) for c in data["crops"] if c["kind"]=="sam_surface"),None)
    reference=box(ref["cap_box"]) if ref.get("cap_box") else None
    def pixels(b):return tuple(round(v*(im.width if i%2==0 else im.height)) for i,v in enumerate(b))
    draw=ImageDraw.Draw(im.copy())
    overlay=im.copy()
    draw=ImageDraw.Draw(overlay)
    if reference:draw.rectangle(pixels(reference),outline="white",width=3)
    if sam:draw.rectangle(pixels(sam),outline="orange",width=3)
    draw.rectangle(pixels(jev),outline="cyan",width=3)
    texts=[]
    for proposal in r["usableRegions"]:
        b=box(proposal["box"])
        draw.rectangle(pixels(b),outline="magenta",width=3)
        if b[0]>=jev[0]-.02 and b[1]>=jev[1]-.02 and b[2]<=jev[2]+.02 and b[3]<=jev[3]+.02:
            texts.append(ocr(im.crop(pixels(b))))
    file=f'overlays/{p["id"]}.jpg'
    overlay.thumbnail((700,700))
    overlay.save(out/file,quality=85)
    results.append(dict(product=p["id"],sha=r["sha256"],overlay=file,referenceAuthority="AI B approximate box",tags={"sam":"orange","jev":"cyan","reference":"white","decoration":"magenta"},samIoU=iou(sam,reference) if sam and reference else None,jevIoU=iou(jev,reference) if reference else None,ocrOriginal=ocr(im),ocrFrozenCrop=data["ocr"].get("text"),ocrDecoration=" ".join(filter(None,texts)),reviewedText=ref["values"][32] if ref["statuses"][32]=="V" else None,license=f["license"],source=p["source_url"],creator=f.get("creator")))
(out/"regions.json").write_text(json.dumps(results,indent=2))
cards=[]
for r in results:
    label=f'{r["product"]} · SAM IoU {r["samIoU"]} · Jev IoU {r["jevIoU"]}'
    details={k:r[k] for k in ("ocrOriginal","ocrFrozenCrop","ocrDecoration","reviewedText")}
    cards.append(f'<section><h2>{html.escape(label)}</h2><img width="440" src="{r["overlay"]}" alt="Cap and decoration box overlays"><pre>{html.escape(json.dumps(details,indent=2))}</pre><a href="{html.escape(r["source"])}">Source</a> · {html.escape(r["license"])} · {html.escape(r["creator"] or "")}</section>')
(out/"regions.html").write_text('<!doctype html><meta charset="utf-8"><title>Cap localization evidence</title><h1>Cap localization evidence</h1><p>Orange SAM, cyan Jev, white AI reviewer box, magenta decoration proposals.</p>'+"".join(cards))

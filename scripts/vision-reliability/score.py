"""Audit frozen answers and score new question designs against AI consensus."""
import base64, csv, html, json, mimetypes, statistics, sys
from collections import Counter
from pathlib import Path

source, output = map(Path, sys.argv[1:3])
read = lambda p: json.loads(p.read_text())
field = "cap.decoration.type"
manifest = {p["id"]: p for p in read(source/"products.prepared.json")}
baseline = {r["product"]: r for r in read(source/"groups.normalized.json") if r["method"]=="A" and r["photoIndex"]==0}
with (source/"per-observation.csv").open() as f:
    refs = {r["product"]:r for r in csv.DictReader(f) if r["method"]=="A" and r["photoIndex"]=="0" and r["attribute"]==field}
def reference(p):
    row=refs[p]
    if row["consensusValue"]=="True":
        return set(json.loads(row["reviewerA_value"]))
    return None

audit=[]
for p,row in baseline.items():
    relevant=[q for q in row["questions"] if q["attribute"]==field]
    raw={q["option"]:row["answers"][q["id"]] for q in relevant}
    emitted=set(next(a["value"] for a in row["attributes"] if a["key"]==field) or [])
    assert emitted==({k for k,v in raw.items() if k!="__visibility" and v["choice"]=="yes"} if raw["__visibility"]["choice"]=="visible" else set())
    ref=reference(p)
    if ref is not None:
        audit.append({"product":p,"originalSplit":row["split"],"raw":raw,"labels":sorted(emitted),"reference":sorted(ref),"extras":sorted(emitted-ref),"misses":sorted(ref-emitted),"source":manifest[p]["source_url"]})
frozen=[a for a in audit if a["originalSplit"]=="heldout" and a["labels"]]
assert (len(frozen),sum(len(set(a["labels"])&set(a["reference"])) for a in frozen),sum(len(a["extras"]) for a in frozen))==(31,61,154)
(output/"audit.json").write_text(json.dumps(audit,indent=2))
study=read(output/"question-study.json")
sample=[read(output/(r["id"]+".json")) for r in study["sample"] if (output/(r["id"]+".json")).exists()]
for model in ("qwen","dino","clip"):
    if (output/(model+".json")).exists():
        values={r["product"]:r["labels"] for r in read(output/(model+".json"))}
        for row in sample:
            if row["product"] in values: row["methods"][model]=values[row["product"]]
metrics=[]
for method in sorted(set().union(*(row["methods"] for row in sample))):
    rows=[r for r in sample if method in r["methods"] and not r["calibration"]]
    comparisons=[(set(r["methods"][method]),reference(r["product"])) for r in rows if reference(r["product"]) is not None]
    tp=sum(len(a&b) for a,b in comparisons)
    fp=sum(len(a-b) for a,b in comparisons)
    fn=sum(len(b-a) for a,b in comparisons)
    def div(a,b): return a/b if b else None
    names={"D":["D_gate","D"],"F":["E","F"]}.get(method,[method])
    calls=[r["calls"][n] for r in rows for n in names if n in r["calls"]]
    cost=sum(c.get("usage") or 0 for c in calls)
    local_times=[r["ms"] for r in read(output/(method+".json"))] if method in ("clip","dino","qwen") else []
    elapsed=[sum(r["calls"][n]["timing"].get("inference_round_trip",0) for n in names if n in r["calls"]) for r in rows if any(r["calls"].get(n,{}).get("timing",{}).get("inference_round_trip") for n in names)]
    metrics.append(dict(method=method,photos=len(rows),scorable=len(comparisons),tp=tp,fp=fp,fn=fn,
        precision=div(tp,tp+fp),recall=div(tp,tp+fn),f1=div(2*tp,2*tp+fp+fn),exact=sum(a==b for a,b in comparisons),
        coverage=div(sum(bool(r["methods"][method]) for r in rows),len(rows)),abstained=sum(not r["methods"][method] for r in rows),
        photosWithExtras=sum(bool(a-b) for a,b in comparisons),
        claimsOnBothHiddenOrInapplicable=sum(bool(r["methods"][method]) and refs[r["product"]]["reviewerA_status"]==refs[r["product"]]["reviewerB_status"] and refs[r["product"]]["reviewerA_status"] in ("H","I") for r in rows),
        newEstimatedCostUsd=cost,costPerCorrectLabel=div(cost,tp) if calls else None,medianRoundTripMs=statistics.median(elapsed) if elapsed else None,
        p95RoundTripMs=sorted(elapsed)[min(len(elapsed)-1,int(.95*len(elapsed)))] if elapsed else None,
        localMedianMs=statistics.median(local_times) if local_times else None))
(output/"metrics.json").write_text(json.dumps(metrics,indent=2))
print(json.dumps(metrics,indent=2))
examples=sorted(frozen,key=lambda a:-len(a["extras"]))[:8]
def esc(x): return html.escape(str(x))
cards=[]
for a in examples:
    f=manifest[a["product"]]["photos"][0]
    photo=source/f["file"]
    uri="data:"+mimetypes.guess_type(photo)[0]+";base64,"+base64.b64encode(photo.read_bytes()).decode()
    cards.append(f'<article><h2>{a["product"]}</h2><img src="{esc(uri)}" alt="Original cap photograph"><p>AI reference: {esc(", ".join(a["reference"]))}</p><p>Extracted: {esc(", ".join(a["labels"]))}</p><p>Extra labels came from explicit provider yes answers: {esc(", ".join(a["extras"]))}</p><details><summary>Raw answers and probabilities</summary><pre>{esc(json.dumps(a["raw"],indent=2))}</pre></details><p><a href="{esc(a["source"])}">Source</a> · {esc(f["license"])} · {esc(f.get("creator", ""))}</p></article>')
(output/"report.html").write_text('<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Threadflo artwork audit</title><style>body{font:16px system-ui;max-width:980px;margin:32px auto;padding:0 18px;color:#172238}article{border-top:1px solid #ccd;padding:16px 0}img{max-width:100%;max-height:350px}pre{overflow:auto;background:#edf1f6;padding:14px}</style><h1>Where extra artwork labels came from</h1><p>Independent AI consensus, development evidence. Raw answers are shown under each photo.</p>'+''.join(cards)+'<details><summary>Controlled comparison metrics</summary><pre>'+esc(json.dumps(metrics,indent=2))+'</pre></details>')

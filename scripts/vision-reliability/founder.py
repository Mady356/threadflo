"""Convert the existing blind editor into a short, self-contained founder exercise."""
import base64,json,re,sys
from pathlib import Path
source,out=map(Path,sys.argv[1:3])
read=lambda p:json.loads(p.read_text())
fresh=read(out/"fresh-candidates.json")["candidates"]
manifest={p["id"]:p for p in read(source/"products.prepared.json")}
audit=read(out/"audit.json")
cases=[(r["file"],r["sha256"],out) for r in fresh]
for row in sorted(audit,key=lambda r:-len(r["extras"]))[:6]:
    f=manifest[row["product"]]["photos"][0]
    cases.append((f["file"],f["sha256"],source))
packet=read(source/"review/packet.json")
packet["fields"]=[f for f in packet["fields"] if f["id"] in {
    "cap.decoration.presence","cap.decoration.type","cap.decoration.technique",
    "cap.decoration.visible_text","cap.decoration.placement"}]
packet["photos"]=[{"sha256":sha,"file":"data:image/jpeg;base64,"+base64.b64encode((root/f).read_bytes()).decode()} for f,sha,root in cases]
packet["instructions"]="Founder review · about 15–20 minutes. Use photo pixels only. Review the five fields per photo and export your labels. Use Zoom to inspect detail and choose uncertain for unresolved evidence."
html=(source/"review.html").read_text()
html=html.replace("threadflo-human-cap-v11","threadflo-founder-cap-reliability-v1")
html=html.replace("fetch('review/packet.json').then(r=>r.json()).then(p=>{packet=p;document.querySelector('#instructions').textContent=p.instructions;render()});","packet="+json.dumps(packet).replace("</",r"<\/")+";document.querySelector('#instructions').textContent=packet.instructions;render();")
assert "fetch('review/packet.json')" not in html
(out/"founder-review.html").write_text(html)

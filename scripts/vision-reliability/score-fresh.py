"""Score sealed artwork predictions against the founder's exported labels."""
import hashlib,json,sys
from pathlib import Path
root,export=map(Path,sys.argv[1:3])
labels=json.loads(export.read_text())
if labels.get("authority")!="human_review" or not labels.get("reviewer","").strip() or labels.get("taxonomy")!="1.1.0":
    raise ValueError("Use a named founder export from the blind review tool")
cases=json.loads((root/"fresh-protocol.json").read_text())["cohort"]
allowed={"wordmark","letter","emblem","illustration","photograph_print","abstract","character","number","badge","other"}
pairs=[]
for case in cases:
    # One brimless example is separately reported as an off-domain check.
    if case["id"]=="F04":continue
    fields=labels["labels"].get(case["sha256"],{})
    forms=fields.get("cap.decoration.type",{})
    presence=fields.get("cap.decoration.presence",{})
    if forms.get("status")=="V" and isinstance(forms.get("value"),list) and forms["value"] and all(isinstance(v,str) and v in allowed for v in forms["value"]):
        reference=set(forms["value"])
    elif presence.get("status")=="V" and presence.get("value")=="absent_on_visible_region":
        reference=set()
    else:continue
    row=json.loads((root/(case["id"]+".json")).read_text())
    if row["sha"]!=case["sha256"]:raise ValueError("Prediction hash mismatch")
    pairs.append((reference,row["methods"]))
for method in ("A","D"):
    tp=fp=fn=exact=0
    for reference,predictions in pairs:
        p=set(predictions[method]);tp+=len(p&reference);fp+=len(p-reference);fn+=len(reference-p);exact+=p==reference
    print(json.dumps(dict(method=method,eligible=3,scored=len(pairs),tp=tp,fp=fp,fn=fn,exact=exact,founderExportSha256=hashlib.sha256(export.read_bytes()).hexdigest())))

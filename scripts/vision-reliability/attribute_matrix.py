"""Project the 58-field decision matrix without imputing missing iteration-2 scores."""
import csv,json,sys
from pathlib import Path
source,out=map(Path,sys.argv[1:3])
prior=json.loads((source/"attribute-recommendations.json").read_text())
metrics={r["method"]:r for r in json.loads((out/"metrics.json").read_text())}
with (out/"attribute-matrix.csv").open("w",newline="") as f:
    writer=csv.writer(f, lineterminator="\n")
    writer.writerow(["attribute","kind","v1.0 original proposals","v1.1 same-cohort proposals","v1.1 heldout exact AI agreement","iteration result","recommended handling"])
    for r in prior:
        a=r["attribute"]
        old=r["baseline57"]
        same=r["v11Same57"]
        held=r["v11Heldout48"]
        result="No new paired classification score"
        recommendation=r["recommendation"]
        if a=="cap.decoration.type":
            result="Same development cohort A vs D: 0/14 vs 4/14 exact AI agreement, 29/103 vs 26/58 label precision"
            recommendation="Retain routed Jev for internal review research pending founder labels"
        if a=="cap.decoration.visible_text":
            result="Whole-photo, saved SAM crop, box-guided Tesseract: each 0/21 exact vs AI transcription"
            recommendation="Use human transcription or retest dedicated OCR on verified artwork crops"
        if a=="cap.decoration.instances":
            result="Whole-cap box IoU measured separately; decoration masks and instances not validated"
        if a in {"cap.colour.primary","cap.visor.shape"}:
            recommendation="Optional human-review proposal only; retain whole-photo Jev"
        writer.writerow([a,r["knowledgeKind"],f'{old["proposed"]}/{old["n"]}',f'{same["proposed"]}/{same["n"]}',
            f'{held["exactAgreement"]}/{held["scoredProposals"]}',result,recommendation])
assert len(prior)==58

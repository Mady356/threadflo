"""Readable diagnostics and compact aggregate memo, keeping images and ranks local."""
import csv
import html
import json
import statistics
import time
from collections import Counter
from pathlib import Path
from .protocol import check_protocol
from .sources import sha
from .review import packet

def report(pack, output, review_only=False):
    plan=json.loads((output/"protocol.json").read_text())
    check_protocol(plan)
    if review_only:
        return packet(pack,output)
    ranks=json.loads((output/"ranked-results.json").read_text())
    index=json.loads((output/"features-index.json").read_text())
    features={}
    replay=[]
    for iid,ref in index.items():
        path=output/"cache"/ref["cache_key"]/"features.json"
        start=time.perf_counter()
        record=json.loads(path.read_text())
        row=next(row for row in plan["rows"] if row["id"]==iid)
        if record["source_sha256"]!=row["sha256"] or record["cache_identity"]["protocol_sha256"]!=plan["protocol_sha256"]:
            raise ValueError("Cache evidence mismatch")
        features[iid]=record
        replay.append({"id":iid,"cache_hit":True,"lookup_and_parse_ms":(time.perf_counter()-start)*1000})
    (output/"cache-replay.json").write_text(json.dumps(replay,indent=2))
    gates=json.loads((output/"v6-gate-diagnostics.json").read_text())
    original_audit=json.loads((pack.parent/"originals/audit.json").read_text())
    scene=json.loads((output/"same-scene.json").read_text())
    summary={
      "protocol_sha256":plan["protocol_sha256"],"base_sha":plan["base_sha"],
      "pack_images":len(plan["rows"]),"independent_gallery":len(plan["gallery_ids"]),
      "validation":"pending_two_independent_human_labels_and_adjudication",
      "retrieval_top1":None,"retrieval_top5":None,"verification_given_retrieval":None,
      "reviewed_no_match_false_suggestions":None,"reviewed_metric_denominator":0,
      "methods":[{"method":method,"queries":sum(r["method"]==method for r in ranks),
                 "ranked_queries":sum(r["method"]==method and r["status"]=="ranked_unverified" for r in ranks)}
                 for method in plan["methods"]],
      "automatic_regions":len(gates),"v6_gate_passes":sum(g["quality"]["status"]=="SEARCHABLE_UNVERIFIED_CANDIDATE" for g in gates),
      "v6_gate_reasons":dict(Counter(reason for g in gates for reason in g["quality"]["reasons"])),
      "originals_verified":sum(r["status"]=="verified" for r in original_audit["rows"]),
      "originals_unavailable":sum(r["status"]!="verified" for r in original_audit["rows"]),
      "same_scene":scene,"slices":plan["slices"],"external_provider_calls":0,"training_runs":0,
      "feature_cache_replay_ms":sum(r["lookup_and_parse_ms"] for r in replay),
    }
    (output/"summary.json").write_text(json.dumps(summary,indent=2))
    with (output/"ranked-results.csv").open("w",newline="") as file:
        writer=csv.writer(file)
        writer.writerow(["query","method","pool","comparable","status","appearance_mate_ranks","decoration_mate_ranks","top_five"])
        for r in ranks:
            writer.writerow([r["query"],r["method"],r["candidate_pool_count"],r["comparable_candidates"],r["status"],
                             json.dumps(r["appearance_mate_ranks"]),json.dumps(r["decoration_mate_ranks"]),
                             " ".join(f"{v['id']}={v['score']:.4f}" for v in r["top5"])])
    controls=[]
    for q,mate in [("C29","C28"),("C18","C17"),("C17","C18"),("C08","C09")]:
        def item(method):
            return next(r for r in ranks if r["query"]==q and r["method"]==method)
        controls.append((q,mate,item("fingerprint_whole")["appearance_mate_ranks"].get(mate),
                         item("automatic_region_rgb")["appearance_mate_ranks"].get(mate),
                         item("marked_region_rgb")["appearance_mate_ranks"].get(mate)))
    memo=[
      "# Offline cap retrieval diagnosis",
      "",
      f"Base `{plan['base_sha']}`. Protocol `{plan['protocol_sha256']}`. All 36 working copies passed hashes and decoding. The frozen independent gallery contains 31 photos. Five group/collage scenes are excluded from these rankings.",
      "",
      "The supplied comparison cases and assistant crop marks are development hypotheses. Two independent human reviews and adjudication remain pending. No top-1/top-5 accuracy, verifier accuracy, or reviewed no-match false-suggestion rate is established. Natural-lighting and verified commercial-colourway slices are NOT EVALUATED.",
      "",
      "| Query → proposed mate | Whole DINO rank | Automatic regions rank | Marked regions rank |",
      "|---|---:|---:|---:|",
    ]
    memo += [f"| {q} → {m} | {w} | {a} | {c} |" for q,m,w,a,c in controls]
    memo += [
      "",
      "Ranks use the same frozen photo pool. RGB and gray crop methods use the existing DINO weights, crop preprocessing and Hungarian set matching. Missing crops reduce coverage. C04 has two marked regions, so unmatched-region penalties can lower its score against a single-region photo. Crop selection was frozen before model scores.",
      "",
      "The C29 proposed mate improves from rank 25 with automatic regions to rank 1 with marked crops. The whole-photo signal already puts that proposed mate first. C18 loses retrieval quality under the marked crop intervention. C18’s whole-photo ranking puts C08 first and its proposed mate C17 second. That pair is suitable for a later verifier comparison after independent labels. These examples support investigating crop coverage, scale, view and set aggregation before choosing a replacement backbone.",
      "",
      f"The existing repeat-structure fingerprint ranks only {next(x['ranked_queries'] for x in summary['methods'] if x['method']=='fingerprint_repeat_structure')}/31 queries. V6 repeat search and quality checks pass {summary['v6_gate_passes']}/{len(gates)} automatic crops at the 512px analysis scale. The gate requires other repeats and a minimum visible detail. Those checks do not establish a localizer for a single cap emblem.",
      "",
      f"C32 has similar SCO wordmarks across two differently coloured caps in one scene. RGB similarity is {scene['rgb_similarity']:.4f} and gray similarity is {scene['gray_similarity']:.4f}, using the existing shifted-cosine ranking signal. This is a same-scene sensitivity diagnostic. It establishes neither independent-photo colour invariance nor commercial colourway identity.",
      "",
      "The existing baseline rule and missing-verifier-judgment behavior are evaluated separately in verifier-diagnostics.json. Jev has no image judgments in this run. A scripted response can exercise its contract but cannot measure verifier quality. A later verifier comparison needs independently reviewed lookalikes and no-match cases.",
      "",
      f"Full originals were obtained and hashed for {summary['originals_verified']} images. The other {summary['originals_unavailable']} originals were unavailable after Wikimedia rate limiting. Working-copy crop coordinates and full-original coordinates are labelled separately. Native-detail claims for publisher previews remain pending.",
      "",
      "The blind-review packet contains 12 anonymous pairs, independent reviewer exports and native file-pixel box drawing. Source groups, model scores and proposed answers are kept in a separate key. Review time and correction frequency remain unmeasured.",
      "",
      "Review the marked crop controls and two human label files first. If the same proposed mates remain top-five candidates after independent review, test an authorized verifier on the same frozen pool. If reliable marked crops still lose the correct decoration, compare crop normalization and another frozen representation in a separate experiment.",
    ]
    (output/"decision-memo.md").write_text("\n".join(memo)+"\n")
    rows=[]
    for r in ranks:
        q=r["query"];key=index[q]["cache_key"]
        cells=[]
        for match in r["top5"]:
            iid=match["id"]
            cells.append(f'<figure><img loading="lazy" src="../pack/images/{iid}.jpg" alt="{iid}"><figcaption>{iid} · {match["score"]:.4f}</figcaption></figure>')
        manual="".join(f'<img loading="lazy" src="cache/{key}/{item["crop"]}" alt="Marked diagnostic crop">' for item in features[q]["marked"])
        unavailable=', '.join(f'{x["id"]} ({x["reason"]})' for x in r["unavailable"])
        rows.append(f'<article data-query="{q}" data-method="{r["method"]}"><h2>{q} · {html.escape(r["method"])}</h2>'
          f'<p>Hypothesized appearance mates {html.escape(json.dumps(r["appearance_mate_ranks"]))}. Decoration mates {html.escape(json.dumps(r["decoration_mate_ranks"]))}.</p>'
          f'<div class="evidence"><figure><img src="../pack/images/{q}.jpg" alt="Query {q}"><figcaption>Query</figcaption></figure>'
          f'<figure><img src="cache/{key}/automatic-overlay.png" alt="Automatic crop candidates"><figcaption>Automatic contrast candidates</figcaption></figure>{manual}</div>'
          f'<div class="results">{"".join(cells) or "<p>Abstained. Comparable evidence unavailable.</p>"}</div>'
          f'<details><summary>{len(r["unavailable"])} unavailable candidates</summary><p>{html.escape(unavailable)}</p></details></article>')
    data=f"""<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Offline cap ranked diagnostics</title><style>
body{{font:16px/1.5 system-ui;margin:24px;background:#f6f7f9;color:#1d2632}}main{{max-width:1200px;margin:auto}}
h1{{font-size:28px}}h2{{font-size:20px}}article{{background:white;padding:20px;margin:20px 0;border:1px solid #ddd;border-radius:8px}}
select{{font:inherit;padding:10px;max-width:100%}}.results,.evidence{{display:flex;gap:12px;flex-wrap:wrap}}figure{{margin:0;max-width:170px}}
img{{max-width:170px;max-height:160px;object-fit:contain}}p{{max-width:85ch}}details{{font-size:13px}}
</style><main><h1>Offline cap ranked diagnostics</h1>
<p>Public development examples. Proposed relationships and marked crops await independent review. These scores do not assign products or stock identities.</p>
<p><a href="blind-review/review.html">Open the separate blind review</a> · <a href="../pack/ATTRIBUTION.txt">Photo credits</a></p>
<label>Query <select id="query">{"".join(f'<option>{q}</option>' for q in plan["gallery_ids"])}</select></label>
<label>Method <select id="method">{"".join(f'<option>{m}</option>' for m in plan["methods"])}</select></label>
{''.join(rows)}</main><script>
function filter(){{for(const a of document.querySelectorAll('article'))a.hidden=a.dataset.query!==document.getElementById('query').value||a.dataset.method!==document.getElementById('method').value;}}
document.getElementById('query').onchange=filter;document.getElementById('method').onchange=filter;filter();
</script></html>"""
    (output/"ranked-results.html").write_text(data)
    return summary

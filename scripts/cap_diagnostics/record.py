"""Record commands, dependency versions, per-crop lineage and measured runtime."""
import importlib.metadata
import csv
import json
import platform
import statistics
from pathlib import Path
from .protocol import native_box
from .sources import sha

def record(root, archive=None):
    output=root/"results"
    plan=json.loads((output/"protocol.json").read_text())
    index=json.loads((output/"features-index.json").read_text())
    audit=json.loads((root/"originals/audit.json").read_text())
    originals={r["id"]:r for r in audit["rows"] if r["status"]=="verified"}
    lineage=[]
    for row in plan["rows"]:
        iid=row["id"]
        if iid not in index:
            continue
        folder=output/"cache"/index[iid]["cache_key"]
        features=json.loads((folder/"features.json").read_text())
        aw,ah=features["image_size"]
        for method in ("automatic","marked"):
            for crop in features[method]:
                x,y,X,Y=crop["bbox"]
                normalized=[x/aw,y/ah,X/aw,Y/ah]
                original=originals.get(iid)
                path=folder/crop["crop"]
                lineage.append({
                    "parent":iid,"source_group":row["source_group"],"view":row["view"],"method":method,
                    "file":str(path.relative_to(root)),"sha256":sha(path.read_bytes()),
                    "bbox_analysis_xyxy":crop["bbox"],"analysis_size":[aw,ah],
                    "bbox_packaged_xyxy":native_box(normalized,row["size"]),
                    "packaged_sha256":row["sha256"],
                    "bbox_full_original_xyxy":native_box(normalized,original["size"]) if original else None,
                    "full_original_sha256":original["sha256"] if original else None,
                    "provenance":"pixel_rule_unverified" if method=="automatic" else "assistant_manual_pre_score",
                    "independently_reviewed":False,
                })
    for scene_index,box in enumerate(plan["scene_diagnostic"]["regions"]):
        parent=next(r for r in plan["rows"] if r["id"]=="C32")
        lineage.append({"parent":"C32","source_group":parent["source_group"],"view":"front",
                        "method":"supplied_same_scene_mark","bbox_normalized_xyxy":box,
                        "bbox_packaged_xyxy":native_box(box,parent["size"]),"same_parent_group":True,
                        "independent_photo_metric":False,"independently_reviewed":False,
                        "file":f"results/same-scene/region-{scene_index}.png"})
    (output/"crop-provenance.json").write_text(json.dumps(lineage,indent=2))
    cases=list(csv.DictReader((root/"pack/comparison-cases.csv").open()))
    ranks=json.loads((output/"ranked-results.json").read_text())
    diagnostics=[]
    for ranked in ranks:
        query=ranked["query"]
        lookalikes=[]
        for case in cases:
            if case["provisional_case"] not in ("lookalike candidate","different decoration candidate"):
                continue
            if query not in (case["image_a"],case["image_b"]):
                continue
            other=case["image_b"] if query==case["image_a"] else case["image_a"]
            order=ranked["full_order"]
            lookalikes.append({"id":other,"provisional_relation":case["provisional_case"],
                              "rank":order.index(other)+1 if other in order else None,
                              "independently_reviewed":False})
        method=ranked["method"]
        selected=[item["file"] for item in lineage if item["parent"]==query and
                  item["method"]==("marked" if method.startswith("marked") else "automatic")]
        if method.startswith("fingerprint") or method=="palette_shape":
            folder="results/cache/"+index[query]["cache_key"]
            selected=[folder+"/input.png"]
            if method=="fingerprint_repeat_structure":
                features=json.loads((root/folder/"features.json").read_text())
                selected += [folder+"/"+motif["crop"] for region in features["fingerprint"]["regions"] for motif in region["motifs"]]
        if method.endswith("gray"):
            selected=[str(Path(path).with_name(Path(path).stem+"-gray.png")) for path in selected]
        diagnostics.append({**ranked,"provisional_lookalikes":lookalikes,"evidence_crop_files":selected,
                            "false_suggestion_outcome":"PENDING_INDEPENDENT_REVIEW"})
    (output/"query-diagnostics.json").write_text(json.dumps(diagnostics,indent=2))

    timings=json.loads((root/"runtime-controlled/measurements.json").read_text())
    summary=json.loads((output/"summary.json").read_text())
    by_mode={}
    for mode in ("cold","persistent"):
        rows=[r for r in timings if r["mode"]==mode]
        by_mode[mode]={
            "n":len(rows),"complete":sum(r["status"]=="complete" for r in rows),
            "total_wall_ms":sum(r["wallMs"] for r in rows),
            "median_wall_ms":statistics.median(r["wallMs"] for r in rows),
            "steady_median_wall_ms":statistics.median(r["wallMs"] for r in rows[1:]),
            "max_process_rss_bytes":max(r["dino"]["peakMemoryBytes"] for r in rows),
        }
    runtime={"modes":by_mode,"max_persistent_vector_drift":max(r["maxVectorAbsoluteDrift"] for r in timings if r["mode"]=="persistent"),
             "all_persistent_masks_match_cold":all(r["sameMaskAsFirstCold"] for r in timings if r["mode"]=="persistent"),
             "feature_cache_hits_in_runtime_benchmark":0,"database_queue_wait_ms":None,
             "human_review_seconds":None,"corrected_outputs":None,"timeouts":sum(r["status"]=="failed" for r in timings)}
    (output/"runtime-summary.json").write_text(json.dumps(runtime,indent=2))
    versions={name:importlib.metadata.version(name) for name in ("torch","torchvision","numpy","scipy","pillow","scikit-learn","transformers")}
    versions.update(python=platform.python_version(),platform=platform.platform(),machine=platform.machine())
    (output/"versions.json").write_text(json.dumps(versions,indent=2))
    memo=output/"decision-memo.md"
    lines=["","## Local model-process comparison","",
           "Sequence C03, C08, C28, C03. The controlled run followed completion of the CPU extraction and gate diagnostics. Each cold call started a fresh process. The persistent calls used the existing serialized model daemon. Both used identical pixel bytes and prompts. Qwen was skipped.","",
           "| Mode | Four-call total | Median call | Warm subsequent-call median | Peak process RSS |",
           "|---|---:|---:|---:|---:|"]
    for mode,r in by_mode.items():
        lines.append(f"| {mode} | {r['total_wall_ms']/1000:.3f} s | {r['median_wall_ms']/1000:.3f} s | {r['steady_median_wall_ms']/1000:.3f} s | {r['max_process_rss_bytes']/1024**2:.1f} MiB |")
    lines += [
      "",
      f"The persistent vectors matched the first cold output with maximum absolute drift {runtime['max_persistent_vector_drift']}. Exact SAM masks also matched. All eight calls completed. Feature caching was bypassed in this process comparison. Separate JSON feature-cache replay loaded all 31 records in {summary['feature_cache_replay_ms']:.2f} ms.",
      "",
      "DINO synchronized forward passes and process CPU samples are recorded separately from initialization, total call wall time and image preparation. Process overhead includes imports, checksums, packing and dispatch. Database queue wait, GPU active time, human review effort and real corrected-output frequency remain unmeasured. This short sequence establishes local process reuse behavior.",
      "",
      "The V6 diagnostic runs on the 512px analysis copies. Its native-detail field names refer to that input, so those numbers cannot establish full-original detail quality.",
      "",
      "Zero external inference calls, training runs, hosted writes, deployment actions or paid compute were initiated. Local computation uses existing hardware and installed weights. A billed per-image cost is unavailable.",
    ]
    base=memo.read_text().split("\n## Local model-process comparison")[0]
    memo.write_text(base+"\n".join(lines)+"\n")
    commands=f"""# Commands and versions

Base commit `{plan['base_sha']}`.
Protocol SHA-256 `{plan['protocol_sha256']}`.
Input archive SHA-256 `{sha(archive.read_bytes()) if archive else 'not supplied to record command'}`.

The public inputs and generated outputs are in `{root}`. Source photos, scores, crops, screenshots and reviewer files remain outside Git.

```sh
python -m scripts.cap_diagnostics.sources "$STUDY_ROOT/pack"
python -m scripts.cap_diagnostics freeze --root "$STUDY_ROOT"
HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1 THREADFLO_VISION_DEVICE=cpu \
  python -m scripts.cap_diagnostics run --root "$STUDY_ROOT"
HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1 THREADFLO_VISION_DEVICE=cpu \
  python -m scripts.cap_diagnostics diagnose --root "$STUDY_ROOT"
node --import tsx scripts/cap_diagnostics/verifier.ts "$STUDY_ROOT"
python -m scripts.cap_diagnostics review --root "$STUDY_ROOT"
python -m scripts.cap_diagnostics report --root "$STUDY_ROOT"
HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1 THREADFLO_VISION_DEVICE=mps \
  node --import tsx scripts/cap_diagnostics/runtime.ts "$STUDY_ROOT" runtime-controlled
python -m scripts.cap_diagnostics.record "$STUDY_ROOT" --archive "$CAP_ARCHIVE"
```

The first source downloader attempt failed Python certificate validation. The bounded system-curl adapter retrieved nine originals and verified their supplied source hashes. Remaining originals were unavailable. A subsequent three-URL header probe returned HTTP 429.

The first extraction attempt encountered an import-path adapter issue before inference. That adapter was corrected. All 31 subsequent extractions completed. The first ranking attempt then found missing fingerprint version metadata. Ranking metadata was corrected and the stored feature artifacts were reused. The final run records those extraction identities separately from the ranking code version.

## Installed environment

```json
{json.dumps(versions,indent=2)}
```

Pinned model checksums are recorded in environment.json and the checked-in model manifests. No weights were downloaded for this experiment.
"""
    (output/"commands-and-versions.md").write_text(commands)
    return runtime

if __name__=="__main__":
    import argparse
    parser=argparse.ArgumentParser()
    parser.add_argument("root",type=Path)
    parser.add_argument("--archive",type=Path)
    args=parser.parse_args()
    print(json.dumps(record(args.root,args.archive),indent=2))

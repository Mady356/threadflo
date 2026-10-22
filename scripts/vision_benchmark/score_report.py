"""Local, image-aligned report for real-mask scores; no server or cloud writes."""
import html
import json
from .core import write_json,write_rows,read_rows

def esc(value):return html.escape(str(value))
def pct(value):return 'Not assessed' if value is None else f'{value*100:.1f}%'
def metric(model,section,key):
    m=model.get(section,{}).get(key,{})
    return pct(m.get('mean'))+f' (n={m.get("n",0)})'

def render(folder,summary,records,assets):
    title='Threadflo · Human-confirmed real-photo baseline'
    body=f'<header><h1>{title}</h1><p>{esc(summary["run_id"])} · {summary["unique_scored_cohort"]} unique images · no model changes or training</p></header><main>'
    body+='<section><h2>Interpretation first</h2><p>This is the <strong>current stack baseline</strong>, not a completed pretrained-model bake-off. SAM rows are existing classical-box-prompted proposal diagnostics—not a new production pipeline.</p><p>Ground truth: coarse assistant-origin polygons subsequently reviewed and explicitly confirmed by Maadhavan. This is not independent blind human delineation. Textile masks are treated as complete outside text/uncertain ignore regions; decorative labels are partial positives only.</p><p>Mask matching uses IoU ≥ 0.5, fixed before scoring. Ratios are per-image averages, not pixel-pooled scores. Same-physical-textile grouping, color accuracy, category accuracy, pattern accuracy and commercial usefulness remain unassessed.</p></section>'
    for partition,models in summary['scores'].items():
        body+=f'<section><h2>{esc(partition.replace("_"," ").title())}</h2><div class="table"><table><thead><tr><th>Output view</th><th>Completed</th><th>Foreground IoU</th><th>Dice</th><th>Precision</th><th>Recall</th><th>Non-textile leakage</th><th>Patch precision</th><th>Patch recall</th></tr></thead><tbody>'
        for name,m in models.items():
            body+=f'<tr><th>{esc(name)}</th><td>{m["evaluated"]}/{m["requested"]}</td>'
            for section,key in [('foreground','iou'),('foreground','dice'),('foreground','precision'),('foreground','recall'),('foreground','non_textile_leakage_ratio'),('surface_discovery','surface_precision'),('surface_discovery','surface_recall')]:body+='<td>'+metric(m,section,key)+'</td>'
            body+='</tr>'
        body+='</tbody></table></div><p>Non-textile leakage counts prediction pixels outside confirmed textile polygons. Explicit person/background leakage has smaller labeled denominators and is reported separately in the JSON details.</p>'
        baseline=models['current_threadflo_surfaces']
        body+='<h3>Current-stack diagnostic failures</h3><ul>'+''.join(f'<li>{esc(f["tag"])}: {f["images"]}/{f["denominator"]} images</li>' for f in baseline['diagnostic_failure_frequency'])+'</ul>'
        body+='<p>Decoration recall against labeled positive regions: '+metric(baseline,'decorative_positive_labels','region_recall')+'. Decoration precision/noise/usefulness are not assessed: annotations are not exhaustive.</p>'
        body+='<details><summary>Full metrics and denominators</summary><pre>'+esc(json.dumps(models,indent=2))+'</pre></details></section>'
    body+='<section><h2>Runtime and memory</h2><p>All values are milliseconds. Warm inference excludes records with nonzero initialization time. Worker memory is shared-process high-water RAM, not isolated model VRAM.</p><pre>'+esc(json.dumps(summary['runtime'],indent=2))+'</pre></section>'
    body+='<section><h2>Not evaluated</h2><ul>'+''.join('<li><strong>'+esc(k)+'</strong>: '+esc(v['reason'])+'</li>' for k,v in summary['not_evaluated'].items())+'</ul><h2>Decision</h2><p>'+esc(summary['decision'])+'</p><p>Next: '+esc(summary['next_action'])+'</p></section>'
    by_id={}
    for r in records:by_id.setdefault(r['source_image_id'],{})[r['model']]=r
    body+='<section><h2>All evaluated photos—same-image comparison</h2><p>Every scored image is shown in queue order. No outcome-based gallery selection. Colored masks are proposals; color equality across columns does not imply identity. Decoration panels compare partial positive labels with all current proposals.</p>'
    for id,rs in sorted(by_id.items(),key=lambda pair:assets[pair[0]].get('queue_position',0)):
        row=assets[id];baseline=rs.get('current_threadflo_surfaces',{})
        body+=f'<article><h3>Queue {row.get("queue_position")} · {esc(row["benchmark_partition"])}</h3><p class="provenance">{esc(row["source_file"])} · page {row["source_page"]} · image {row["pdf_image_index"]}</p>'
        if baseline.get('status')!='EVALUATED':body+='<p>Not scored: '+esc(baseline.get('reason'))+'</p></article>';continue
        body+='<div class="panels">'
        panels=[('input.png','Original'),('score-human.png','Human-confirmed textile'),('score-current_threadflo_surfaces.png','Current grouped surfaces'),('score-classical_visible_patches.png','Classical visible patches'),('score-sam2_surface_prompt_proposals.png','SAM2 surface proposals'),('score-human_decoration.png','Human decoration positives'),('score-current_decoration.png','Current decoration')]
        for file,label in panels:
            # HTML layers display exactly the same source pixels, avoiding external SVG href restrictions.
            base=f'gallery/{id}/input.png';overlay='' if file=='input.png' else f'<img class="mask" loading="lazy" src="gallery/{id}/{file}" alt="{esc(label)} masks">'
            body+=f'<figure><div class="overlay"><img loading="lazy" src="{base}" alt="{esc(label)} source photo">{overlay}</div><figcaption>{esc(label)}</figcaption></figure>'
        body+='</div><div class="per-image">'
        for name,r in rs.items():
            fg=r.get('foreground',{});sd=r.get('surface_discovery',{})
            body+='<p><strong>'+esc(name)+'</strong>: '+esc(r['status'])+' · IoU '+pct(fg.get('iou'))+' · patch recall '+pct(sd.get('surface_recall'))+' · leakage '+pct(fg.get('non_textile_leakage_ratio'))+'</p>'
        body+='</div><p>Diagnostic tags: '+esc(', '.join(baseline['failure_tags']) or 'None under the fixed diagnostic rules')+f'</p><a href="gallery/{id}/trace.json">Full component trace</a></article>'
    body+='</section><section><h2>Scoring protocol</h2><pre>'+esc(json.dumps(summary['protocol'],indent=2))+'</pre></section></main>'
    css='body{margin:0;background:#eef1f3;color:#17252d;font:15px system-ui}header{padding:28px;background:#152d37;color:white}h1{font-size:28px}main{max-width:1600px;margin:auto;padding:20px}section{background:white;padding:20px;margin:16px 0;border-radius:10px}p,li{line-height:1.6}.table{overflow:auto}table{border-collapse:collapse;font-size:13px}td,th{padding:10px;border:1px solid #d8e0e5;text-align:left}pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:12px}article{border-top:2px solid #d8e0e5;padding:20px 0;margin:15px 0}.panels{display:grid;grid-template-columns:repeat(7,minmax(120px,1fr));gap:8px}figure{margin:0;min-width:0}.overlay{position:relative}.overlay img{display:block;width:100%;height:auto}.overlay .mask{position:absolute;inset:0;width:100%;height:100%}figcaption{font-size:12px;margin-top:8px}.provenance{font-size:12px;color:#52646c}.per-image{font-size:13px}summary{cursor:pointer}@media(max-width:1000px){.panels{grid-template-columns:repeat(3,minmax(0,1fr))}}@media(max-width:500px){main{padding:8px}section{padding:12px}.panels{grid-template-columns:repeat(2,minmax(0,1fr))}header{padding:20px}h1{font-size:23px}}'
    document='<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+title+'</title><style>'+css+'</style></head><body>'+body+'</body></html>'
    for name in ('mask-report.html','report.html'):(folder/name).write_text(document)
    write_json(folder/'summary.json',summary)
    predictions=read_rows(folder/'threadflo-real-predictions.jsonl') if (folder/'threadflo-real-predictions.jsonl').exists() else []
    write_rows(folder/'results.jsonl',records+predictions)

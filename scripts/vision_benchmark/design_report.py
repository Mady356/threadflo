"""Measured design scorecard, transparent gaps, and per-surface galleries."""
import argparse
import html
import json
import numpy as np
from PIL import Image
from .core import read_rows,write_rows,write_json,run_folder,digest
from .design_benchmark import RUN,SOURCES
from .grounded_surfaces import file_inventory
from .design_measurements import masked_crop
from .candidates.grounded import mask_array

def esc(x):return html.escape(str(x))
def pct(x):return 'Not measured' if x is None else f'{x*100:.1f}%'
def pretty(value):return '<pre>'+esc(json.dumps(value,indent=2))+'</pre>'
def table(headers,rows):return '<div class="scroll"><table><tr>'+''.join('<th>'+esc(h)+'</th>' for h in headers)+'</tr>'+''.join('<tr>'+''.join('<td>'+str(v)+'</td>' for v in row)+'</tr>' for row in rows)+'</table></div>'

def neighbors_gallery(folder,rows):
    entries=[]
    for row in rows:
        if row['benchmark_partition']!='development':continue
        path=folder/'gallery'/row['source_image_id']/'design.json'
        if not path.exists():continue
        for surface in json.loads(path.read_text())['surfaces']:
            for region in surface['regions']:
                if region.get('visual_embedding'):entries.append((row,region))
    if len(entries)<2:return '',[]
    vectors=np.array([r['visual_embedding']['vector'] for _,r in entries]);vectors/=np.maximum(np.linalg.norm(vectors,axis=1,keepdims=True),1e-9)
    html='<section><h2>Nearest internal regions · qualitative only</h2><p>Development-only, fixed hash-selected queries. Neighbors are unreviewed visual similarity, NOT same motif or same design truth. Retrieval accuracy remains unmeasured.</p>'
    records=[]
    for i in sorted(range(len(entries)),key=lambda i:digest([entries[i][0]['source_image_id'],entries[i][1]['region_id']]))[:12]:
        row,region=entries[i];scores=vectors@vectors[i];pool=[j for j,(r,_) in enumerate(entries) if r['split_group_id']!=row['split_group_id']]
        nearest=sorted(pool,key=lambda j:(-scores[j],j))[:3];html+='<div class="images">';record={'query':[row['source_image_id'],region['region_id']],'neighbors':[]}
        for position,j in enumerate([i,*nearest]):
            r,reg=entries[j];id=r['source_image_id'];im=Image.open(folder/'gallery'/id/'input.png').convert('RGB');name=digest([id,reg['region_id']])[:24]+'.png';target=folder/'retrieval'/name;target.parent.mkdir(parents=True,exist_ok=True)
            if not target.exists():masked_crop(im,mask_array(reg['mask'],im.size)).save(target)
            label='Query' if position==0 else f'Neighbor {position} · cosine {scores[j]:.3f}'
            html+=f'<figure><img loading="lazy" src="retrieval/{name}" alt="{label}"><figcaption><a href="#photo-{id}">{label}</a></figcaption></figure>'
            if position:record['neighbors'].append({'image_id':id,'region_id':reg['region_id'],'cosine':float(scores[j]),'adjudicated':False})
        html+='</div>';records.append(record)
    return html+'</section>',records

def run(run_id=RUN):
    folder=run_folder(run_id);summary=json.loads((folder/'design-summary.json').read_text());protocol=json.loads((folder/'design-protocol.json').read_text())
    integrity={p.stem:file_inventory(run_folder(p.stem))==json.loads(p.read_text()) for p in (folder/'historical').glob('*.json')}
    if not all(integrity.values()):raise ValueError('Historical benchmark changed; investigate before reporting')
    summary['historical_integrity']=integrity
    v2=json.loads((run_folder('v2-grounded-surfaces')/'summary.json').read_text())
    summary['v2_decoration_comparison']={source:v2['holdout_decoration'][source] for source in SOURCES}
    public=json.loads((folder/'public-motif-training.json').read_text());summary['public_motif']=public
    summary['scorecard']={'Surface identity':summary['surface_identity']['status'],'Color':summary['design_tasks']['holdout']['ground_color_family']['status'],
      'Internal regions':'PARTIAL','Motif family':summary['design_tasks']['holdout']['motif_family']['status'],
      'Arrangement':summary['design_tasks']['holdout']['arrangement']['status'],'Density':summary['design_tasks']['holdout']['density']['status'],
      'Scale':summary['design_tasks']['holdout']['relative_scale']['status'],'Texture':'PARTIAL','Semantic garment role':'NOT_EVALUATED'}
    summary['training_decisions']={
      'color':'MAYBE — broad-family rules measured; ambiguity and lighting need broader labels before learned correction',
      'motif_family':'Small frozen DINO logistic head measured on public data; real transfer needs labels. No backbone fine-tuning justified.',
      'arrangement':'INSUFFICIENT_LABELS — no reliable motif localization or arrangement truth; geometry versus classifier remains undecided',
      'internal_regions':'PARTIAL — compare exhaustive regions and usefulness before choosing pretrained versus custom training',
      'texture':'Measurement descriptors available; no evidence yet justifies a semantic texture classifier'}
    summary['recommendation']='Keep v2 Grounding DINO → SAM2 as a benchmark proposal path. Resolve physical grouping first; treat per-surface color and frozen-head motif outputs as unreviewed hypotheses. Collect the targeted design/region labels before production or foundation fine-tuning.'
    scores=read_rows(folder/'design-scores.jsonl');by_score={r['image_id']:r for r in scores};rows=read_rows(folder/'source-real-manifest.jsonl');anns={a['image_id']:a for a in read_rows(folder/'source-surface-annotations.jsonl')};reviews={r['source_image_id']:r for r in read_rows(folder/'asset-reviews.jsonl')}
    body='<header><p>THREADFLO · BENCHMARK ONLY</p><h1>Visual design understanding · v3</h1><p>Unknown garment category does not block visual analysis. No global score. No production writes.</p></header><main>'
    body+='<section><h2>Decision and evidence limits</h2><p>'+esc(summary['recommendation'])+'</p><p>97 photographs from one PDF; unchanged 74 development / 23 holdout. Existing coarse assistant-origin masks and color names were human-confirmed. New motif, grouping, exhaustive-region and usefulness truth are not invented.</p>'+table(['Real-domain task','Status'],[[esc(k),esc(v)] for k,v in summary['scorecard'].items()])+'</section>'
    body+='<section><h2>Review queues</h2><p><a href="http://127.0.0.1:3042/">Physical grouping comes first · 40 development images</a></p><p><a href="http://127.0.0.1:3043/">Design review · 50 images, including 25 exhaustive-region targets</a></p><p>120 proposed motif pairs in 20 six-candidate pools. They are not labels or design identity evidence. Review fields stay blank until explicitly confirmed. Keep model suggestions hidden while labeling; candidate viewing is recorded.</p><details><summary>Selection and protocol</summary>'+pretty(protocol)+'</details></section>'
    body+='<section><h2>Surface grouping · DINOv2 / DINOv3</h2>'+pretty(summary['surface_identity'])+'<p>Predicted grouping remains a prerequisite risk: mixing textiles contaminates all downstream attributes. No DINOv3 checkpoint is available locally; it was not substituted or evaluated.</p></section>'
    for phase in ('development','holdout'):
        tasks=summary['design_tasks'][phase];body+='<section><h2>'+phase.title()+' · real visual tasks</h2>'
        body+=table(['Task','Status','Labeled patches','Macro-F1','Accuracy','Coverage','Abstention'],[[name,t['status'],t['n']]+[pct((t.get('end_to_end') or {}).get(k)) for k in ('macro_f1','accuracy','coverage','abstention_rate')] for name,t in tasks.items() if name!='accents'])
        body+='<p>Color uses explicit unambiguous mappings from reviewed color names, not synthetic RGB targets. Compound names are excluded. End-to-end scoring counts unmatched labeled patches as UNKNOWN; matched-only metrics are conditional. Public pattern scores are never pooled here.</p><details><summary>Per-class F1, confusion matrices, conditional color scores, accent results</summary>'+pretty(tasks)+'</details></section>'
        body+='<section><h2>'+phase.title()+' · internal-region proposals</h2>'+table(['Source','Partial-positive region recall','Proposals/image','Exhaustive precision','Exhaustive recall'],[[name,pct(v['partial_positive_recall']['mean']),round(v['proposals_per_image']['mean'],2) if v['proposals_per_image']['mean'] is not None else '—',pct(v['exhaustive_region_precision']['mean']),pct(v['exhaustive_region_recall']['mean'])] for name,v in summary['internal_regions'][phase].items()])+'<p>Partial legacy decoration labels measure overlap only. They are not exhaustive visual-design regions. Covering textile pixels does not prove useful decoration. Noise/usefulness require separate human ratings.</p></section>'
    body+='<section><h2>Public motif-family head · separate cohort</h2><p>Frozen existing DINOv2 embeddings + new logistic head. Public whole-image training; neutralized surface/region crop transfer is unvalidated. Checkered and plaid retain original labels but share the broad check_like output for this new task.</p>'+table(['Public holdout N','Forced macro-F1','Selective macro-F1','Coverage','Answered precision'],[[public['forced']['n'],pct(public['forced']['macro_f1']),pct(public['selective']['macro_f1']),pct(public['selective']['coverage']),pct(public['selective']['precision_when_answered'])]])+'<details><summary>Public class metrics, split counts and validation-only threshold</summary>'+pretty(public)+'</details></section>'
    body+='<section><h2>Unchanged v2 decoration reference · same holdout</h2>'+table(['Source','v2 positive region recall','v3 positive region recall'],[[source,pct(v2['holdout_decoration'][source]['region_recall']['mean']),pct(summary['internal_regions']['holdout'][source]['partial_positive_recall']['mean'])] for source in SOURCES])+'<p>These are positive-region overlaps, not usefulness. Do not choose a new configuration from holdout results; any further tuning requires a new protocol.</p></section>'
    body+='<section><h2>Usefulness, motif similarity and texture</h2>'+pretty({'usefulness':summary['region_usefulness'],'motif_similarity':summary['motif_similarity'],'texture':summary['texture'],'representative_color_error':summary['representative_color_error']})+'</section>'
    body+='<section><h2>Text sensitivity</h2>'+pretty(summary['text_sensitivity'])+'</section>'
    retrieval,neighbors=neighbors_gallery(folder,rows);body+=retrieval;write_json(folder/'qualitative-neighbors.json',{'status':'UNREVIEWED','index_type':'internal-region-visual-similarity','pairs':neighbors})
    body+='<section><h2>Visual gallery · all evaluated photos</h2><p>Surface → internal region → optional motif instances remain separate. No motif instance detector ran: colored internal-region overlays are NOT motif instance masks.</p>'
    for row in rows:
        id=row['source_image_id'];path=folder/'gallery'/id/'design.json'
        if not path.exists():continue
        prediction=json.loads(path.read_text());body+=f'<article id="photo-{id}"><h3>Photo {row["queue_position"]} · {esc(row["benchmark_partition"])}</h3><div class="images">'
        for name,label in [('input.png','Original pixels'),('score-grouped.png','Predicted textile surfaces'),('internal.png','Internal regions · not motif instances')]:
            body+=f'<figure><img loading="lazy" src="gallery/{id}/{name}" alt="{label}"><figcaption>{label}</figcaption></figure>'
        body+='</div>'
        for s in prediction['surfaces']:
            c=s['colors'];body+='<h4>'+esc(s['surface_id'])+' · predicted identity</h4><p>Ground candidate: '+esc(c['ground_family'])+' · quality: '+esc(c['quality'])+' · motif: '+esc(s['motif']['motif_family'])+' (public-head transfer, unvalidated)</p><div class="swatches">'
            for color in c['observed_color_distribution']:
                body+='<span><i style="background:'+esc(color['swatch'])+'"></i>'+esc(color['broad_family'])+' '+pct(color['relative_area'])+'</span>'
            body+='</div><p>Accents: '+esc(', '.join(sorted({x['broad_family'] for x in c['accent_colors']})) or 'No distinct candidate')+'. Arrangement / density / scale: unknown. Motif spacing: not evaluated.</p>'
            body+=table(['Internal region','Type candidate','Parent coverage','Motif hypothesis'],[[esc(r['region_id']),esc(r['region_type_candidate']),pct(r['coverage_ratio']),esc(r['motif_summary']['motif_family'])] for r in s['regions']])
        human=[]
        current={s['surface_id']:s for s in reviews.get(id,{}).get('surfaces',[])}
        for s in anns[id]['surfaces']:
            d=current.get(s['surface_id'],{}).get('design_review',{});label=str(s.get('ground_color_label') or 'unreviewed')
            human.append(s['surface_id']+': existing reviewed color '+label+'; new design '+(', '.join(f'{k}={v}' for k,v in d.items() if v is not None) if d.get('human_verified') else 'UNREVIEWED'))
        body+='<h4>Human description</h4><p>'+esc(' | '.join(human))+'</p><p>Failures: '+esc(', '.join(by_score.get(id,{}).get('failure_tags',[])) or 'No assessed-task errors; missing labels are not success')+f'</p><p><a href="gallery/{id}/design.json">Internal debug JSON · hierarchy, embeddings and provenance</a></p></article>'
    body+='</section><section><h2>Runtime and provenance</h2>'+pretty({'runtime_ms':summary['runtime'],'provenance':json.loads((folder/'algorithm-provenance.json').read_text()),'historical_integrity':integrity})+'<p>Original cached compute including initialization; no warm production latency claim. Grounding/SAM costs were measured in v2, not rerun here.</p></section>'
    body+='<section><h2>Training decisions and missing labels</h2>'+pretty(summary['training_decisions'])+'<p>Needed: physical group IDs; real motif/arrangement/density/scale truth; broad ground/accent confirmations; exhaustive internal regions and candidate usefulness; adjudicated motif pairs. No material/craft training, backbone fine-tuning, Qwen fine-tuning, or Product Passport promotion.</p></section></main>'
    css='*{box-sizing:border-box}body{margin:0;background:#edf1f4;color:#19313a;font:15px system-ui}header{background:#17323d;color:white;padding:28px}main{max-width:1400px;margin:auto;padding:20px}section{background:white;padding:22px;border-radius:10px;margin:18px 0}p{line-height:1.6}table{border-collapse:collapse;width:100%;font-size:13px}td,th{border:1px solid #d6e0e5;padding:10px;text-align:left}.scroll{overflow-x:auto}.images{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}figure{margin:0}img{width:100%;height:auto}article{border-top:2px solid #d6e0e5;padding-top:20px;margin-top:20px}pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:12px}summary{cursor:pointer;padding:12px 0}.swatches{display:flex;gap:12px;flex-wrap:wrap}.swatches span{display:flex;gap:5px;align-items:center}.swatches i{display:inline-block;width:28px;height:28px;border:1px solid #ccc}a{color:#126676}@media(max-width:600px){main{padding:8px}section{padding:12px}.images{grid-template-columns:1fr}}'
    (folder/'report.html').write_text('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Threadflo · Visual design v3</title><style>'+css+'</style></head><body>'+body+'</body></html>')
    write_json(folder/'summary.json',summary);write_rows(folder/'results.jsonl',scores);print(folder/'report.html');return summary

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--run-id',default=RUN);a=p.parse_args();run(a.run_id)

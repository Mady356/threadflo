"""Human-readable local report with explicit missing-data denominators."""
import argparse
import collections
import html
import json
from pathlib import Path
import numpy as np
from .core import OUT,read_rows,write_rows,write_json,validate_review,REVIEW,run_folder

def load(path,default=None):return json.loads(path.read_text()) if path.exists() else default
def stats(values):
    v=[x for x in values if x is not None]
    return {'n':len(v),'average_ms':float(np.mean(v)) if v else None,'p50_ms':float(np.percentile(v,50)) if v else None,'p95_ms':float(np.percentile(v,95)) if v else None}
def esc(x):return html.escape(str(x))
def pretty(x):return '<pre>'+esc(json.dumps(x,indent=2))+'</pre>'
def number(x):return 'not measured' if x is None else f'{100*x:.1f}%'
def matrix(m):
    if not m or not m.get('confusion_matrix'):return '<p>Not evaluated.</p>'
    labels=m['confusion_labels'];out='<table><caption>Rows: ground truth · columns: prediction</caption><tr><th></th>'+''.join('<th>'+esc(c)+'</th>' for c in labels)+'</tr>'
    for label,row in zip(labels,m['confusion_matrix']):out+='<tr><th>'+esc(label)+'</th>'+''.join('<td>'+str(n)+'</td>' for n in row)+'</tr>'
    return out+'</table>'

def run(run_id):
    if (run_folder(run_id)/'fingerprint-protocol.json').exists():
        from .fingerprint_report import report
        return report(run_id)
    if (run_folder(run_id)/'ground-truth-protocol.json').exists():
        from .ground_truth import report
        return report(run_id)
    if (run_folder(run_id)/'design-protocol.json').exists():
        from .design_report import run as design_report
        return design_report(run_id)
    if (run_folder(run_id)/'protocol.json').exists():
        from .grounded_report import run as grounded_report
        return grounded_report(run_id)
    folder=run_folder(run_id);folder.mkdir(parents=True,exist_ok=True)
    if (folder/'mask-summary.json').exists():
        from .score_report import render
        summary=load(folder/'mask-summary.json')
        render(folder,summary,read_rows(folder/'mask-scores.jsonl'),{r['source_image_id']:r for r in read_rows(folder/'real-manifest.jsonl')})
        print(folder/'report.html');return summary
    inventory=load(OUT/'results/inventory-v0/summary.json',{});prepared=load(OUT/'results/inventory-v0/manifests.json',{})
    results=[];training={};qwen={};traces=[];reviews=[]
    for dataset in ('ai4culture','indofashion'):
        training[dataset]=load(folder/f'{dataset}-training.json',{'status':'NOT_EVALUATED'})
        qwen[dataset]=load(folder/f'{dataset}-qwen-summary.json',{'status':'NOT_EVALUATED'})
        for suffix in ('predictions','qwen'):
            p=folder/f'{dataset}-{suffix}.jsonl'
            if p.exists():results+=read_rows(p)
    for p in sorted((folder/'gallery').glob('*/trace.json')):traces.append(load(p))
    p=folder/'threadflo-real-predictions.jsonl'
    if p.exists():results+=read_rows(p)
    p=folder/'manual-reviews.jsonl'
    if p.exists():reviews=[validate_review(r) for r in read_rows(p)]
    real_ids={r['source_image_id'] for r in read_rows(folder/'real-manifest.jsonl')} if (folder/'real-manifest.jsonl').exists() else set()
    reviewed=[r for r in reviews if r.get('reviewer') and r['source_image_id'] not in real_ids]
    quality_reviewed=[r for r in reviewed if r.get('surface_discovery') is not None]
    failure_counts=collections.Counter(tag for r in reviewed for tag in set(r.get('failure_tags',[])))
    automatic_failures=collections.Counter(tag for t in traces for tag in set(t.get('failures',[])))
    performance={}
    for stage in ('CLASSICAL','SAM_DINO_WALL','QWEN','CANONICAL_MAPPER','RESOLVER'):
        performance[stage]=stats([t.get('timings',{}).get(stage) for t in traces])
    for stage,key in [('SAM','sam2'),('DINO_PIPELINE','dinov2')]:
        runtime=[t.get('result',{}).get('runtime',{}).get(key,{}) or {} for t in traces]
        performance[stage]={**stats([r.get('inferMs') for r in runtime]),'failures':sum(bool(r.get('error')) for r in runtime),'init':stats([r.get('initMs') for r in runtime])}
    for model in ('dino_logistic','dino_mlp','qwen'):
        performance[model]={**stats([r.get('runtime_ms') if model=='qwen' else r.get('classifier_runtime_ms') for r in results if r['model']==model]),'not_evaluated':sum(r.get('status')=='NOT_EVALUATED' for r in results if r['model']==model),'failures':sum(r.get('status')=='INFERENCE_FAILURE' for r in results if r['model']==model)}
    performance['DINO_EMBEDDING_AMORTIZED']=stats([r.get('embedding_runtime_ms') for r in results if r['model']=='dino_logistic'])
    summary={'run_id':run_id,'production':False,'dataset_inventory':inventory,'manifests':prepared,'classifiers':training,'qwen':qwen,
      'real_photo_results':{'usable':0 if not inventory.get('threadflo-real',{}).get('valid_images') else 'manual eligibility required','status':'NOT_EVALUATED','reason':'No approved, labeled real product photographs; PDF excluded without extraction.'},
      'manual_review':{'reviewed':len(reviewed),'cohort':'gallery extremes plus 12 deterministic IndoFashion examples; NOT a prevalence sample', 'ratings':{k:dict(collections.Counter(r[k] for r in reviewed if r.get(k) is not None)) for k in REVIEW},'unsupported_claim_rate':sum(r['unsupported_claim'] for r in reviewed if r.get('unsupported_claim') is not None)/sum(r.get('unsupported_claim') is not None for r in reviewed) if any(r.get('unsupported_claim') is not None for r in reviewed) else None},
      'top_manual_failure_modes':[{'failure':tag,'count':count,'quality_reviewed_denominator':len(quality_reviewed),'fraction':count/len(quality_reviewed) if quality_reviewed else None} for tag,count in failure_counts.most_common()],
      'review_provenance':dict(collections.Counter(r['reviewer'] for r in reviewed)),
      'component_failures':dict(automatic_failures),'performance':performance,
      'text_sensitivity':load(folder/'text-sensitivity.json',{'status':'NOT_EVALUATED','reason':'No manually tagged text-occlusion pairs yet.'}),
      'recommendation':{'choice':1,'name':'collect better surface masks','reason':'No eligible real-photo benchmark exists. Collect consented shop photographs with surface masks and visibility labels before choosing a specialist or LoRA from external-domain scores.'}}
    from .pdf_report import build as pdf_report
    real_summary,real_html=pdf_report(folder,traces,results)
    if real_summary:
        summary['real_photo_results']=real_summary
        summary['recommendation']['reason']='Collect human-verified textile surface masks on approved real photos; category/pattern accuracy and domain degradation require separate adjudicated labels.'
    write_json(folder/'summary.json',summary)
    pipeline_rows=[{'model':'current_pipeline','source_image_id':t['id'],'timings':t.get('timings'), 'failure_tags':t.get('failures'), 'status':'INFERENCE_FAILURE' if 'PIPELINE_FAILURE' in t.get('failures',[]) else 'EVALUATED','surface_count':len(t.get('result',{}).get('surfaceAnalysis',{}).get('surfaces',[])),'qwen_status':t.get('qwenStatus'),'trace_path':f'gallery/{t["id"]}/trace.json'} for t in traces]
    write_rows(folder/'results.jsonl',results+pipeline_rows)
    body='<header><p>THREADFLO · RESEARCH ONLY · '+esc(run_id)+'</p><h1>What should vision learn next?</h1><p>Frozen DINO candidates. No production rollout. Missing measurements remain missing.</p></header><main>'
    body+='<section><h2>Dataset summary</h2><table><tr><th>Dataset</th><th>Valid images</th><th>Corrupt</th><th>Eligible train / validation / holdout</th></tr>'
    for name,item in inventory.items():
        splits=prepared.get('datasets',{}).get(name,{}).get('splits',{})
        body+=f'<tr><td>{esc(name)}</td><td>{item["valid_images"]}</td><td>{len(item["corrupt_images"])}</td><td>{splits.get("train",0)} / {splits.get("validation",0)} / {splits.get("holdout",0)}</td></tr>'
    body+='</table><p>AI4Culture includes 2,405 color images outside the pattern task. IndoFashion is research-only. Native-image inventory excludes PDFs; recovered assets are counted separately below.</p></section>'+real_html
    for dataset,t in training.items():
        if real_summary and not t.get('models'):continue
        selected=t.get('selection',{});split=selected.get('split_counts',{})
        body+='<section><h2>'+('Pattern' if dataset=='ai4culture' else 'Category')+' results</h2><p>Run selection: '+str(selected.get('images',0))+' images; '+str(selected.get('split_groups',0))+' groups. Train / validation / holdout: '+str(split.get('train',0))+' / '+str(split.get('validation',0))+' / '+str(split.get('holdout',0))+'. Per-class group cap: '+str(selected.get('per_class_group_cap') or 'none')+'.</p>'
        body+='<table><tr><th>Model</th><th>Forced macro-F1</th><th>Selective precision</th><th>Coverage</th><th>Abstention</th></tr>'
        for model,m in t.get('models',{}).items():body+='<tr><td>'+esc(model)+'</td>'+''.join('<td>'+number(v)+'</td>' for v in [m['forced']['macro_f1'],m['selective']['precision_when_answered'],m['selective']['coverage'],m['selective']['abstention_rate']])+'</tr>'
        q=qwen[dataset];qm=q.get('metrics_completed_only',{});body+='<tr><td>Qwen · '+esc(q.get('status'))+'</td>'+''.join('<td>'+number(qm.get(k))+'</td>' for k in ['macro_f1','precision_when_answered','coverage','abstention_rate'])+'</tr></table>'
        body+='<p>Qwen completed '+esc(q.get('evaluated',0))+' / '+esc(q.get('requested','unknown'))+' holdout images. Partial results are not full-holdout comparisons.</p>'
        for model,m in t.get('models',{}).items():body+='<details><summary>'+esc(model)+' · confusion and per-class metrics</summary>'+matrix(m['forced'])+pretty(m)+'</details>'
        body+='<details><summary>Qwen and matched-image comparison</summary>'+matrix(qm)+pretty(q)+'</details></section>'
    if not real_summary:body+='<section><h2>Real-photo results</h2>'+pretty(summary['real_photo_results'])+'<h2>Top failure modes</h2><p>Manual ratings are required for surface/color/unsupported-claim failures. Classifier errors are not automatic proof of segmentation failure.</p>'+pretty(summary['manual_review'])+pretty(summary['top_manual_failure_modes'])+'</section>'
    else:body+='<section><h2>External data: separate historical cohort</h2><p>No external evaluation was rerun or pooled with real-photo reviews. See the <a href="../v0-first/report.html">unchanged v0-first report</a> for external accuracy and failure counts.</p></section>'
    body+='<section><h2>Text sensitivity</h2>'+pretty(summary['text_sensitivity'])+'</section><section><h2>Component runtime (milliseconds)</h2>'+pretty(performance)+'</section>'
    selection=load(folder/'gallery-selection.json',{'cohorts':{}});by_id={t['id']:t for t in traces}
    body+='<section><h2>Visual failure gallery</h2><p>These groups rank classifier results, not manually verified full-pipeline quality. “Low confidence correct” is a partial-success proxy, not a human surface rating.</p>'
    for name,group in selection['cohorts'].items():
        body+='<h3>'+esc(name.replace('_',' '))+f' ({len(group)})</h3><div class="cards">'
        for r in group:
            id=r['source_image_id'];t=by_id.get(id,{});surface=t.get('result',{}).get('surfaceAnalysis',{})
            qs=[p for p in results if p['source_image_id']==id and p['model']=='qwen'];ds=[p for p in results if p['source_image_id']==id and p['model'].startswith('dino')]
            body+='<article><p class="id">'+esc(id)+'</p><div class="images">'+''.join(f'<figure><img loading="lazy" src="gallery/{id}/{file}" alt="{label}"><figcaption>{label}</figcaption></figure>' for file,label in [('input.png','Original'),('surface.svg','Surface proposals'),('decoration.svg','Decoration proposals')])+'</div><p>Ground truth: <b>'+esc(r['truth'])+'</b></p>'+''.join('<p>'+esc(p['model'])+': <b>'+esc(p['prediction'])+'</b> · forced '+esc(p['forced_prediction'])+' · '+number(p['confidence'])+'</p>' for p in ds)+'<p>Qwen: '+esc(qs[0].get('prediction') or qs[0].get('status') if qs else 'NOT_EVALUATED')+'</p><p>Threadflo surfaces: '+str(len(surface.get('surfaces',[])))+' · colors: '+esc(', '.join(s['observedPhotoColor']['dominantVisualFamily'] for s in surface.get('surfaces',[])))+'</p><p>Pattern arrangements: '+esc(', '.join(s['pattern']['arrangement'] for s in surface.get('surfaces',[])))+'</p><p>Failure tags: '+esc(', '.join(r['failure_tags']+t.get('failures',[])) or 'None automatically assigned; surface quality unreviewed')+'</p><details><summary>Canonical suggestions (not accepted)</summary>'+pretty(t.get('resolver',[]))+'</details>'+f'<a href="gallery/{id}/trace.json">Full stage trace</a></article>'
        body+='</div>'
    body+='</section><section><h2>Outcome-independent visual audit</h2><p>Assistant-assisted review of external IndoFashion images, not human ground truth and not real shop-photo performance. SAM masks were not manually rated.</p><div class="cards">'
    for review in quality_reviewed:
        id=review['source_image_id'];body+=f'<article><div class="images"><figure><img loading="lazy" src="gallery/{id}/input.png" alt="Audit original"></figure><figure><img loading="lazy" src="gallery/{id}/surface.svg" alt="Audit surface proposals"></figure><figure><img loading="lazy" src="gallery/{id}/decoration.svg" alt="Audit decoration proposals"></figure></div>'+pretty(review)+'</article>'
    body+='</div></section><section><h2>Decision</h2>'+pretty(summary['recommendation'])+'</section></main>'
    css='body{margin:0;background:#eef1f3;color:#17252d;font:15px system-ui}header{padding:48px;background:#152d37;color:white}h1{font-size:38px}main{max-width:1500px;margin:auto;padding:24px}section{background:white;padding:24px;margin:20px 0;border-radius:12px;overflow:auto}table{border-collapse:collapse}td,th{padding:10px;border:1px solid #dbe1e5;text-align:left}pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:12px}details{margin:14px 0}.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(360px,1fr));gap:18px}article{border:1px solid #d6dfe3;border-radius:8px;padding:12px;min-width:0}.images{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}figure{margin:0}img{width:100%;height:180px;object-fit:contain;background:#eee}figcaption{font-size:11px}.id{font:11px monospace}summary{cursor:pointer}@media(max-width:500px){main{padding:8px}.cards{grid-template-columns:1fr}section{padding:12px}header{padding:24px}h1{font-size:28px}}'
    (folder/'report.html').write_text('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Threadflo vision benchmark</title><style>'+css+'</style></head><body>'+body+'</body></html>')
    print(folder/'report.html');return summary

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--run-id',default='v0-first');run(p.parse_args().run_id)

"""Human-readable v2 report built from measured outputs, never invented scores."""
import argparse
import collections
import json
from pathlib import Path
import numpy as np
from PIL import Image,ImageDraw
from .core import read_rows,write_rows,write_json,run_folder,digest,ROOT
from .score_report import esc,pct
from .score_real import latency
from .grounded_surfaces import aggregate,file_inventory,validate_frozen
from .candidates.surface_rules import GROUPERS,DECORATORS

def mean(values):
    values=[v for v in values if v is not None]
    return {'n':len(values),'mean':float(np.mean(values)) if values else None}

def table(rows,headers):
    return '<div class="table"><table><thead><tr>'+''.join('<th>'+esc(h)+'</th>' for h in headers)+'</tr></thead><tbody>'+''.join('<tr>'+''.join('<td>'+str(v)+'</td>' for v in row)+'</tr>' for row in rows)+'</tbody></table></div>'

def surface_table(entries):
    def cell(items,section,key):
        statistic=mean([r.get(section,{}).get(key) for r in items])
        return pct(statistic['mean'])+f' <small>(n={statistic["n"]})</small>'
    rows=[]
    for name,items in entries.items():
        rows.append([esc(name),len(items)]+[cell(items,section,key) for section,key in
          [('foreground','iou'),('foreground','dice'),('surface_discovery','surface_recall'),('surface_discovery','surface_precision'),
           ('surface_discovery','merge_rate'),('surface_discovery','oversegmentation_rate'),('foreground','non_textile_leakage_ratio'),
           ('foreground','background_leakage_ratio'),('foreground','person_leakage_ratio')]]+
          [f'{mean([r.get("proposal_count",r.get("predicted_masks")) for r in items])["mean"]:.2f}' if items else '—'])
    return table(rows,['Output','N','FG IoU','Dice','Patch recall','Patch precision','Geometric merge','Geometric split','Non-textile leakage','Explicit background','Explicit person','Proposals'])

def flags(baseline,candidate,tags,decoration=None):
    bf=baseline['foreground'];cf=candidate['foreground'];bs=baseline['surface_discovery'];cs=candidate['surface_discovery'];out=[]
    if bf['background_leakage_ratio'] is not None and cf['background_leakage_ratio'] is not None and bf['background_leakage_ratio']-cf['background_leakage_ratio']>=.05:out.append('FIXED_BACKGROUND')
    if (bf['non_textile_leakage_ratio'] or 0)-(cf['non_textile_leakage_ratio'] or 0)>=.05:out.append('REDUCED_NON_TEXTILE_LEAKAGE')
    if cs['surface_recall']>bs['surface_recall']:out.append('FIXED_MISSED_SURFACE')
    if (cs['merge_rate'] or 0)<(bs['merge_rate'] or 0):out.append('FIXED_SURFACE_MERGE')
    if (cs['oversegmentation_rate'] or 0)>(bs['oversegmentation_rate'] or 0):out.append('CAUSED_EXTRA_SPLIT')
    if cs['miss_rate']>0:out.append('MISSED_TEXTILE')
    if cs['surface_recall']<1 and 'folded_textile' in tags:out.append('FAILED_ON_FOLDED')
    if cs['surface_recall']<1 and 'multi_surface' in tags:out.append('FAILED_ON_MULTI_SURFACE')
    if decoration and (decoration['missed_region_rate'] or 0)>0:out.append('FAILED_ON_DECORATION')
    return out

def run(run_id):
    folder=run_folder(run_id);protocol=validate_frozen(folder)
    freeze=json.loads((folder/'selected-config.json').read_text()) if (folder/'selected-config.json').exists() else None
    records=read_rows(folder/'grounded-results.jsonl') if (folder/'grounded-results.jsonl').exists() else []
    posts=[]
    for phase in ('development','holdout'):
        if (folder/f'postprocess-{phase}.jsonl').exists():posts+=read_rows(folder/f'postprocess-{phase}.jsonl')
    baseline=read_rows(folder/'baseline-revalidated.jsonl');assets={r['source_image_id']:r for r in read_rows(folder/'real-manifest.jsonl')}
    original=run_folder(protocol['source_run'])
    reviews={r['source_image_id']:r for r in read_rows(original/'asset-reviews.jsonl')}
    historical=json.loads((folder/'historical-integrity.json').read_text())
    unchanged=file_inventory(original)==historical['files']
    if not unchanged:raise ValueError('Historical run changed since snapshot; investigate before reporting')
    summary={'run_id':run_id,'protocol':protocol,'selected_config':freeze,'grounded':aggregate(records),
             'historical_integrity_pass':unchanged,'production_changes':False,'fine_tuning':False,
             'physical_grouping':'NOT_ASSESSED: zero explicit human physical-surface IDs in frozen truth',
             'decorative_precision':'NOT_ASSESSED: non-exhaustive positive labels',
             'readiness':{'dinov3':'Adapter prepared, checkpoint not provisioned, NOT_EVALUATED',
                          'sam3':'Official CUDA package prepared, not built or run, NOT_EVALUATED'}}
    setup_attempts=[]
    for path in sorted((folder/'development-attempts').glob('*.jsonl')):setup_attempts+=read_rows(path)
    summary['attempt_history']={'setup_failures':len(setup_attempts),
        'setup_failure_reasons':dict(collections.Counter(r.get('reason') for r in setup_attempts)),
        'final_proposal_failures':sum(r['status']!='EVALUATED' for r in records),
        'postprocess_failures':sum(r['status']!='EVALUATED' for r in posts)}
    summary['timing_context']='Development includes a brief concurrent cache-warming trial. Holdout inference is sequential. No controlled isolated speedup claim.'
    summary['benchmark_code_sha256']={str(p.relative_to(ROOT)):digest(p.read_bytes()) for p in
        sorted((ROOT/'scripts/vision_benchmark').rglob('*.py'))}
    group_path=folder/'grouping-human-scores.jsonl'
    human_groups=read_rows(group_path) if group_path.exists() else []
    summary['supplemental_human_grouping']={name:{
        'scored_images':len([r for r in human_groups if r['grouper']==name and r['physical_identity']['status']=='EVALUATED']),
        **{metric:mean([r['physical_identity'][metric] for r in human_groups if r['grouper']==name]) for metric in ('precision','recall','f1')},
        'partition':'development','holdout':'NOT_ASSESSED',
        'limitation':'Supplemental human IDs; original polygon geometry unchanged; pair scores conditional on matched raw patches'} for name in GROUPERS}
    for phase in ('development','holdout'):
        ok=[r for r in posts if r['partition']==phase and r['status']=='EVALUATED']
        summary[phase+'_grouping']={name:{section:{key:mean([r['grouping'][name][section].get(key) for r in ok]) for key in
             ('iou','dice','non_textile_leakage_ratio') if section=='foreground'} for section in ('foreground',)} for name in GROUPERS}
        # Include every grouping diagnostic, not only union scores.
        for name in GROUPERS:
            summary[phase+'_grouping'][name]['surface_discovery']={key:mean([r['grouping'][name]['surface_discovery'][key] for r in ok]) for key in ('surface_precision','surface_recall','merge_rate','oversegmentation_rate')}
            summary[phase+'_grouping'][name]['physical_identity']={'precision':None,'recall':None,'f1':None,'reason':summary['physical_grouping']}
        summary[phase+'_decoration']={name:{key:mean([r['decoration'][name].get(key) for r in ok]) for key in
            ('region_recall','region_precision','matched_iou','pixel_recall','pixel_precision','proposal_count','useful_region_rate','noisy_region_rate','missed_region_rate','parent_positive_pixel_coverage','region_recall_ceiling_from_parent')}
            for name in ('current_classical',*DECORATORS)}
        summary[phase+'_postprocess_runtime']={'pair_features':latency([r['runtime']['pair_features_ms'] for r in ok]),
            'dense_dino_initialization':latency([r['runtime']['dense_dino']['init_ms'] for r in ok]),
            'dense_dino_inference':latency([r['runtime']['dense_dino']['inference_ms'] for r in ok]),
            'grouping':{name:latency([r['runtime']['grouping_ms'][name] for r in ok]) for name in GROUPERS},
            'decoration':{name:latency([r['runtime']['decoration_ms'][name] for r in ok]) for name in DECORATORS},
            'total_postprocess':latency([r['runtime']['total_ms'] for r in ok])}
    hold=[r for r in records if r['partition']=='holdout' and r['status']=='EVALUATED']
    by_baseline={(r['source_image_id'],r['model']):r for r in baseline}
    by_post={r['image_id']:r for r in posts if r['status']=='EVALUATED'}
    failure_cases={}
    for r in hold:
        id=r['image_id'];decor=by_post.get(id,{}).get('decoration',{}).get('hybrid')
        failure_cases[id]=flags(by_baseline[id,'current_threadflo_surfaces'],r,reviews.get(id,{}).get('photo_types',[]),decor)
    summary['holdout_failure_counts']=dict(collections.Counter(tag for tags in failure_cases.values() for tag in tags))
    summary['by_image_form']={}
    for tag in sorted({t for id in assets for t in reviews.get(id,{}).get('photo_types',[])}):
        subset=[r for r in hold if tag in reviews.get(r['image_id'],{}).get('photo_types',[])]
        summary['by_image_form'][tag]={'n':len(subset),'status':'DESCRIPTIVE' if len(subset)>=5 else 'INSUFFICIENT_N',
          'iou':mean([r['foreground']['iou'] for r in subset]) if len(subset)>=5 else None,
          'patch_recall':mean([r['surface_discovery']['surface_recall'] for r in subset]) if len(subset)>=5 else None}
    summary['training_decisions']={
      'surface_proposal':'MAYBE — this comparison alone does not justify training; compare remaining pretrained candidate if proposal gaps remain',
      'surface_grouping':'MAYBE — explicit physical-identity labels needed before judging rules or learned grouping',
      'decorative_region_discovery':'MAYBE — exhaustive internal-region/usefulness labels needed before a training decision',
      'pattern_classification':'MAYBE — real-domain pattern labels needed; no new pattern experiment here',
      'category':'MAYBE — real-domain category labels needed; external results do not establish real-domain sufficiency'}
    summary['recommendation']='INCOMPLETE: wait for the frozen holdout and postprocessing runs'
    if len(hold)==23 and sum(r['partition']=='holdout' and r['status']=='EVALUATED' for r in posts)==23:
        base=[by_baseline[r['image_id'],'sam2_surface_prompt_proposals'] for r in hold]
        delta_iou=np.mean([r['foreground']['iou']-b['foreground']['iou'] for r,b in zip(hold,base)])
        delta_recall=np.mean([r['surface_discovery']['surface_recall']-b['surface_discovery']['surface_recall'] for r,b in zip(hold,base)])
        delta_leak=np.mean([(r['foreground']['non_textile_leakage_ratio'] or 0)-(b['foreground']['non_textile_leakage_ratio'] or 0) for r,b in zip(hold,base)])
        summary['paired_vs_existing_sam']={'foreground_iou_delta':float(delta_iou),'patch_recall_delta':float(delta_recall),'leakage_delta':float(delta_leak)}
        delta_merge=np.mean([(r['surface_discovery']['merge_rate'] or 0)-(b['surface_discovery']['merge_rate'] or 0) for r,b in zip(hold,base)])
        delta_split=np.mean([(r['surface_discovery']['oversegmentation_rate'] or 0)-(b['surface_discovery']['oversegmentation_rate'] or 0) for r,b in zip(hold,base)])
        original_runtime=json.loads((folder/'baseline-mask-summary.json').read_text())['runtime']['total']['mean_ms']
        candidate_compute=np.mean([r['runtime']['grounding_inference_ms']+r['runtime']['sam_inference_ms'] for r in hold])
        full_compute=np.mean([sum(r['runtime'][k] for k in ('grounding_init_ms','grounding_inference_ms','sam_init_ms','sam_inference_ms'))+
                              by_post[r['image_id']]['runtime']['total_ms'] for r in hold])
        summary['holdout_candidate_runtime']={
            'recorded_component_sum':latency([sum(r['runtime'][k] for k in ('grounding_init_ms','grounding_inference_ms','sam_init_ms','sam_inference_ms'))+
                by_post[r['image_id']]['runtime']['total_ms'] for r in hold]),
            'warm_end_to_end':None,
            'limitation':'Recorded component sum includes initialization and all rule experiments; no warm end-to-end pipeline was measured.'}
        summary['paired_vs_existing_sam'].update(merge_delta=float(delta_merge),split_delta=float(delta_split),
            proposal_compute_mean_ms=float(candidate_compute),baseline_total_historical_ms=original_runtime,
            total_candidate_component_sum_mean_ms=float(full_compute),
            total_note='Sum of recorded detector/SAM init+inference and complete postprocessing compute; not cache-hit wall time or a controlled fresh end-to-end timing')
        differences=np.asarray([r['foreground']['iou']-b['foreground']['iou'] for r,b in zip(hold,base)])
        rng=np.random.default_rng(20261007)
        bootstrap=rng.choice(differences,size=(2000,len(differences)),replace=True).mean(1)
        summary['paired_vs_existing_sam']['iou_delta_bootstrap_95pct']=np.quantile(bootstrap,[.025,.975]).tolist()
        summary['paired_vs_existing_sam']['uncertainty_note']='Paired image bootstrap within this one-PDF curated cohort; not cross-shop generalization'
        useful=(delta_iou>=.03 or delta_recall>=.1) and delta_leak<=.05 and delta_recall>=-.05 and delta_merge<=.1 and delta_split<=.1 and full_compute<=3*original_runtime
        summary['recommendation']=('B — Retain Grounding DINO + SAM2 as a proposal candidate and collect physical-surface grouping labels next; no production promotion.' if useful else
          'C — Grounding DINO does not improve proposal quality enough over existing SAM2 under this protocol; keep production unchanged and test official SAM3 next.')
    body='<header><h1>Threadflo · Grounded surfaces v2</h1><p>Same 97 reviewed photos · 74 development / 23 holdout · no training or production changes</p></header><main>'
    body+='<section><h2>Decision and limits</h2><p>'+esc(summary['recommendation'])+'</p><p>Human-confirmed assistant-origin coarse polygons, one source PDF. Geometric merge/split diagnostics are not physical-identity grouping accuracy. Decoration truth is partial: recall is measurable, precision and usefulness are not.</p><p>Baseline inference is reused unchanged and its metrics revalidated exactly; baseline runtimes are historical, not a fresh timing measurement. All candidates receive pixels and fixed developer prompts only. No OCR, PDF text, source names or annotation input.</p><details><summary>Failures and setup attempts</summary><pre>'+esc(json.dumps(summary['attempt_history'],indent=2))+'</pre></details></section>'
    for phase in ('development','holdout'):
        body+='<section><h2>'+phase.title()+' · proposals</h2>'
        entries={name:[r for r in baseline if r['partition']==phase and r['model']==name and r['status']=='EVALUATED'] for name in ('current_threadflo_surfaces','sam2_surface_prompt_proposals')}
        for prompt in sorted({r['prompt_id'] for r in records if r['partition']==phase}):
            entries['Grounding '+prompt+' → SAM2']=[r for r in records if r['partition']==phase and r['prompt_id']==prompt and r['status']=='EVALUATED']
        body+=surface_table(entries)
        body+='<p>Explicit person/background columns are Not assessed when no corresponding negative masks exist; non-textile leakage is a separate union-mask measurement.</p></section>'
    body+='<section><h2>Frozen development choice</h2><pre>'+esc(json.dumps(freeze,indent=2))+'</pre></section>'
    for phase in ('development','holdout'):
        ok=[r for r in posts if r['partition']==phase and r['status']=='EVALUATED']
        body+='<section><h2>'+phase.title()+' · grouping rules</h2>'+surface_table({name:[r['grouping'][name] for r in ok] for name in GROUPERS})
        body+='<p>All physical pairwise precision/recall/F1 remain NOT ASSESSED. Current-threadflo-grouper here ports its compatibility thresholds onto new mask means; the unchanged production output is shown separately above. Displayed color+DINO+texture grouping was fixed in advance, not selected as a winner.</p>'
        body+='<h3>Background-rejection ablation</h3>'+surface_table({'Grounded masks ∩ baseline textile support':[r['background_rejection'] for r in ok]})+'</section>'
        body+='<section><h2>'+phase.title()+' · internal decorative regions</h2>'
        body+=table([[name]+[pct(summary[phase+'_decoration'][name][key]['mean']) for key in ('region_recall','matched_iou','pixel_recall','region_precision','pixel_precision','useful_region_rate','noisy_region_rate')]+[str(round(summary[phase+'_decoration'][name]['proposal_count']['mean'],2)) if ok else '—'] for name in ('current_classical',*DECORATORS)],
            ['Source','Region recall','Matched IoU','Pixel recall','Region precision','Pixel precision','Useful rate','Noise rate','Mean proposals'])
        body+='<p>New partitions run only inside predicted grouped textile masks. They remain neutral internal regions, never root textile surfaces. Plain fields and folds can also form clusters. Matched IoU is conditional on a successful match.</p></section>'
    body+='<section><h2>Failure-specific examples</h2><pre>'+esc(json.dumps(summary['holdout_failure_counts'],indent=2))+'</pre><p>FIXED_MISSED_SURFACE means improved patch recall, not necessarily perfect recall. Folded/multi-surface flags require existing human-confirmed image-form tags. FIXED_BACKGROUND requires explicit negative-background annotations.</p><h3>Performance by reviewed image form</h3><pre>'+esc(json.dumps(summary['by_image_form'],indent=2))+'</pre></section>'
    body+='<section><h2>Every holdout photograph</h2><p>Same-image overlays, queue order. No surrounding PDF text is rendered. Colored masks across columns do not imply correspondence.</p>'
    for r in sorted(hold,key=lambda r:assets[r['image_id']]['queue_position']):
        id=r['image_id'];row=assets[id];target=folder/'gallery'/id
        detection=json.loads((folder/'candidates'/id/f'{r["prompt_id"]}.json').read_text())['detection']
        with Image.open(target/'input.png') as im:boxes=Image.new('RGBA',im.size)
        draw=ImageDraw.Draw(boxes)
        for box in detection['kept']:draw.rectangle(box['box'],outline=(255,30,130,255),width=3)
        boxes.save(target/'score-grounding-boxes.png')
        body+=f'<article id="photo-{id}"><h3>Queue {row["queue_position"]}</h3><p>{esc(row["source_file"])} · page {row["source_page"]} · image {row["pdf_image_index"]}</p><div class="panels">'
        for name,label in [('input.png','Original'),('score-human.png','Human textile'),('score-current_threadflo_surfaces.png','Current Threadflo'),('score-grounding-boxes.png','Grounding DINO boxes'),('score-grounded.png','Grounded SAM2 masks'),('score-grouped.png','Grouped surfaces'),('score-decor-hybrid.png','Internal regions')]:
            exists=(target/name).exists()
            layer='' if name=='input.png' or not exists else f'<img class="mask" loading="lazy" src="gallery/{id}/{name}" alt="{esc(label)} overlay">'
            body+=f'<figure><div class="overlay"><img loading="lazy" src="gallery/{id}/input.png" alt="Product photo">{layer}</div><figcaption>{esc(label)}'+(' · NOT EVALUATED' if not exists else '')+'</figcaption></figure>'
        body+='</div>'+surface_table({'Current':[by_baseline[id,'current_threadflo_surfaces']],'Grounded':[r],
                    **({'Grouped':[by_post[id]['grouping']['color_dino_texture']]} if id in by_post else {})})
        body+='<p>'+esc(', '.join(failure_cases[id]) or 'No listed diagnostic flags')+'</p><details><summary>Timings, boxes and annotation-limited decoration scores</summary><pre>'+esc(json.dumps({'runtime':r['runtime'],'boxes':detection['kept'],'decoration':by_post.get(id,{}).get('decoration')},indent=2))+'</pre></details></article>'
    body+='</section><section><h2>Largest foreground gains / regressions</h2>'
    ranked=sorted(hold,key=lambda r:r['foreground']['iou']-by_baseline[r['image_id'],'current_threadflo_surfaces']['foreground']['iou'])
    for label,items in [('Largest gains',list(reversed(ranked[-5:]))),('Largest regressions',ranked[:5])]:
        body+='<h3>'+label+'</h3><ul>'+''.join(f'<li><a href="#photo-{r["image_id"]}">Queue {assets[r["image_id"]]["queue_position"]}</a> · ΔIoU {r["foreground"]["iou"]-by_baseline[r["image_id"],"current_threadflo_surfaces"]["foreground"]["iou"]:+.3f}</li>' for r in items)+'</ul>'
    body+='</section><section><h2>Runtime</h2><p>Initialization and inference are separate. Cached component measurements describe original computation. Wall times with cache hits are not uncached end-to-end latency. Existing SAM2 reloads per refinement call, so no warm-model SAM claim is made.</p><details><summary>All timings and denominators</summary><pre>'+esc(json.dumps({'proposal':summary['grounded'],'development_post':summary['development_postprocess_runtime'],'holdout_post':summary['holdout_postprocess_runtime'],'candidate_total':summary.get('holdout_candidate_runtime')},indent=2))+'</pre></details></section>'
    body+='<section><h2>Supplemental human grouping review</h2><pre>'+esc(json.dumps(summary['supplemental_human_grouping'],indent=2))+'</pre></section>'
    body+='<section><h2>Readiness and training decisions</h2><pre>'+esc(json.dumps({'readiness':summary['readiness'],'training':summary['training_decisions']},indent=2))+'</pre><p><a href="http://127.0.0.1:3042/">Open local 40-image physical-grouping review queue</a>. Assign group IDs to textile polygons only. Original benchmark truth remains frozen.</p></section></main>'
    css='*{box-sizing:border-box}body{margin:0;background:#edf1f4;color:#19313a;font:14px system-ui}header{background:#17323d;color:white;padding:30px}h1{font-size:28px}main{max-width:1700px;margin:auto;padding:20px}section{padding:20px;background:white;border-radius:10px;margin:16px 0}p{line-height:1.6}.table{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:12px}td,th{padding:9px;border:1px solid #d6e0e5;text-align:left}pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:12px}.panels{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:8px}figure{margin:0;min-width:0}.overlay{position:relative}.overlay img{display:block;width:100%;height:auto}.overlay .mask{position:absolute;inset:0;height:100%}figcaption{font-size:12px;margin:8px 0}article{border-top:2px solid #dde5e9;margin-top:20px;padding-top:14px}summary{cursor:pointer;padding:10px 0}a{color:#136578}@media(max-width:1000px){.panels{grid-template-columns:repeat(3,minmax(0,1fr))}}@media(max-width:600px){main{padding:8px}section{padding:12px}.panels{grid-template-columns:repeat(2,minmax(0,1fr))}header{padding:20px}h1{font-size:23px}}'
    (folder/'report.html').write_text('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Threadflo · Grounded surfaces v2</title><style>'+css+'</style></head><body>'+body+'</body></html>')
    write_json(folder/'summary.json',summary);write_rows(folder/'results.jsonl',baseline+records+posts)
    print(json.dumps({'report':str(folder/'report.html'),'holdout':len(hold),'decision':summary['recommendation']},indent=2))
    return summary

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--run-id',default='v2-grounded-surfaces');a=p.parse_args();run(a.run_id)

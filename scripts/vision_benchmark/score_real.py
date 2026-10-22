"""Score unchanged, pixels-only pipeline traces against human-confirmed real masks.

No annotations are passed to inference. This module only consumes saved traces.
"""
import argparse
import collections
import json
import numpy as np
from PIL import Image
from .core import ROOT,digest,image_path,model_pixels,read_rows,run_folder,write_json,write_rows
from .bakeoff_metrics import polygon_mask,foreground,instances,require_human_benchmark

PROTOCOL={
 'version':'real-mask-scoring-v1','instance_iou_threshold':.5,'merge_split_truth_overlap':.1,
 'annotations':'assistant-origin coarse polygons, explicitly confirmed by human; not independent blind delineation',
 'ignore_policy':'text_overlay and uncertain excluded; explicit person/background remain negatives and override overlapping textile polygons',
 'foreground':'union of predicted masks versus union of annotated visible textile patches',
 'instance_unit':'annotated visible patch; current grouped-surface proposals are not physical textile identity truth',
 'decorative':'partial positive annotations only: recall and positive-label overlap; precision/usefulness/noise not assessable',
 'aggregation':'per-image macro mean with non-null denominator; no pooling with external datasets',
 'duplicate_policy':'one split_group_id and image hash per observation',
 'interaction':'automatic; no human boxes or masks supplied to model',
 'selection':'pre-existing queue partitions, no tuning, no winner selected from holdout',
 'cohort_limit':'One source PDF, curated queue including 16 prior audit examples; not population prevalence or an independent multi-shop test',
 'diagnostics':{'NON_TEXTILE_LEAKAGE':'>10% of predicted foreground outside truth',
                'SURFACE_MISSED':'one or more unmatched visible patches at IoU 0.5',
                'SURFACE_MERGED':'one prediction covers >=10% of each of multiple truth patches',
                'SURFACE_OVERSEGMENTED':'multiple predictions each cover >=10% of a truth patch'},
}
VIEWS=['current_threadflo_surfaces','classical_visible_patches','sam2_surface_prompt_proposals']

def union(masks,shape):
    return np.logical_or.reduce(masks) if masks else np.zeros(shape,dtype=bool)

def decode_mask(region,size):
    m=region.get('mask')
    if not m or m.get('encoding')!='row_runs':raise ValueError('Missing row-run mask; bounding boxes are not masks')
    if (m['width'],m['height'])!=size:raise ValueError('Mask dimensions do not match source')
    out=np.zeros((size[1],size[0]),bool)
    for row in m['runs']:
        if len(row)!=3 or any(not isinstance(v,int) for v in row):raise ValueError('Invalid RLE row')
        y,x1,x2=row
        if not (0<=y<size[1] and 0<=x1<=x2<size[0]):raise ValueError('RLE outside source image')
        out[y,x1:x2+1]=True
    return out

def ground_truth(annotation):
    size=(annotation['width'],annotation['height']);shape=(size[1],size[0])
    regions=annotation.get('ignore_regions',[])
    ignores=union([polygon_mask(r,size) for r in regions if r['region_label'] in ('text_overlay','uncertain')],shape)
    negatives={key:union([polygon_mask(r,size) for r in regions if r['region_label']==key],shape)
               for key in ('person','background')}
    excluded=ignores|negatives['person']|negatives['background']
    masks=[polygon_mask(r,size)&~excluded for r in annotation['surfaces']]
    if any(not m.any() for m in masks):raise ValueError('Textile polygon empty after ignore/negative masks')
    decor=[polygon_mask(r,size)&~excluded for r in annotation.get('decorative_regions',[])]
    return masks,[m for m in decor if m.any()],ignores,negatives

def regions_for(result,view):
    regions=result['regions'];lookup={r['id']:r for r in regions}
    sam=lambda r:'sam2' in r['model']['id']
    if view=='current_threadflo_surfaces':return [r for r in regions if r['kind']=='surface' and not sam(r)]
    if view=='classical_visible_patches':return [r for r in regions if r['kind']=='surface_patch' and not sam(r)]
    if view=='sam2_surface_prompt_proposals':
        # Do not mix SAM decoration prompts with its whole-surface prompts.
        return [r for r in regions if sam(r) and lookup.get(r.get('parentId'),{}).get('kind')=='surface']
    raise ValueError('Unknown view')

def summary_values(records,key):
    values=[r[key] for r in records if isinstance(r.get(key),(float,int)) and r[key] is not None]
    return {'n':len(values),'mean':float(np.mean(values)) if values else None}

def latency(values):
    values=[float(v) for v in values if v is not None]
    return {'n':len(values),'mean_ms':float(np.mean(values)) if values else None,
            'p50_ms':float(np.percentile(values,50)) if values else None,
            'p95_ms':float(np.percentile(values,95)) if values else None}

def score_image(row,annotation,trace,folder):
    size=(annotation['width'],annotation['height']);shape=(size[1],size[0])
    result=trace['result'];photo=folder/'gallery'/row['source_image_id']/'input.png'
    if row['sha256']!=annotation['image_sha256']:raise ValueError('Annotation image hash mismatch')
    if digest(image_path(row).read_bytes())!=row['sha256']:raise ValueError('Source asset changed')
    if result['image']['sha256']!=digest(photo.read_bytes()):raise ValueError('Trace input hash mismatch')
    with Image.open(photo) as im:
        if im.size!=size or im.convert('RGB').tobytes()!=model_pixels(row).tobytes():raise ValueError('Inference used different pixels')
    truth,decor_truth,ignore,negative=ground_truth(annotation);valid=~ignore
    records=[];overlays={};gt_union=union(truth,shape)
    for view in VIEWS:
        record={'dataset':'threadflo-real','source_image_id':row['source_image_id'],'image_sha256':row['sha256'],
                'split_group_id':row['split_group_id'],'partition':row['benchmark_partition'],'model':view,
                'interaction':'automatic','status':'EVALUATED','protocol':PROTOCOL['version']}
        sam=result.get('runtime',{}).get('sam2')
        if view.startswith('sam2') and (not sam or sam.get('error')):
            records.append({**record,'status':'INFERENCE_FAILURE' if sam else 'NOT_EVALUATED',
                            'reason':sam['error'] if sam else 'SAM runtime absent'});continue
        pred=[decode_mask(r,size) for r in regions_for(result,view)]
        fg=foreground(union(pred,shape),gt_union,ignore,
                      negative['background'] if negative['background'].any() else None,
                      negative['person'] if negative['person'].any() else None)
        fg['non_textile_leakage_ratio']=1-fg['precision'] if fg['precision'] is not None else None
        record['foreground']=fg
        record['surface_discovery']=instances(pred,truth,valid)
        record['predicted_masks']=len(pred);record['annotated_patches']=len(truth)
        record['ignored_pixels']=int(ignore.sum());record['evaluated_pixels']=int(valid.sum())
        tags=[]
        if (fg['non_textile_leakage_ratio'] or 0)>.1:tags.append('NON_TEXTILE_LEAKAGE')
        for key,tag in [('miss_rate','SURFACE_MISSED'),('merge_rate','SURFACE_MERGED'),('oversegmentation_rate','SURFACE_OVERSEGMENTED')]:
            if record['surface_discovery'][key]:tags.append(tag)
        record['failure_tags']=tags;records.append(record);overlays[view]=pred
    # All current decoration proposals are measured once, not attributed to SAM/DINO.
    decor_pred=[decode_mask(r,size) for r in result['regions'] if r['kind'] in ('decorative_region','motif','border_band') and 'sam2' not in r['model']['id']]
    dm=instances(decor_pred,decor_truth,valid)
    for r in records:
        if r['model']=='current_threadflo_surfaces':
            r['decorative_positive_labels']={'annotated_regions':len(decor_truth),'predicted_regions':len(decor_pred),
              'region_recall':dm['surface_recall'],'mean_matched_iou':dm['mean_matched_iou'],
              'positive_pixel_recall':float((union(decor_pred,shape)&union(decor_truth,shape)&valid).sum()/(union(decor_truth,shape)&valid).sum()) if decor_truth else None,
              'matched_regions':len(dm['matches']),'precision':None,'useful_region_rate':None,'noisy_region_rate':None,
              'limitation':'Non-exhaustive coarse positive annotations; no negative usefulness labels'}
    overlays['human']=truth;overlays['human_decoration']=decor_truth;overlays['current_decoration']=decor_pred
    return records,overlays

def overlay(folder,id,name,masks):
    target=folder/'gallery'/id;source=target/'input.png'
    with Image.open(source) as im:size=im.size
    pixels=np.zeros((size[1],size[0],4),np.uint8)
    colors=[(0,174,239),(244,65,143),(255,184,0),(99,84,240),(55,196,117),(244,109,41)]
    for i,mask in enumerate(masks):pixels[mask]=(*colors[i%len(colors)],125)
    Image.fromarray(pixels).save(target/f'score-{name}.png')
    (target/f'score-{name}.svg').write_text(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {size[0]} {size[1]}"><image href="input.png" width="{size[0]}" height="{size[1]}"/><image href="score-{name}.png" width="{size[0]}" height="{size[1]}"/></svg>')

def run(run_id):
    if run_id in ('v0-first','v0-real-pdf'):raise ValueError('Historical results are immutable')
    folder=run_folder(run_id)
    annotations=require_human_benchmark(read_rows(folder/'surface-annotations.jsonl'))
    assets={r['source_image_id']:r for r in read_rows(folder/'real-manifest.jsonl')}
    selected=[a for a in annotations if assets[a['image_id']]['eligible_for_visual_benchmark']]
    seen=set();records=[];traces=[];cohort=[]
    for a in selected:
        row=assets[a['image_id']]
        if row['split_group_id'] in seen:continue
        seen.add(row['split_group_id']);cohort.append(row)
        try:
            trace=json.loads((folder/'gallery'/a['image_id']/'trace.json').read_text())
            if 'result' not in trace:raise ValueError(trace.get('error','Pipeline did not return results'))
            scored,overlays=score_image(row,a,trace,folder)
            records.extend(scored);traces.append(trace)
            for name,masks in overlays.items():overlay(folder,a['image_id'],name,masks)
        except (OSError,ValueError,KeyError) as e:
            for view in VIEWS:records.append({'source_image_id':a['image_id'],'model':view,'partition':row['benchmark_partition'],
                                            'status':'INFERENCE_FAILURE','reason':str(e)})
    aggregated={}
    for partition in ('development','holdout','all_descriptive'):
        aggregated[partition]={}
        for model in VIEWS:
            requested=[r for r in records if r['model']==model and (partition=='all_descriptive' or r['partition']==partition)]
            ok=[r for r in requested if r['status']=='EVALUATED']
            aggregated[partition][model]={'requested':len(requested),'evaluated':len(ok),'failures':len(requested)-len(ok)}
            for section in ('foreground','surface_discovery','decorative_positive_labels'):
                items=[r[section] for r in ok if section in r]
                keys=set().union(*(i.keys() for i in items)) if items else set()
                aggregated[partition][model][section]={key:summary_values(items,key) for key in sorted(keys)
                                                      if key not in ('matches','limitation')}
            counts=collections.Counter(tag for r in ok for tag in r['failure_tags'])
            aggregated[partition][model]['diagnostic_failure_frequency']=[{'tag':tag,'images':n,'denominator':len(ok),'fraction':n/len(ok)} for tag,n in counts.most_common()]
    runtimes={}
    for component in ('sam2','dinov2'):
        items=[t['result'].get('runtime',{}).get(component,{}) for t in traces]
        runtimes[component]={'initialization':latency([r.get('initMs') for r in items]),
          'inference':latency([r.get('inferMs') for r in items]),
          'warm_inference':latency([r.get('inferMs') for r in items if r.get('initMs')==0]),
          'devices':dict(collections.Counter(r.get('device','unknown') for r in items)),
          'versions':sorted({str(r.get('version')) for r in items}),
          'checkpoint_hashes':sorted({r['checkpointSha256'] for r in items if r.get('checkpointSha256')}),
          'process_peak_memory_bytes':max([r.get('peakMemoryBytes') or 0 for r in items],default=0) or None,
          'memory_note':'Shared worker process high-water memory, not isolated per-model VRAM',
          'failures':sum(bool(r.get('error')) for r in items)}
    for stage in ('CLASSICAL','SAM_DINO_WALL','CANONICAL_MAPPER','RESOLVER'):
        runtimes[stage]=latency([t['timings'].get(stage) for t in traces])
    runtimes['total']=latency([sum(t['timings'].values()) for t in traces])
    unavailable={name:{'status':'NOT_EVALUATED','reason':reason} for name,reason in {
       'grounding_dino_sam2':'Candidate runner/checkpoint not installed; existing SAM uses classical boxes only',
       'sam3':'Official CUDA candidate environment not available locally',
       'dinov3':'Candidate runner/checkpoint not installed',
       'human_parsing':'No parsing candidate integrated','semantic_sam':'No isolated candidate integrated',
       'qwen':'Not run in this upstream mask evaluation',
       'surface_grouping':'Same-physical-surface group labels are incomplete; visible-patch metrics are not identity scores',
       'pattern_category_accuracy':'No adjudicated structured pattern/category labels',
       'color_accuracy':'Free-form annotation colors are not a calibrated/common-vocabulary color test',
       'dino_domain_degradation':'Real category/pattern labels absent; no comparable accuracy denominator',
       'text_sensitivity':'No original versus text-occluded comparison run in this scoring pass'}.items()}
    summary={'run_id':run_id,'protocol':PROTOCOL,'human_verified_images':len(selected),'unique_scored_cohort':len(cohort),
       'partitions':dict(collections.Counter(r['benchmark_partition'] for r in cohort)),
       'annotation_snapshot_sha256':digest((folder/'surface-annotations.jsonl').read_bytes()),
       'cohort_sha256':digest([(r['source_image_id'],r['sha256'],r['benchmark_partition']) for r in cohort]),
       'source_commit':None,'scores':aggregated,'runtime':runtimes,'not_evaluated':unavailable,
       'decision':'INSUFFICIENT_EVIDENCE for pretrained winner or custom fine-tuning; measured current-stack baseline only',
       'next_action':'Run Grounding DINO + existing SAM2 on the development subset, then freeze prompts before holdout comparison',
       'production_changes':False}
    import subprocess
    summary['source_commit']=subprocess.check_output(['git','rev-parse','HEAD'],cwd=ROOT,text=True).strip()
    paths=['lib/visual-decomposition/engine.ts','lib/visual-decomposition/surface-engine.ts','lib/visual-decomposition/pretrained.ts','scripts/vision_pretrained.py',
           'scripts/vision-benchmark-pipeline.ts','scripts/vision_benchmark/score_real.py','scripts/vision_benchmark/bakeoff_metrics.py']
    summary['code_sha256']={p:digest((ROOT/p).read_bytes()) for p in paths}
    write_rows(folder/'mask-scores.jsonl',records);write_json(folder/'mask-summary.json',summary)
    # This run previously held annotations only; preserve other report sections if present.
    write_json(folder/'scoring-protocol.json',PROTOCOL)
    from .score_report import render
    render(folder,summary,records,assets)
    return summary

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--run-id',default='v1-pretrained-bakeoff');args=p.parse_args()
    s=run(args.run_id);print(json.dumps({'cohort':s['unique_scored_cohort'],'partitions':s['partitions'],'report':str(run_folder(args.run_id)/'mask-report.html')},indent=2))

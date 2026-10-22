"""Evaluator-only design truth, matching, and missing-label denominators."""
import argparse
import collections
import json
import importlib.metadata
from pathlib import Path
import numpy as np
from PIL import Image,ImageDraw
from .core import ROOT,OUT,read_rows,write_rows,write_json,run_folder,digest
from .design_schema import COLOR_TRUTH,VOCAB
from .design_benchmark import RUN,SOURCES,public_head,analyze,embedding_batch,masked_crop
from .bakeoff_metrics import instances,polygon_mask
from .score_real import ground_truth,union,latency
from .candidates.grounded import mask_array
from .train import metrics

def available(path):return read_rows(path) if path.exists() else []
def mean(values):
    values=[v for v in values if v is not None]
    return {'n':len(values),'mean':float(np.mean(values)) if values else None}
def verified_design(surface,review):
    d=surface.get('design_review',{})
    return d if review.get('reviewer_kind')=='human' and d.get('human_verified') is True else {}

def design_metrics(truth,predicted,classes):
    from sklearn.metrics import confusion_matrix
    result=metrics(truth,predicted,classes)
    # Predicted-only families must remain visible, not disappear from confusion.
    order=sorted(set(classes)|{p for p in predicted if p not in ('UNKNOWN','UNMAPPABLE')})+['UNKNOWN','UNMAPPABLE']
    result['confusion_labels']=order;result['confusion_matrix']=confusion_matrix(truth,predicted,labels=order).tolist()
    result['macro_class_policy']='Macro over ground-truth-supported classes in this partition; confusion also includes predicted-only classes'
    return result

def score_image(prediction,annotation,review):
    truth,old_regions,ignore,negative=ground_truth(annotation);size=(annotation['width'],annotation['height'])
    surfaces=prediction['surfaces'];pred=[mask_array(s['mask'],size) for s in surfaces]
    matched=instances(pred,truth,~ignore);mapping={ti:pi for pi,ti,_ in matched['matches']};tasks=[];tags=[];regions=[]
    review_surfaces={s['surface_id']:s for s in review.get('surfaces',[])}
    for ti,s in enumerate(annotation['surfaces']):
        pi=mapping.get(ti);observed=surfaces[pi] if pi is not None else None
        current=review_surfaces.get(s['surface_id'],{});d=verified_design(current,review)
        color=d.get('ground_color_family') or COLOR_TRUTH.get(s.get('ground_color_label'))
        labels={'ground_color_family':color,**{k:d.get(k) for k in ('motif_family','arrangement','density','relative_scale')}}
        for task,truth_label in labels.items():
            if not truth_label or truth_label in ('unknown','not_assessable'):continue
            value=(observed['colors']['ground_family'] if task=='ground_color_family' else observed['motif'][task]) if observed else 'UNKNOWN'
            value='UNKNOWN' if value in ('unknown','not_assessable') else value
            tasks.append({'task':task,'surface_id':s['surface_id'],'truth':truth_label,'prediction':value,'matched_surface':observed is not None,
                          'origin':'v3 explicit human design review' if d.get(task) else 'v1 human-confirmed color label; explicit normalization'})
            if task=='ground_color_family':
                distribution=observed['colors'].get('observed_color_distribution',[]) if observed else []
                largest=max(distribution,key=lambda c:c['relative_area'])['broad_family'] if distribution else 'UNKNOWN'
                tasks.append({'task':'largest_cluster_color_baseline','surface_id':s['surface_id'],'truth':truth_label,'prediction':largest,'matched_surface':observed is not None})
            if observed is None:tags.append('SURFACE_MISSED')
            elif value!=truth_label:tags.append({'ground_color_family':'GROUND_COLOR_WRONG','motif_family':'MOTIF_FAMILY_WRONG','arrangement':'ARRANGEMENT_WRONG','density':'DENSITY_WRONG','relative_scale':'SCALE_WRONG'}[task])
        # Exhaustiveness belongs to the specific parent, not the whole image.
        if d.get('coverage_exhaustive') and observed:
            target=[polygon_mask(r,size)&truth[ti] for r in review.get('surfaces',[]) if r.get('region_kind')=='decoration' and r.get('parent_surface_id')==s['surface_id'] and not r.get('legacy_partial_region')]
            for source in SOURCES:
                proposals=[mask_array(r['mask'],size) for r in observed['region_candidates'][source]]
                scores=instances(proposals,target,~ignore);p=union(proposals,ignore.shape)&~ignore;t=union(target,ignore.shape)&~ignore
                regions.append({'surface_id':s['surface_id'],'source':source,'coverage_exhaustive':True,'region_precision':scores['surface_precision'],
                  'region_recall':scores['surface_recall'],'false_positive_proposal_fraction':1-scores['surface_precision'] if scores['surface_precision'] is not None else None,
                  'pixel_precision':float((p&t).sum()/p.sum()) if p.any() else None,'pixel_recall':float((p&t).sum()/t.sum()) if t.any() else None,
                  'useful_rate':None,'noise_rate':None,'note':'Usefulness is separate human rating, not IoU'})
        if 'accent_color_families' in d and observed:
            target=set(d['accent_color_families']);actual={a['broad_family'] for a in observed['colors']['accent_colors']}
            tasks.append({'task':'accents','surface_id':s['surface_id'],'truth':sorted(target),'prediction':sorted(actual),'exact_set_match':target==actual,
                'jaccard':len(target&actual)/len(target|actual) if target|actual else 1.})
    # Historical decoration is PARTIAL POSITIVE evidence only, not exhaustive v3 design truth.
    partial={}
    for source in SOURCES:
        masks=[mask_array(r['mask'],size) for s in surfaces for r in s['region_candidates'][source]]
        score=instances(masks,old_regions,~ignore)
        partial[source]={'positive_region_recall':score['surface_recall'],'matched_iou':score['mean_matched_iou'],'proposal_count':len(masks),
          'region_precision':None,'usefulness':None,'note':'Partial legacy decoration positives; not all internal visual regions'}
    ratings=review.get('region_usefulness',[]) if review.get('reviewer_kind')=='human' else []
    return {'tasks':tasks,'surface_matching':matched,'partial_regions':partial,'exhaustive_regions':regions,'human_usefulness':ratings,'failure_tags':sorted(set(tags))}

def grouping(folder):
    from .grounded_postprocess import grouping_metrics
    from sklearn.metrics import roc_auc_score
    source=run_folder('v2-grounded-surfaces');base=available(run_folder('v2-grounded-surfaces-grouping-review')/'asset-reviews.jsonl')
    combined={r['source_image_id']:r for r in base}
    for r in read_rows(folder/'asset-reviews.jsonl'):
        textiles=[s for s in r.get('surfaces',[]) if s.get('region_kind','textile')=='textile']
        if r.get('reviewer_kind')=='human' and textiles and all(s.get('surface_group_id') for s in textiles):combined[r['source_image_id']]=r
    reviews=list(combined.values());partitions={r['source_image_id']:r['benchmark_partition'] for r in read_rows(folder/'source-real-manifest.jsonl')}
    ann={a['image_id']:a for a in read_rows(folder/'source-surface-annotations.jsonl')};results=[];y=[];similarities=[];pair_partitions=[]
    for review in reviews:
        if review.get('reviewer_kind')!='human':continue
        labels={s['surface_id']:s for s in review.get('surfaces',[]) if s.get('region_kind','textile')=='textile'};a=json.loads(json.dumps(ann[review['source_image_id']]))
        if not all(labels.get(s['surface_id'],{}).get('surface_group_id') for s in a['surfaces']):continue
        for s in a['surfaces']:
            if s['segmentation']!=labels[s['surface_id']]['segmentation']:raise ValueError('Grouping polygons changed; new mask snapshot needed')
            s['surface_group_id']=labels[s['surface_id']]['surface_group_id']
        id=a['image_id'];post=json.loads((source/'candidates'/id/'postprocess.json').read_text());candidate=json.loads((source/'candidates'/id/'G.json').read_text())
        raw=[mask_array(m,(a['width'],a['height'])) for m in candidate['refinement']['masks']]
        for name,g in post['grouped'].items():results.append({'image_id':id,'partition':partitions[id],'strategy':name,'metrics':grouping_metrics(raw,g['groups'],a)})
        t,_,ignore,_=ground_truth(a);matches={pi:ti for pi,ti,_ in instances(raw,t,~ignore)['matches']}
        for pair in post['pairs']:
            if pair['left'] in matches and pair['right'] in matches:
                y.append(a['surfaces'][matches[pair['left']]]['surface_group_id']==a['surfaces'][matches[pair['right']]]['surface_group_id']);similarities.append(pair['dino_cosine']);pair_partitions.append(partitions[id])
    auc={}
    for phase in ('development','holdout'):
        indices=[i for i,p in enumerate(pair_partitions) if p==phase];labels=[y[i] for i in indices]
        auc[phase]={'pairs':len(indices),'roc_auc':float(roc_auc_score(labels,[similarities[i] for i in indices])) if len(set(labels))==2 else None}
    return {'status':'MEASURED' if y else 'PARTIAL' if results else 'INSUFFICIENT_LABELS','images':len({r['image_id'] for r in results}),'results':results,
      'dinov2_pair_roc_auc':auc,'pairs':len(y),
      'dinov3':'NOT_EVALUATED: checkpoint unavailable locally','conditional':'matched raw proposals only; partitions separate; no physical truth inferred'}

def motif_pairs(folder,reviews,annotations):
    from sklearn.metrics import roc_auc_score
    requested={p['pair_id']:p for p in read_rows(folder/'motif-pairs.jsonl')};labeled=[];vectors={}
    for review in reviews.values():
        if review.get('reviewer_kind')!='human':continue
        for label in review.get('motif_pair_reviews',[]):
            if label.get('relation') in ('same_family','different_family') and label.get('pair_id') in requested:labeled.append({**requested[label['pair_id']],**label})
    if not labeled:return {'status':'INSUFFICIENT_LABELS','reviewed_pairs':0,'roc_auc':None,'recall_at_1':None,'recall_at_5':None,'dinov3':'NOT_EVALUATED'}
    for p in labeled:
        for side in ('left','right'):
            key=(p[side+'_image'],p[side+'_surface'])
            if key in vectors:continue
            a=annotations[key[0]];s=next(x for x in a['surfaces'] if x['surface_id']==key[1]);im=Image.open(folder/'gallery'/key[0]/'input.png').convert('RGB')
            # Explicitly human-ROI-assisted representation evaluation, not automatic discovery.
            vector,_=embedding_batch([masked_crop(im,polygon_mask(s,im.size))]);vectors[key]=np.asarray(vector[0])
        p['cosine']=float(vectors[(p['left_image'],p['left_surface'])]@vectors[(p['right_image'],p['right_surface'])])
    y=[p['relation']=='same_family' for p in labeled];queries=collections.defaultdict(list)
    for p in labeled:queries[(p['left_image'],p['left_surface'])].append(p)
    pools=[sorted(v,key=lambda p:-p['cosine']) for v in queries.values() if any(p['relation']=='same_family' for p in v) and any(p['relation']=='different_family' for p in v)]
    return {'status':'MEASURED' if len(set(y))==2 else 'INSUFFICIENT_LABELS','reviewed_pairs':len(labeled),
       'roc_auc':float(roc_auc_score(y,[p['cosine'] for p in labeled])) if len(set(y))==2 else None,
       'recall_at_1':mean([sum(p['relation']=='same_family' for p in pool[:1])/sum(p['relation']=='same_family' for p in pool) for pool in pools]),
       'recall_at_5':mean([sum(p['relation']=='same_family' for p in pool[:5])/sum(p['relation']=='same_family' for p in pool) for pool in pools]),
       'pairs':labeled,'limitation':'Human-ROI assisted; retrieval restricted to adjudicated candidate pools; no same-design claim','dinov3':'NOT_EVALUATED'}

def text_sensitivity(folder,annotations,limit=12):
    output=folder/'design-text-sensitivity.json'
    identity=digest({'annotations':annotations,'limit':limit,'algorithm':json.loads((folder/'algorithm-provenance.json').read_text())})
    if output.exists():
        saved=json.loads(output.read_text())
        if saved.get('cache_identity')!=identity:raise ValueError('Text comparison identity changed; create a new run')
        return saved
    head,_=public_head(folder);comparisons=[];source=run_folder('v2-grounded-surfaces')
    rows=[r for r in read_rows(folder/'source-real-manifest.jsonl') if r['benchmark_partition']=='development']
    for row in sorted(rows,key=lambda r:digest(['text-v3',r['source_image_id']])):
        id=row['source_image_id'];boxes=[r for r in annotations[id]['ignore_regions'] if r['region_label']=='text_overlay' and r.get('review_status')=='human_verified']
        if not boxes:continue
        im=Image.open(folder/'gallery'/id/'input.png').convert('RGB');draw=ImageDraw.Draw(im)
        for box in boxes:draw.polygon([(round(x*(im.width-1)),round(y*(im.height-1))) for x,y in box['segmentation']],fill=(128,128,128))
        original=json.loads((folder/'gallery'/id/'design.json').read_text());up=json.loads((source/'candidates'/id/'postprocess.json').read_text())
        altered=analyze(im,up,head);directory=folder/'text-sensitivity'/id;directory.mkdir(parents=True,exist_ok=True);im.save(directory/'occluded.png');write_json(directory/'design.json',altered)
        changes=[]
        for left,right in zip(original['surfaces'],altered['surfaces']):
            changes.append({'surface_id':left['surface_id'],'ground_family_changed':left['colors']['ground_family']!=right['colors']['ground_family'],
              'motif_family_changed':left['motif']['motif_family']!=right['motif']['motif_family'],
              'ground_lab_delta_e':float(np.linalg.norm(np.array(left['colors']['representative_color']['lab'])-right['colors']['representative_color']['lab'])) if left['colors'].get('representative_color') and right['colors'].get('representative_color') else None})
        comparisons.append({'image_id':id,'surfaces':changes,'failure_tags':['TEXT_SENSITIVITY'] if any(c['ground_family_changed'] or c['motif_family_changed'] for c in changes) else []})
        if len(comparisons)>=limit:break
    result={'cache_identity':identity,'status':'MEASURED' if comparisons else 'NOT_EVALUATED','n':len(comparisons),'comparisons':comparisons,
      'scope':'Conditional per-surface color/motif sensitivity with frozen upstream masks/regions; does not measure proposal or category stability',
      'caveat':'Manual confirmed text polygons only, no OCR. Neutral occlusion removes appearance too; change is not proof of reading text.'}
    write_json(output,result);return result

def run(run_id=RUN,with_text=False):
    folder=run_folder(run_id);annotations={a['image_id']:a for a in read_rows(folder/'source-surface-annotations.jsonl')};reviews={r['source_image_id']:r for r in read_rows(folder/'asset-reviews.jsonl')};results=[]
    provenance=json.loads((folder/'algorithm-provenance.json').read_text())
    files=[Path(__file__).with_name(name) for name in ('design_benchmark.py','design_measurements.py','design_schema.py')]+[ROOT/'scripts/vision_pretrained.py']
    current=digest({'files':{p.name:digest(p.read_bytes()) for p in files},'packages':{n:importlib.metadata.version(n) for n in ('torch','numpy','Pillow','scipy','scikit-learn')}})
    if current!=provenance['code_sha256']:raise ValueError('Inference code changed; regenerate consistently before scoring or create a new run')
    executed={r['image_id']:r for r in read_rows(folder/'design-results.jsonl')}
    for row in read_rows(folder/'source-real-manifest.jsonl'):
        id=row['source_image_id'];path=folder/'gallery'/id/'design.json'
        if id not in executed:continue
        if digest((folder/'gallery'/id/'input.png').read_bytes())!=digest((run_folder('v2-grounded-surfaces')/'gallery'/id/'input.png').read_bytes()):raise ValueError('Input pixels changed')
        if executed[id]['status']=='EVALUATED':
            prediction=json.loads(path.read_text());cached=OUT/'cache/visual-design'/f'{executed[id]["cache_key"]}.json'
            if digest(prediction)!=digest(json.loads(cached.read_text())):raise ValueError('Prediction/cache mismatch')
        else:prediction={'surfaces':[]}
        result=score_image(prediction,annotations[id],reviews.get(id,{}));results.append({'image_id':id,'partition':row['benchmark_partition'],'status':executed[id]['status'],**result})
    summary={'run_id':run_id,'images_scored':len(results),'grounding':'unchanged v2 proposal evidence','surface_identity':grouping(folder),'design_tasks':{},'internal_regions':{},
      'representative_color_error':{'status':'INSUFFICIENT_LABELS','reason':'No calibrated human color reference; color names are not RGB/LAB targets'},
      'texture':{'status':'PARTIAL','reason':'Measurements generated; no texture semantic truth'},'semantic_garment_role':{'status':'NOT_EVALUATED','reason':'Optional; no Qwen reconstruction'},
      'dinov3':{'status':'NOT_EVALUATED','reason':'No official local checkpoint provisioned; no model substitution'},'production':False,'foundation_fine_tuning':False}
    for phase in ('development','holdout'):
        records=[r for r in results if r['partition']==phase];tasks=[t for r in records for t in r['tasks']]
        summary['design_tasks'][phase]={}
        for key in ('ground_color_family','largest_cluster_color_baseline','motif_family','arrangement','density','relative_scale'):
            items=[t for t in tasks if t['task']==key];classes=sorted({t['truth'] for t in items});conditional=[t for t in items if t['matched_surface']]
            summary['design_tasks'][phase][key]={'status':'MEASURED' if items else 'INSUFFICIENT_LABELS','n':len(items),
              'end_to_end':design_metrics([t['truth'] for t in items],[t['prediction'] for t in items],classes) if items else None,
              'matched_surface_only':design_metrics([t['truth'] for t in conditional],[t['prediction'] for t in conditional],classes) if conditional else None,
              'limitation':'Visible patch labels, predicted grouping; not physical-surface identity truth'}
        accents=[t for t in tasks if t['task']=='accents'];summary['design_tasks'][phase]['accents']={'status':'MEASURED' if accents else 'INSUFFICIENT_LABELS','n':len(accents),'jaccard':mean([x['jaccard'] for x in accents]),'usefulness':None}
        summary['internal_regions'][phase]={source:{'partial_positive_recall':mean([r['partial_regions'][source]['positive_region_recall'] for r in records]),
          'proposals_per_image':mean([r['partial_regions'][source]['proposal_count'] for r in records]),
          'exhaustive_region_precision':mean([e['region_precision'] for r in records for e in r['exhaustive_regions'] if e['source']==source]),
          'exhaustive_region_recall':mean([e['region_recall'] for r in records for e in r['exhaustive_regions'] if e['source']==source])} for source in SOURCES}
    summary['motif_similarity']=motif_pairs(folder,reviews,annotations)
    summary['region_usefulness']={'status':'MEASURED' if any(r['human_usefulness'] for r in results) else 'INSUFFICIENT_LABELS','ratings':dict(collections.Counter(x['rating'] for r in results for x in r['human_usefulness']))}
    summary['text_sensitivity']=text_sensitivity(folder,annotations) if with_text else json.loads((folder/'design-text-sensitivity.json').read_text()) if (folder/'design-text-sensitivity.json').exists() else {'status':'NOT_EVALUATED'}
    summary['runtime']=latency([r['runtime_ms'] for r in read_rows(folder/'design-results.jsonl') if r['status']=='EVALUATED'])
    summary['label_snapshot_sha256']=digest(reviews);summary['failure_counts']=dict(collections.Counter(tag for r in results for tag in r['failure_tags']))
    summary['inference_failures']=[r for r in executed.values() if r['status']!='EVALUATED']
    snapshot=folder/'review-snapshots'/f'{summary["label_snapshot_sha256"]}.json'
    if not snapshot.exists():write_json(snapshot,reviews)
    write_rows(folder/'design-scores.jsonl',results);write_json(folder/'design-summary.json',summary);return summary

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--run-id',default=RUN);p.add_argument('--text-sensitivity',action='store_true');a=p.parse_args();run(a.run_id,a.text_sensitivity)

"""v3 orchestration on immutable v2 predictions; no production imports/writes."""
import argparse
import json
import shutil
import time
import importlib.metadata
from pathlib import Path
import numpy as np
from PIL import Image,ImageDraw
from .core import ROOT,OUT,SEED,digest,read_rows,write_rows,write_json,run_folder,manifest,eligible,cache_path
from .design_schema import PUBLIC_MAP,VOCAB,passport_suggestions
from .design_measurements import color_measurement,texture_measurement,coherent_regions,masked_crop,region_type,motif_unknown
from .candidates.grounded import mask_array
from .grounded_postprocess import encode_masks
from .grounded_surfaces import file_inventory

RUN='v3-visual-design'
SOURCES=('color_texture','dino_patch','sam2_subregion','hybrid')

def prepare(run_id=RUN):
    if not run_id.startswith('v3-'):raise ValueError('Use a new v3 run; historical benchmarks are immutable')
    folder=run_folder(run_id);source=run_folder('v2-grounded-surfaces');p=folder/'design-protocol.json'
    if p.exists():
        ensure_gallery(folder,source,read_rows(folder/'source-real-manifest.jsonl'))
        return folder
    if not (source/'holdout-complete.json').exists():raise ValueError('Complete v2 first')
    rows=read_rows(source/'real-manifest.jsonl')
    if len(rows)!=97:raise ValueError('Unexpected frozen cohort; define a new protocol')
    for name in ('v0-first','v0-real-pdf','v1-pretrained-bakeoff','v2-grounded-surfaces'):
        write_json(folder/'historical'/f'{name}.json',file_inventory(run_folder(name)))
    for name in ('surface-annotations.jsonl','real-manifest.jsonl'):
        write_rows(folder/('source-'+name),read_rows(source/name))
    old_reviews=read_rows(run_folder('v1-pretrained-bakeoff')/'asset-reviews.jsonl')
    lookup={r['source_image_id']:r for r in old_reviews}
    # Outcome-blind rare-photo-form stratification; no invented motif labels.
    counts={t:sum(t in lookup[r['source_image_id']].get('photo_types',[]) for r in rows) for t in ('multi_surface','plain_textile','folded_textile','partial_garment','full_garment','close_up')}
    ordered=sorted(rows,key=lambda r:(-sum(1/max(1,counts[t]) for t in counts if t in lookup[r['source_image_id']].get('photo_types',[])),digest(['design-review',r['source_image_id']])))
    chosen=[];seen=set()
    for r in ordered:
        if r['split_group_id'] not in seen:chosen.append(r);seen.add(r['split_group_id'])
        if len(chosen)==50:break
    selected={r['source_image_id'] for r in chosen};exhaustive={r['source_image_id'] for r in sorted(chosen,key=lambda r:digest(['exhaustive',r['source_image_id']]))[:25]}
    copied=[]
    for row in chosen:
        review=json.loads(json.dumps(lookup[row['source_image_id']]))
        # Legacy polygons are context, not exhaustive new-region truth.
        for s in review['surfaces']:
            if s.get('region_kind')=='decoration':
                s['region_label']={'field':'mixed_region','focal_motif':'focal_region','plain_region':'plain_field','unknown':'unknown_region'}.get(s.get('region_label'),s.get('region_label'))
                s['legacy_partial_region']=True
        review['design_review_complete']=False;copied.append(review)
    write_rows(folder/'pdf-candidates.jsonl',[{**r,'exhaustive_queue':r['source_image_id'] in exhaustive} for r in chosen])
    write_rows(folder/'asset-reviews.jsonl',copied)
    write_json(p,{'version':'visual-design-v3.1','source_run':'v2-grounded-surfaces','cohort_sha256':digest(rows),
        'images':len(rows),'review_images':len(chosen),'exhaustive_queue':25,'selection':'Rare existing photo forms then stable hash; duplicate group unique; motif diversity unknown until review',
        'grouping':'frozen v2 color_dino_texture; candidate physical identity, not confirmed',
        'primary_regions':'hybrid','tuning':'fixed rules, no v3 holdout-based changes','production':False,'foundation_training':False,
        'real_training_allowed':False,'annotation_origin':'assistant-origin coarse polygons confirmed by human; new design truth requires separate confirmation',
        'region_match_iou':.5,'mask_match_iou':.5,'public_mapping':PUBLIC_MAP,'public_note':'plaid/checkered collapse only for broad check_like motif head; original labels and v0 task retained'})
    # Pair proposals are independent from labels: labels remain null until review.
    refs=[(r['source_image_id'],s['surface_id']) for r in chosen for s in lookup[r['source_image_id']]['surfaces'] if s.get('region_kind','textile')=='textile']
    pairs=[]
    for i,(image,surface) in enumerate(refs[:50]):
        other=next((x for x in refs[(i+7)%len(refs):]+refs[:(i+7)%len(refs)] if x[0]!=image),None)
        if other:pairs.append({'pair_id':digest([image,surface,*other])[:24],'left_image':image,'left_surface':surface,'right_image':other[0],'right_surface':other[1],'relation':None,'visually_similar':None,'review_status':'unreviewed','identity_claim':False})
    write_rows(folder/'motif-pairs.jsonl',pairs)
    ensure_gallery(folder,source,rows)
    return folder

def ensure_gallery(folder,source,rows):
    for row in rows:
        id=row['source_image_id'];target=folder/'gallery'/id;target.mkdir(parents=True,exist_ok=True)
        for name in ('input.png','score-human.png'):
            if not (target/name).exists():shutil.copyfile(source/'gallery'/id/name,target/name)
        if not (target/'score-grouped.png').exists():
            im=Image.open(target/'input.png').convert('RGB');post=json.loads((source/'candidates'/id/'postprocess.json').read_text())
            draw_overlay(im,[mask_array(m,im.size) for m in post['grouped']['color_dino_texture']['masks']],target/'score-grouped.png')

def public_head(folder):
    """Train tiny new taxonomy head on existing cached public embeddings only."""
    from sklearn.linear_model import LogisticRegression
    import joblib
    from .train import choose_threshold,abstain,metrics
    rows=eligible(manifest('ai4culture'));identity=digest({'rows':rows,'map':PUBLIC_MAP,'C':10,'seed':SEED,'version':'motif-head-v3',
      'embeddings':[digest(cache_path(r).read_bytes()) for r in rows], 'sklearn':importlib.metadata.version('scikit-learn')})
    artifact=OUT/'artifacts'/folder.name/f'motif-{identity}.joblib'
    if artifact.exists():return joblib.load(artifact),digest(artifact.read_bytes())
    if any(not cache_path(r).exists() for r in rows):raise ValueError('Existing public embeddings missing; do not download data')
    X=np.stack([np.load(cache_path(r),allow_pickle=False)['vector'] for r in rows]);y=np.array([PUBLIC_MAP[r['normalized_label']] for r in rows]);split=np.array([r['split'] for r in rows])
    if any(len(set(r['split'] for r in rows if r['split_group_id']==g))>1 for g in {r['split_group_id'] for r in rows}):raise ValueError('Duplicate leakage')
    model=LogisticRegression(C=10,max_iter=1000,random_state=SEED);start=time.perf_counter();model.fit(X[split=='train'],y[split=='train'])
    threshold=choose_threshold(y[split=='validation'],model.predict_proba(X[split=='validation']),model.classes_)
    probabilities=model.predict_proba(X[split=='holdout']);pred=abstain(probabilities,model.classes_,threshold['threshold'])
    result={'model':model,'threshold':threshold,'production':False,'identity':identity}
    artifact.parent.mkdir(parents=True,exist_ok=True);joblib.dump(result,artifact)
    write_json(folder/'public-motif-training.json',{'status':'MEASURED','cohort':'AI4Culture public only; whole-image source labels',
      'images':len(rows),'splits':{s:int((split==s).sum()) for s in ('train','validation','holdout')},'mapping':PUBLIC_MAP,
      'forced':metrics(y[split=='holdout'],model.classes_[probabilities.argmax(1)],model.classes_),
      'selective':metrics(y[split=='holdout'],pred,model.classes_),'threshold':threshold,'fit_and_evaluation_ms':(time.perf_counter()-start)*1000,
      'artifact_sha256':digest(artifact.read_bytes()),'artifact_bytes':artifact.stat().st_size,'training_rights':'benchmark only; source rights preserved',
      'arrangement':'INSUFFICIENT_LABELS','real_transfer':'NOT_VALIDATED: masked crop distribution differs from public whole images'})
    return result,digest(artifact.read_bytes())

def embedding_batch(crops):
    from scripts.vision_pretrained import run_dino
    if not crops:return [],None
    # Bound packed image area; each pixel-only crop uses existing 224px pipeline.
    crops=[x.resize((224,224),Image.Resampling.BICUBIC) for x in crops]
    sheet=Image.new('RGB',(224*len(crops),224));prompts=[]
    for i,crop in enumerate(crops):
        sheet.paste(crop,(224*i,0));prompts.append({'id':str(i),'label':None,'level':'region','dino':True,'box':{'x':224*i,'y':0,'width':224,'height':224}})
    out=run_dino(sheet,prompts)
    if not out.get('ok') or len(out.get('embeddings',[]))!=len(crops):raise RuntimeError('DINO region embedding failed')
    return [e['vector'] for e in out['embeddings']],{k:out.get(k) for k in ('initMs','inferMs','device','model','preprocessing')}

def analyze(image,upstream,head):
    """Inference boundary: pixels, predicted geometry, frozen head. No truth."""
    start=time.perf_counter();image=Image.fromarray(np.asarray(image.convert('RGB')).copy());size=image.size
    parents=[mask_array(m,size) for m in upstream['grouped']['color_dino_texture']['masks']]
    surfaces=[];crops=[];objects=[]
    for si,parent in enumerate(parents):
        sid=f'surface_{si+1}';color=color_measurement(image,parent);texture=texture_measurement(image,parent)
        surface={'surface_id':sid,'kind':'textile_surface','identity_status':'PREDICTED_NOT_HUMAN_GROUPED','mask':encode_masks([parent])[0],
          'colors':color,'texture':texture,'motif':motif_unknown(),'regions':[],'region_candidates':{},
          'grouping_features':'separate v2 pair-feature artifact; not product visual color','provenance':'v2 frozen color_dino_texture predicted grouping'}
        crops.append(masked_crop(image,parent));objects.append(surface)
        for source in SOURCES:
            raw=[mask_array(r['mask'],size)&parent for r in upstream['decorators'][source] if r['parent_surface']==si]
            # All sources get the same fixed connected-region reconstruction.
            masks=coherent_regions(raw,parent)
            candidates=[]
            for ri,m in enumerate(masks):
                t=texture_measurement(image,m)
                region={'region_id':f'{sid}:{source}:{ri+1}','kind':'internal_visual_region','parent_surface_id':sid,
                  'mask':encode_masks([m])[0],'region_type_candidate':region_type(m,parent,t),'coverage_ratio':float(m.sum()/parent.sum()),
                  'colors':color_measurement(image,m),'texture_descriptor':t,'motif_summary':motif_unknown(),
                  'provenance':{'source':source,'reconstruction':'large connected seeds, nearest-seed completion clipped to predicted parent','type_confidence':'unvalidated_rule'},
                  'visual_embedding':None}
                candidates.append(region)
                if source=='hybrid':crops.append(masked_crop(image,m));objects.append(region)
            surface['region_candidates'][source]=candidates
        surface['regions']=surface['region_candidates']['hybrid'];surfaces.append(surface)
    vectors=[];runtimes=[]
    for begin in range(0,len(crops),16):
        v,t=embedding_batch(crops[begin:begin+16]);vectors+=v;runtimes.append(t)
    for obj,vector in zip(objects,vectors):
        prob=head['model'].predict_proba(np.asarray(vector)[None,:])[0];best=int(prob.argmax());confidence=float(prob[best])
        prediction=str(head['model'].classes_[best]) if confidence>=head['threshold']['threshold'] else 'unknown'
        motif=obj.get('motif',obj.get('motif_summary'));motif.update(motif_family=prediction,confidence=confidence,
            status='PUBLIC_HEAD_TRANSFER_UNVALIDATED',threshold=head['threshold']['threshold'])
        obj['visual_embedding']={'index_type':'motif_similarity_not_design_identity','model':'existing DINOv2 ViT-S/14','dimension':384,'vector':vector,'preprocessing':'224px neutralized masked crop'}
    for s in surfaces:s['passport_preview']=passport_suggestions(s)
    return {'surfaces':surfaces,'suggested_category':'UNKNOWN','production':False,'runtime_ms':(time.perf_counter()-start)*1000,'dino_batches':runtimes,
       'motif_instances':'NOT_EVALUATED','spacing':'NOT_EVALUATED: no reliable instances','decorated_area_ratio':None,
       'region_coverage_is_not_decoration_coverage':True}

def run(run_id=RUN,limit=0):
    folder=prepare(run_id);head,head_sha=public_head(folder);source=run_folder('v2-grounded-surfaces')
    code=digest({'files':{p.name:digest(p.read_bytes()) for p in [Path(__file__),Path(__file__).with_name('design_measurements.py'),Path(__file__).with_name('design_schema.py'),ROOT/'scripts/vision_pretrained.py']},
      'packages':{n:importlib.metadata.version(n) for n in ('torch','numpy','Pillow','scipy','scikit-learn')}})
    results=[];rows=read_rows(folder/'source-real-manifest.jsonl')
    for row in rows[:limit or len(rows)]:
        id=row['source_image_id'];target=folder/'gallery'/id
        image=Image.open(target/'input.png').convert('RGB');up=json.loads((source/'candidates'/id/'postprocess.json').read_text())
        key=digest({'pixels':digest(image.tobytes()),'size':image.size,'upstream':digest(up),'head':head_sha,'code':code})
        cached=OUT/'cache/visual-design'/f'{key}.json';record={'image_id':id,'partition':row['benchmark_partition'],'cache_key':key}
        try:
            prediction=json.loads(cached.read_text()) if cached.exists() else analyze(image,up,head)
            if not cached.exists():write_json(cached,prediction)
            write_json(target/'design.json',prediction)
            draw_overlay(image,[mask_array(r['mask'],image.size) for s in prediction['surfaces'] for r in s['regions']],target/'internal.png')
            record.update(status='EVALUATED',surface_count=len(prediction['surfaces']),runtime_ms=prediction['runtime_ms'])
        except Exception as e:record.update(status='INFERENCE_FAILURE',reason=f'{type(e).__name__}: {e}')
        results.append(record);write_rows(folder/'design-results.jsonl',results);print(f'design {len(results)}/{len(rows)} {record["status"]}',flush=True)
    write_json(folder/'algorithm-provenance.json',{'code_sha256':code,'head_sha256':head_sha,'dino':'existing pinned v0/v2 loader','sam_grounding':'v2 frozen masks, no new inference','no_ocr':True,'category_required':False})
    return results

def draw_overlay(image,masks,path):
    layer=np.asarray(image.convert('RGB')).copy().astype(float)
    colors=[(255,80,160),(0,180,220),(230,170,0),(70,190,90)]
    for i,m in enumerate(masks):layer[m]=.55*layer[m]+.45*np.array(colors[i%len(colors)])
    Image.fromarray(layer.astype('uint8')).save(path)

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--run-id',default=RUN);p.add_argument('--phase',choices=['prepare','run'],default='run');p.add_argument('--limit',type=int,default=0)
    a=p.parse_args();prepare(a.run_id) if a.phase=='prepare' else run(a.run_id,a.limit)

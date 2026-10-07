"""Manual boxes only. Neutral occlusion, never OCR or texture synthesis."""
import argparse
import json
import os
import subprocess
import sys
import time
import joblib
import numpy as np
from PIL import ImageDraw
from .core import ROOT,OUT,manifest,read_rows,write_rows,write_json,model_pixels,cache_path,validate_review,run_folder
from .train import abstain

def occlude(image,boxes):
    result=image.copy();draw=ImageDraw.Draw(result)
    for x,y,w,h in boxes:draw.rectangle((round(x*image.width),round(y*image.height),round((x+w)*image.width)-1,round((y+h)*image.height)-1),fill=(128,128,128))
    return result

def run(run_id,qwen_pairs=False):
    folder=run_folder(run_id);review_path=folder/'manual-reviews.jsonl'
    reviews=[validate_review(r) for r in read_rows(review_path)] if review_path.exists() else []
    tagged=[r for r in reviews if r.get('has_visible_text') is True and r.get('text_boxes') and r.get('reviewer')]
    if not tagged:
        result={'status':'NOT_EVALUATED','n':0,'reason':'No manually confirmed visible-text boxes. No OCR used.'};write_json(folder/'text-sensitivity.json',result);return result
    sys.path.insert(0,str(ROOT/'scripts'));from vision_pretrained import run_dino
    lookup={r['source_image_id']:r for d in ('ai4culture','indofashion','threadflo-real') for r in manifest(d,run_id)}
    comparisons=[];requests=[];qwen_paths=[]
    for review in tagged:
        row=lookup[review['source_image_id']];image=model_pixels(row);masked=occlude(image,review['text_boxes']);dest=OUT/'cache/text-occlusions'/f'{row["source_image_id"]}.png';dest.parent.mkdir(parents=True,exist_ok=True);masked.save(dest)
        result=run_dino(masked,[{'id':'input','label':None,'level':'whole','dino':True,'box':{'x':0,'y':0,'width':masked.width,'height':masked.height}}]);v=np.asarray(result['embeddings'][0]['vector'],dtype=np.float32)[None,:]
        if cache_path(row).exists():original=np.load(cache_path(row))['vector'][None,:]
        else:
            original_result=run_dino(image,[{'id':'input','label':None,'level':'whole','dino':True,'box':{'x':0,'y':0,'width':image.width,'height':image.height}}])
            original=np.asarray(original_result['embeddings'][0]['vector'],dtype=np.float32)[None,:]
        models={}
        sources=[('v0-first',d) for d in ('ai4culture','indofashion')] if row['dataset']=='threadflo-real' else [(run_id,row['dataset'])]
        for baseline,dataset in sources:
            for name in ('dino_logistic','dino_mlp'):
                artifact=OUT/'artifacts'/baseline/dataset/f'{name}.joblib'
                if not artifact.exists():continue
                model=joblib.load(artifact);left=model['model'].predict_proba(original);right=model['model'].predict_proba(v)
                a=str(abstain(left,model['classes'],model['threshold']['threshold'])[0]);b=str(abstain(right,model['classes'],model['threshold']['threshold'])[0])
                key=dataset+':'+name if row['dataset']=='threadflo-real' else name
                models[key]={'original':a,'occluded':b,'changed':a!=b,'cosine_similarity':float((v@original.T)[0,0])}
        requests.append({'id':row['source_image_id']+'-occluded','input':str(dest),'output':str(folder/'text-gallery'/row['source_image_id']),'qwen':False})
        qwen_paths.extend([folder/'gallery'/row['source_image_id']/'input.png',dest])
        comparisons.append({'source_image_id':row['source_image_id'],'task':row['label_task'],'boxes':review['text_boxes'],'classifiers':models,'qwen':'NOT_EVALUATED','failure_tags':['TEXT_SENSITIVITY'] if any(x['changed'] for x in models.values()) else [],'caveat':'Occlusion also removes appearance. A change demonstrates sensitivity, not proof of reading text.'})
    write_json(folder/'text-pipeline-requests.json',requests)
    subprocess.run(['node','--import','tsx','scripts/vision-benchmark-pipeline.ts',str(folder/'text-pipeline-requests.json')],cwd=ROOT,check=True)
    for c in comparisons:
        original=folder/'gallery'/c['source_image_id']/'trace.json';masked=folder/'text-gallery'/c['source_image_id']/'trace.json'
        def measurements(p):
            if not p.exists():return None
            trace=json.loads(p.read_text());s=trace.get('result',{}).get('surfaceAnalysis',{}).get('surfaces',[])
            return {'surfaces':len(s),'colors':[x['observedPhotoColor']['dominantVisualFamily'] for x in s],'patterns':[x['pattern']['arrangement'] for x in s],'category':trace.get('mapping',{}).get('proposal',{}).get('category_suggestion')}
        c['pipeline_original']=measurements(original);c['pipeline_occluded']=measurements(masked)
        if c['pipeline_original'] and c['pipeline_original']!=c['pipeline_occluded'] and 'TEXT_SENSITIVITY' not in c['failure_tags']:c['failure_tags'].append('TEXT_SENSITIVITY')
    qwen_status='NOT_EVALUATED'
    if qwen_pairs and all(lookup[c['source_image_id']]['label_task']=='pattern' for c in comparisons):
        from .qwen import predict_paths
        predictions=predict_paths('pattern',qwen_paths)
        for i,c in enumerate(comparisons):
            a,b=predictions[2*i:2*i+2];assessable=all(p.get('status')=='EVALUATED' and p.get('prediction') not in (None,'UNMAPPABLE') for p in [a,b])
            c['qwen']={'original':a,'occluded':b,'assessable':assessable,'changed':a.get('prediction')!=b.get('prediction') if assessable else None,'task':'pattern','category':'NOT_EVALUATED'}
            if assessable and c['qwen']['changed'] and 'TEXT_SENSITIVITY' not in c['failure_tags']:c['failure_tags'].append('TEXT_SENSITIVITY')
        qwen_status='EVALUATED' if all(p.get('status')=='EVALUATED' for p in predictions) else 'PARTIAL' if any(p.get('status')=='EVALUATED' for p in predictions) else 'NOT_EVALUATED'
    result={'status':'EVALUATED','n':len(comparisons),'comparisons':comparisons,'qwen':qwen_status,'no_ocr':True};write_json(folder/'text-sensitivity.json',result);return result

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--run-id',default='v0-first');p.add_argument('--qwen-pairs',action='store_true');a=p.parse_args();run(a.run_id,a.qwen_pairs)

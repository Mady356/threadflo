"""Select review/gallery cohorts and run isolated production components."""
import argparse
import json
import os
import subprocess
from .core import ROOT,OUT,manifest,read_rows,write_rows,write_json,model_pixels,empty_review,digest,run_folder

def gallery_cohorts(records,n=20):
    rows=[r for r in records if r['model']=='dino_logistic']
    correct=[r for r in rows if r['forced_prediction']==r['truth']]
    wrong=[r for r in rows if r['forced_prediction']!=r['truth']]
    best=sorted(correct,key=lambda r:(-r['confidence'],r['source_image_id']))[:n]
    best_ids={r['source_image_id'] for r in best}
    partial=sorted([r for r in correct if r['source_image_id'] not in best_ids],key=lambda r:(r['confidence'],r['source_image_id']))[:n]
    worst=sorted(wrong,key=lambda r:(-r['confidence'],r['source_image_id']))[:n]
    return {'best_classifier_examples':best,'low_confidence_correct_not_human_rated':partial,'confident_classifier_errors':worst}

def run(run_id,n=20,qwen_limit=0,dataset='all'):
    if dataset=='real' and run_id=='v0-first':raise ValueError('Use a new run ID for PDF-derived real evaluation')
    run_dir=run_folder(run_id);records=[];lookup={}
    if (run_dir/'pdf-candidates.jsonl').exists():
        from .review_real_assets import refresh
        refresh(run_id)
    for source in (('threadflo-real',) if dataset=='real' else ('ai4culture','indofashion','threadflo-real')):
        lookup.update({r['source_image_id']:r for r in manifest(source,run_id)})
        p=run_dir/f'{source}-predictions.jsonl'
        if p.exists():records+=read_rows(p)
    cohorts=gallery_cohorts(records,n) if dataset!='real' else {};selected={r['source_image_id'] for group in cohorts.values() for r in group}
    # Include a predeclared outcome-independent IndoFashion sample as well;
    # gallery extremes are not a prevalence sample.
    indo=sorted([r for r in lookup.values() if r['dataset']=='indofashion' and r['eligible_for_visual_benchmark']],key=lambda r:digest(['pipeline-sample',r['source_image_id']]))[:12]
    selected.update(r['source_image_id'] for r in indo)
    real=[r for r in lookup.values() if r['dataset']=='threadflo-real' and r['eligible_for_visual_benchmark']]
    selected.update(r['source_image_id'] for r in real)
    requests=[];reviews=[]
    for i,id in enumerate(sorted(selected)):
        row=lookup[id];source=OUT/'cache/pipeline-inputs'/f'{row["sha256"]}.png';source.parent.mkdir(parents=True,exist_ok=True)
        if not source.exists():model_pixels(row).save(source)
        requests.append({'id':id,'input':str(source),'output':str(run_dir/'gallery'/id),'qwen':i<qwen_limit})
        reviews.append(empty_review(row))
    write_json(run_dir/'gallery-selection.json',{'cohorts':cohorts,'random_indofashion_ids':[r['source_image_id'] for r in indo],'real_usable':len(real),'selection_note':'Best/partial/worst refer to classifier outcomes only. Surface quality awaits manual review; gallery extremes cannot estimate failure prevalence.'})
    review_path=run_dir/'manual-reviews.jsonl'
    existing={r['source_image_id']:r for r in read_rows(review_path)} if review_path.exists() else {}
    for r in reviews:existing.setdefault(r['source_image_id'],r)
    write_rows(review_path,list(existing.values()))
    pending=[]
    for r in requests:
        trace=run_dir/'gallery'/r['id']/'trace.json'
        old=json.loads(trace.read_text()) if trace.exists() else {}
        if not old or (r['qwen'] and old.get('qwenStatus')=='NOT_EVALUATED') or (lookup[r['id']].get('source_type')=='pdf' and 'componentPrompts' not in old):pending.append(r)
    write_json(run_dir/'pipeline-requests.json',pending)
    if pending:subprocess.run(['node','--import','tsx','scripts/vision-benchmark-pipeline.ts',str(run_dir/'pipeline-requests.json')],cwd=ROOT,check=True,env={**os.environ,'HF_HUB_OFFLINE':'1','TRANSFORMERS_OFFLINE':'1','PYTHONDONTWRITEBYTECODE':'1','THREADFLO_PERSISTENT_MODELS':'1'})
    if real:
        from .real_predictions import run as predict_real
        predict_real(run_id)

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--run-id',default='v0-first');p.add_argument('--gallery-count',type=int,default=20);p.add_argument('--qwen-limit',type=int,default=0);p.add_argument('--dataset',choices=['all','real'],default='all');a=p.parse_args();run(a.run_id,a.gallery_count,a.qwen_limit,a.dataset)

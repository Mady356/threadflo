"""Apply existing benchmark candidates to real pixels, without fitting or truth claims."""
import json
import time
import joblib
import numpy as np
from .core import OUT,MODEL,PIPELINE,manifest,run_folder,write_rows,cache_path
from .train import abstain

def run(run_id,baseline='v0-first'):
    folder=run_folder(run_id);records=[]
    models={}
    for dataset,task in [('ai4culture','pattern'),('indofashion','category')]:
        for name in ['dino_logistic','dino_mlp']:
            path=OUT/'artifacts'/baseline/dataset/f'{name}.joblib'
            if path.exists():models[(task,name)]=joblib.load(path)
    for row in manifest('threadflo-real',run_id):
        if not row['eligible_for_visual_benchmark']:continue
        path=folder/'gallery'/row['source_image_id']/'trace.json'
        if not path.exists():continue
        trace=json.loads(path.read_text())
        embedding=next((e for e in trace.get('result',{}).get('embeddings',[]) if e.get('dimension')==384 and e.get('level')=='whole'),None)
        if not embedding:
            records.append({'dataset':'threadflo-real','source_image_id':row['source_image_id'],'model':'dino_logistic','status':'INFERENCE_FAILURE','failure_tags':['DINO_FAILURE']});continue
        vector=np.asarray(embedding['vector'],dtype=np.float32)[None,:]
        cache=cache_path(row);cache.parent.mkdir(parents=True,exist_ok=True)
        np.savez_compressed(cache,vector=vector[0],model=MODEL,pipeline=PIPELINE,sha256=row['sha256'],runtime_ms=trace.get('result',{}).get('runtime',{}).get('dinov2',{}).get('inferMs',0))
        for (task,name),artifact in models.items():
            if artifact['model_version']!=MODEL or artifact['pipeline_version']!=PIPELINE:raise ValueError('Candidate model version mismatch')
            t=time.perf_counter();p=artifact['model'].predict_proba(vector);elapsed=(time.perf_counter()-t)*1000
            records.append({'dataset':'threadflo-real','source_image_id':row['source_image_id'],'task':task,'model':name,
              'prediction':str(abstain(p,artifact['classes'],artifact['threshold']['threshold'])[0]),
              'forced_prediction':str(artifact['classes'][p.argmax()]),'confidence':float(p.max()),
              'truth':None,'accuracy_status':'NOT_EVALUATED','status':'EVALUATED','classifier_runtime_ms':elapsed,
              'artifact_run':baseline,'threshold_source':'external validation only','failure_tags':[]})
    write_rows(folder/'threadflo-real-predictions.jsonl',records)

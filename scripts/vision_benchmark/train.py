"""Tiny frozen-feature candidates. Never imported by production."""
import argparse
import time
import warnings
import joblib
import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.neural_network import MLPClassifier
from sklearn.metrics import accuracy_score,precision_recall_fscore_support,confusion_matrix
from .core import OUT,SEED,MODEL,PIPELINE,manifest,eligible,select,cache_path,digest,write_json,write_rows,run_folder

def abstain(probabilities,classes,threshold):
    return np.asarray([classes[i] if confidence>=threshold else 'UNKNOWN' for i,confidence in zip(probabilities.argmax(1),probabilities.max(1))])

def choose_threshold(y,probabilities,classes,split='validation',target=.9):
    if split!='validation':raise ValueError('Threshold tuning is validation-only')
    candidates=[]
    for threshold in np.unique(np.r_[0,probabilities.max(1),1.000001]):
        pred=abstain(probabilities,classes,float(threshold));answered=pred!='UNKNOWN';count=int(answered.sum())
        precision=float(np.mean(pred[answered]==y[answered])) if count else None
        if count>=min(5,len(y)) and precision>=target:candidates.append((count,float(threshold),precision))
    if not candidates:return {'threshold':1.000001,'validation_precision':None,'validation_coverage':0.,'target':target,'tuned_on':'validation'}
    count,threshold,precision=max(candidates,key=lambda c:(c[0],-c[1]))
    return {'threshold':threshold,'validation_precision':precision,'validation_coverage':count/len(y),'target':target,'tuned_on':'validation'}

def metrics(y,pred,classes):
    if not len(y):return {'status':'NOT_EVALUATED','n':0}
    p,r,f,s=precision_recall_fscore_support(y,pred,labels=classes,zero_division=0)
    answered=np.asarray([x not in ('UNKNOWN','UNMAPPABLE') for x in pred]);count=int(answered.sum())
    order=list(classes)+['UNKNOWN','UNMAPPABLE']
    return {'status':'EVALUATED','n':len(y),'accuracy':float(accuracy_score(y,pred)),
      'macro_precision':float(p.mean()),'macro_recall':float(r.mean()),'macro_f1':float(f.mean()),
      'per_class':{str(c):{'precision':float(pp),'recall':float(rr),'f1':float(ff),'support':int(ss)} for c,pp,rr,ff,ss in zip(classes,p,r,f,s)},
      'precision_when_answered':float(np.mean(np.asarray(pred)[answered]==np.asarray(y)[answered])) if count else None,
      'coverage':count/len(y),'abstention_rate':1-count/len(y),'confusion_labels':order,
      'confusion_matrix':confusion_matrix(y,pred,labels=order).tolist()}

def run(dataset,run_id,per_class=0):
    run_folder(run_id)
    rows=select(eligible(manifest(dataset)),per_class);missing=[r for r in rows if not cache_path(r).exists()]
    if missing:raise RuntimeError(f'{len(missing)} embeddings missing. Run embed with the same selection; do not silently drop failures.')
    X=np.stack([np.load(cache_path(r))['vector'] for r in rows]);y=np.asarray([r['normalized_label'] for r in rows]);splits=np.asarray([r['split'] for r in rows])
    classes=np.asarray(sorted(set(y)));idx={s:np.where(splits==s)[0] for s in ('train','validation','holdout')}
    if any(not len(i) for i in idx.values()) or len(set(y[idx['train']]))!=len(classes):raise RuntimeError('Insufficient grouped split/class coverage')
    run_dir=run_folder(run_id);artifacts=OUT/'artifacts'/run_id/dataset;artifacts.mkdir(parents=True,exist_ok=True)
    summary={'dataset':dataset,'task':rows[0]['label_task'],'selection':{'per_class_group_cap':per_class or None,'images':len(rows),'split_counts':{s:len(i) for s,i in idx.items()},'split_groups':len({r['split_group_id'] for r in rows}),'manifest_checksum':digest(rows)},'classes':classes.tolist(),'models':{},'model':MODEL,'pipeline':PIPELINE,'production':False}
    records=[]
    for name,model in [('dino_logistic',LogisticRegression(C=10,max_iter=1000,random_state=SEED)),('dino_mlp',MLPClassifier(hidden_layer_sizes=(64,),alpha=.01,batch_size=64,max_iter=200,early_stopping=True,n_iter_no_change=15,random_state=SEED))]:
        t=time.perf_counter()
        with warnings.catch_warnings(record=True) as caught:model.fit(X[idx['train']],y[idx['train']])
        fit_ms=(time.perf_counter()-t)*1000
        validation=model.predict_proba(X[idx['validation']]);threshold=choose_threshold(y[idx['validation']],validation,model.classes_)
        t=time.perf_counter();prob=model.predict_proba(X[idx['holdout']]);infer_ms=(time.perf_counter()-t)*1000
        forced=model.classes_[prob.argmax(1)];pred=abstain(prob,model.classes_,threshold['threshold'])
        artifact=artifacts/f'{name}.joblib';joblib.dump({'model':model,'threshold':threshold,'classes':model.classes_,'model_version':MODEL,'pipeline_version':PIPELINE,'production':False,'trained_on':summary['selection']},artifact)
        summary['models'][name]={'forced':metrics(y[idx['holdout']],forced,classes),'selective':metrics(y[idx['holdout']],pred,classes),'threshold':threshold,'fit_ms':fit_ms,'classifier_batch_ms':infer_ms,'classifier_ms_per_image':infer_ms/len(pred),'artifact_bytes':artifact.stat().st_size,'warnings':[str(w.message) for w in caught]}
        for position,i in enumerate(idx['holdout']):
            r=rows[i];records.append({'dataset':dataset,'source_image_id':r['source_image_id'],'split':'holdout','split_group_id':r['split_group_id'],'task':r['label_task'],'truth':r['normalized_label'],'model':name,'prediction':str(pred[position]),'forced_prediction':str(forced[position]),'confidence':float(prob[position].max()),'classifier_runtime_ms':infer_ms/len(pred),'embedding_runtime_ms':float(np.load(cache_path(r))['runtime_ms']),'failure_tags':([] if pred[position]==y[i] else ['PATTERN_WRONG' if r['label_task']=='pattern' else 'CATEGORY_WRONG']) if pred[position]!='UNKNOWN' else [],'status':'EVALUATED'})
        print(dataset,name,json_metric(summary['models'][name]),flush=True)
    write_json(run_dir/f'{dataset}-training.json',summary);write_rows(run_dir/f'{dataset}-predictions.jsonl',records)
    return summary

def json_metric(result):
    return {k:result['forced'][k] for k in ('accuracy','macro_f1')}|{k:result['selective'][k] for k in ('precision_when_answered','coverage')}

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--dataset',required=True,choices=['ai4culture','indofashion']);p.add_argument('--run-id',default='v0-first');p.add_argument('--per-class',type=int,default=0);a=p.parse_args();run(a.dataset,a.run_id,a.per_class)

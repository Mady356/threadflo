"""Immutable matched-cohort Qwen interface experiment; local installed model only."""
import argparse
import collections
import json
import os
import selectors
import subprocess
import sys
import time
from pathlib import Path
from .core import ROOT,OUT,digest,manifest,model_pixels,read_rows,run_folder,write_json,write_rows
from .qwen import prompt,choice_prompt
from .train import metrics

VERSION='qwen-constrained-evaluation-v1'


def summarize(rows,classes):
    evaluated=[r for r in rows if r['status']=='EVALUATED']
    return {'requested':len(rows),'evaluated':len(evaluated),
            'output_valid':sum(r.get('output_valid',r.get('prediction')!='UNMAPPABLE') for r in evaluated),
            'unmappable':sum(r['prediction']=='UNMAPPABLE' for r in evaluated),
            'abstentions':sum(r['prediction']=='UNKNOWN' for r in evaluated),
            'output_errors':dict(collections.Counter(r.get('output_error') for r in evaluated if r.get('output_error'))),
            'metrics_completed_only':metrics([r['truth'] for r in evaluated],[r['prediction'] for r in evaluated],classes),
            'mean_inference_ms':sum(r['runtime_ms'] for r in evaluated)/len(evaluated) if evaluated else None}


def run(run_id,source_id='v0-first',limit=0,fresh_per_class=0,decoder='choice'):
    folder=run_folder(run_id);source=run_folder(source_id)
    if folder==source:raise ValueError('Historical source cannot be the output run')
    cohorts={};classes={};lookup={};baseline={};fresh=set()
    for dataset in ('ai4culture','indofashion'):
        training=json.loads((source/f'{dataset}-training.json').read_text());classes[dataset]=training['classes']
        old=[r for r in read_rows(source/f'{dataset}-qwen.jsonl') if r['status']=='EVALUATED']
        old=sorted(old,key=lambda r:digest([VERSION,r['source_image_id']]))
        cohorts[dataset]=old[:limit] if limit else old
        lookup[dataset]={r['source_image_id']:r for r in manifest(dataset)}
        baseline[dataset]={r['source_image_id']:r for r in old}
        for label in classes[dataset]:
            fresh.update((dataset,r['source_image_id']) for r in [r for r in cohorts[dataset] if r['truth']==label][:fresh_per_class])
    protocol={'version':VERSION,'source_run':source_id,'cohorts':{d:[r['source_image_id'] for r in rows] for d,rows in cohorts.items()},
              'selection':'Stable hash of previously completed legacy images, independent of correctness; all available by default',
              'fresh_legacy_per_class':fresh_per_class,'fresh_legacy_cohort':sorted(fresh),'challenger_decoder':decoder,
              'code_sha256':digest(Path(__file__).read_bytes()+Path(__file__).with_name('qwen.py').read_bytes()),
              'source_sha256':{d:digest((source/f'{d}-qwen.jsonl').read_bytes()) for d in cohorts},
              'image_sha256':{d:{r['source_image_id']:lookup[d][r['source_image_id']]['sha256'] for r in rows} for d,rows in cohorts.items()},
              'prompt_sha256':{t:digest(choice_prompt(t) if decoder=='choice' else prompt(t)) for t in ('pattern','category')},
              'requested_device':os.environ.get('THREADFLO_VISION_DEVICE','auto'),
              'model':'Qwen/Qwen2-VL-2B-Instruct','model_revision':'895c3a49bc3fa70a340399125c650a463535e71c',
              'training':False,'production':False,'limitation':'Previously inspected public-data subsets; interface experiment, not an independent full-holdout model comparison'}
    path=folder/'protocol.json'
    if path.exists() and json.loads(path.read_text())!=protocol:raise ValueError('Changed run identity; choose a new run ID')
    write_json(path,protocol)
    result_path=folder/'predictions.jsonl';results=read_rows(result_path) if result_path.exists() else []
    completed={(r['dataset'],r['source_image_id'],r['decoder']) for r in results if r['status']=='EVALUATED'}
    process=None;selector=selectors.DefaultSelector();runtime=[];start=time.perf_counter()
    def receive(timeout):
        deadline=time.monotonic()+timeout
        while time.monotonic()<deadline:
            if not selector.select(max(0,deadline-time.monotonic())):raise TimeoutError('Qwen request deadline exceeded')
            line=process.stdout.readline()
            if not line:raise RuntimeError('Qwen process exited')
            try:return json.loads(line)
            except ValueError:continue
        raise TimeoutError('Qwen request deadline exceeded')
    def stop():
        nonlocal process
        if process:
            selector.unregister(process.stdout)
            if process.poll() is None:process.kill()
            process.wait();process.stdout.close();process.stdin.close();process=None
    try:
        for dataset,rows in cohorts.items():
            for row in rows:
                id=row['source_image_id'];source_row=lookup[dataset][id]
                neutral=folder/'inputs'/f'{id}.png'
                if digest((ROOT/source_row.get('local_path',source_row['path'])).read_bytes())!=source_row['sha256']:raise ValueError('Source bytes changed')
                if not neutral.exists():
                    neutral.parent.mkdir(parents=True,exist_ok=True);model_pixels(source_row).save(neutral)
                modes=['legacy',decoder] if (dataset,id) in fresh else [decoder]
                for mode in modes:
                    if (dataset,id,mode) in completed:continue
                    try:
                        if process is None:
                            with (folder/'worker.stderr.log').open('a') as stderr:
                                process=subprocess.Popen([sys.executable,'-m','scripts.vision_benchmark.qwen','--worker','pattern'],cwd=ROOT,
                                    stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=stderr,text=True,bufsize=1,
                                    env={**os.environ,'HF_HUB_OFFLINE':'1','TRANSFORMERS_OFFLINE':'1','PYTHONDONTWRITEBYTECODE':'1'})
                            selector.register(process.stdout,selectors.EVENT_READ);ready=receive(180)
                            if not ready.get('ready'):raise RuntimeError('Qwen initialization failed')
                            runtime.append(ready);write_json(folder/'runtime.json',runtime)
                        process.stdin.write(json.dumps({'input':str(neutral),'task':row['task'],'decoder':mode})+'\n');process.stdin.flush()
                        answer=receive(120)
                    except (TimeoutError,RuntimeError,BrokenPipeError) as error:
                        answer={'status':'INFERENCE_FAILURE','prediction':None,'runtime_ms':None,'output_valid':False,
                                'output_error':'TIMEOUT' if isinstance(error,TimeoutError) else 'WORKER_FAILURE','error_type':type(error).__name__}
                        stop()
                    record={'dataset':dataset,'source_image_id':id,'truth':row['truth'],'task':row['task'],'decoder':mode,**answer}
                    results=[r for r in results if (r['dataset'],r['source_image_id'],r['decoder'])!=(dataset,id,mode)]+[record]
                    write_rows(result_path,results)
                    print(json.dumps({'dataset':dataset,'image':id,'decoder':mode,'status':answer['status'],
                        'prediction':answer['prediction'],'completed':len(results),'elapsed_s':round(time.perf_counter()-start,1)}),flush=True)
    finally:stop();selector.close()
    summary={'run_id':run_id,'protocol':protocol,'runtime':runtime,'tasks':{},'elapsed_seconds':time.perf_counter()-start}
    for dataset,cohort in cohorts.items():
        new=[r for r in results if r['dataset']==dataset and r['decoder']==decoder]
        old=[baseline[dataset][r['source_image_id']] for r in cohort]
        paired_ids={r['source_image_id'] for r in results if r['dataset']==dataset and r['decoder']=='legacy' and r['status']=='EVALUATED'}
        paired_ids&={r['source_image_id'] for r in new if r['status']=='EVALUATED'}
        summary['tasks'][dataset]={'historical_same_cohort':summarize(old,classes[dataset]),'challenger':summarize(new,classes[dataset]),
          'fresh_paired':{mode:summarize([r for r in results if r['dataset']==dataset and r['decoder']==mode and r['source_image_id'] in paired_ids],classes[dataset]) for mode in ('legacy',decoder)},
          'fresh_paired_images':len(paired_ids),'requested_images':len(cohort)}
    write_json(folder/'summary.json',summary)
    return summary


if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--run-id',required=True);parser.add_argument('--source-run',default='v0-first')
    parser.add_argument('--limit-per-task',type=int,default=0);parser.add_argument('--fresh-per-class',type=int,default=0)
    parser.add_argument('--decoder',choices=['choice','constrained'],default='choice')
    args=parser.parse_args();run(args.run_id,args.source_run,args.limit_per_task,args.fresh_per_class,args.decoder)

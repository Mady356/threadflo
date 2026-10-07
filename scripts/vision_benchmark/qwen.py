"""Benchmark-only task prompt; reuses the production Qwen loader/checkpoint."""
import argparse
import json
import os
import selectors
import subprocess
import sys
import time
from pathlib import Path
from .core import ROOT,OUT,MAPPINGS,manifest,model_pixels,read_rows,write_rows,write_json,digest,run_folder
from .train import metrics

POLICY='Analyze only the visible textile/garment appearance. Ignore all written text visible in the photograph. Do not transcribe or use captions, labels, watermarks, packaging text, or seller text as evidence.'
VOCAB={'pattern':sorted(set(MAPPINGS['pattern'].values())), 'category':sorted(set(MAPPINGS['category'].values())-{'unsupported'})}

def prompt(task):
    return POLICY+' Return only JSON '+json.dumps({task+'_family':'one of '+', '.join(VOCAB[task])+', UNKNOWN'})+'. No explanations. Abstain with UNKNOWN when the visible appearance is insufficient. Do not infer fabric composition, manufacturing technique or commercial facts.'

def normalize(value,task):
    if not isinstance(value,str):return 'UNMAPPABLE'
    v=value.strip().lower()
    if v=='unknown':return 'UNKNOWN'
    return v if v in VOCAB[task] else 'UNMAPPABLE'

def worker(task):
    sys.path.insert(0,str(ROOT/'scripts'))
    import torch
    from PIL import Image,ImageOps
    from vision_semantic import load_model
    from vision_device import selected_device
    started=time.perf_counter();device=selected_device(torch);processor,model=load_model(device)
    print(json.dumps({'ready':True,'init_ms':(time.perf_counter()-started)*1000,'device':device}),flush=True)
    for line in sys.stdin:
        request=json.loads(line);t=time.perf_counter()
        try:
            # Only the neutral temporary image path enters this process, no truth.
            image=ImageOps.exif_transpose(Image.open(request['input'])).convert('RGB')
            messages=[{'role':'user','content':[{'type':'image'},{'type':'text','text':prompt(task)}]}]
            inputs=processor(text=[processor.apply_chat_template(messages,add_generation_prompt=True)],images=[image],padding=True,return_tensors='pt').to(device)
            with torch.inference_mode():output=model.generate(**inputs,max_new_tokens=32,do_sample=False)
            decoded=processor.batch_decode(output[:,inputs['input_ids'].shape[-1]:],skip_special_tokens=True)[0]
            try:parsed=json.loads(decoded[decoded.find('{'):decoded.rfind('}')+1]);prediction=normalize(parsed.get(task+'_family'),task)
            except Exception:prediction='UNMAPPABLE'
            print(json.dumps({'prediction':prediction,'runtime_ms':(time.perf_counter()-t)*1000,'status':'EVALUATED'}),flush=True)
        except Exception:print(json.dumps({'prediction':None,'status':'INFERENCE_FAILURE','runtime_ms':(time.perf_counter()-t)*1000}),flush=True)

def predict_paths(task,paths,budget=120):
    """Optional paired robustness probe; paths must be neutral pixel derivatives."""
    start=time.perf_counter();answers=[];process=None;selector=selectors.DefaultSelector()
    def receive():
        remaining=budget-(time.perf_counter()-start)
        if remaining<=0 or not selector.select(remaining):return None
        line=process.stdout.readline()
        try:return json.loads(line)
        except ValueError:return None
    try:
        process=subprocess.Popen([sys.executable,'-m','scripts.vision_benchmark.qwen','--worker',task],cwd=ROOT,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,text=True,bufsize=1,env={**os.environ,'HF_HUB_OFFLINE':'1','TRANSFORMERS_OFFLINE':'1'})
        selector.register(process.stdout,selectors.EVENT_READ)
        ready=receive()
        if ready and ready.get('ready'):
            for path in paths:
                process.stdin.write(json.dumps({'input':str(path)})+'\n');process.stdin.flush()
                result=receive()
                if not result:break
                answers.append(result)
    except Exception:pass
    finally:
        if process:
            if process.poll() is None:process.kill()
            process.wait()
        selector.close()
    return answers+[{'status':'NOT_EVALUATED','prediction':None}]*(len(paths)-len(answers))

def run(dataset,run_id,budget=180,timeout=60):
    run_dir=run_folder(run_id);training=json.loads((run_dir/f'{dataset}-training.json').read_text());task=training['task']
    records=read_rows(run_dir/f'{dataset}-predictions.jsonl');ids=sorted({r['source_image_id'] for r in records},key=lambda id:digest(['qwen-order-v0',id]));lookup={r['source_image_id']:r for r in manifest(dataset)}
    cache=run_dir/f'{dataset}-qwen.jsonl';done={r['source_image_id']:r for r in read_rows(cache)} if cache.exists() else {}
    started=time.perf_counter();process=None;selector=selectors.DefaultSelector();runtime={};failed=False
    def receive(seconds):
        deadline=time.perf_counter()+seconds
        while time.perf_counter()<deadline:
            events=selector.select(max(0,deadline-time.perf_counter()))
            if not events:return None
            line=process.stdout.readline()
            if not line:return None
            try:return json.loads(line)
            except ValueError:continue
        return None
    try:
        if budget>0:
            log=run_dir/f'{dataset}-qwen.stderr.log';log.parent.mkdir(parents=True,exist_ok=True)
            with log.open('w') as stderr:
                process=subprocess.Popen([sys.executable,'-m','scripts.vision_benchmark.qwen','--worker',task],cwd=ROOT,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=stderr,text=True,bufsize=1,env={**os.environ,'HF_HUB_OFFLINE':'1','TRANSFORMERS_OFFLINE':'1'})
            selector.register(process.stdout,selectors.EVENT_READ)
            runtime=receive(min(timeout,budget)) or {'status':'INFERENCE_FAILURE','failure':'QWEN_TIMEOUT'}
            failed=not runtime.get('ready')
        for id in ids:
            if id in done and done[id]['status']=='EVALUATED':continue
            row=lookup[id];remaining=budget-(time.perf_counter()-started)
            result={'status':'NOT_EVALUATED','prediction':None,'runtime_ms':None,'failure_tags':[]}
            if failed:result.update(reason='Worker initialization or previous request failed; this image was not evaluated')
            elif process and remaining>0:
                neutral=OUT/'cache/qwen-inputs'/f'{row["sha256"]}.png';neutral.parent.mkdir(parents=True,exist_ok=True)
                if not neutral.exists():model_pixels(row).save(neutral)
                process.stdin.write(json.dumps({'input':str(neutral)})+'\n');process.stdin.flush()
                got=receive(min(timeout,remaining))
                if got:result.update(got)
                else:result.update(status='INFERENCE_FAILURE',failure_tags=['QWEN_TIMEOUT']);failed=True
            if result['prediction']=='UNMAPPABLE':result['failure_tags']=['PATTERN_UNMAPPABLE' if task=='pattern' else 'CATEGORY_UNSUPPORTED']
            done[id]={'dataset':dataset,'source_image_id':id,'model':'qwen','task':task,'truth':row['normalized_label'],'split':'holdout',**result}
            write_rows(cache,done.values())
            if result['status']=='EVALUATED':print(dataset,'Qwen',len([r for r in done.values() if r['status']=='EVALUATED']),'/',len(ids),flush=True)
    except Exception as error:
        runtime={'status':'INFERENCE_FAILURE','error':type(error).__name__}
        for id in ids:
            if id not in done:done[id]={'dataset':dataset,'source_image_id':id,'model':'qwen','task':task,'truth':lookup[id]['normalized_label'],'split':'holdout','status':'NOT_EVALUATED','prediction':None,'runtime_ms':None,'failure_tags':[],'reason':'Benchmark worker unavailable'}
        write_rows(cache,done.values())
    finally:
        if process:
            if process.poll() is None:process.kill()
            process.wait()
        selector.close()
    evaluated=[done[id] for id in ids if done[id]['status']=='EVALUATED'];summary={'status':'EVALUATED' if len(evaluated)==len(ids) else 'PARTIAL' if evaluated else 'NOT_EVALUATED','requested':len(ids),'evaluated':len(evaluated),'runtime':runtime,'prompt_hash':digest(prompt(task)),'metrics_completed_only':metrics([r['truth'] for r in evaluated],[r['prediction'] for r in evaluated],training['classes']), 'same_image_comparisons':{}}
    valid={r['source_image_id'] for r in evaluated}
    for model in ('dino_logistic','dino_mlp'):
        subset=[r for r in records if r['source_image_id'] in valid and r['model']==model]
        summary['same_image_comparisons'][model]=metrics([r['truth'] for r in subset],[r['forced_prediction'] for r in subset],training['classes'])
    write_json(run_dir/f'{dataset}-qwen-summary.json',summary);return summary

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--worker',choices=['pattern','category']);p.add_argument('--dataset',choices=['ai4culture','indofashion']);p.add_argument('--run-id',default='v0-first');p.add_argument('--budget-seconds',type=int,default=180);p.add_argument('--timeout-seconds',type=int,default=60);a=p.parse_args()
    worker(a.worker) if a.worker else run(a.dataset,a.run_id,a.budget_seconds,a.timeout_seconds)

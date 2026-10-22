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

def choice_prompt(task):
    labels=[*VOCAB[task],'UNKNOWN']
    options='; '.join(f'{chr(65+i)}: {label}' for i,label in enumerate(labels))
    return POLICY+f' Classify the visible {task} using these options: {options}. Choose UNKNOWN when appearance is insufficient. Return only the option letter. Do not infer material, manufacturing technique or commercial facts.'

def choice_token_ids(tokenizer,task):
    labels=[*VOCAB[task],'UNKNOWN'];tokens=[tokenizer.encode(chr(65+i),add_special_tokens=False) for i in range(len(labels))]
    if any(len(ids)!=1 for ids in tokens) or len({ids[0] for ids in tokens})!=len(tokens):raise ValueError('Option letters must be distinct single tokens')
    return labels,[ids[0] for ids in tokens]

def normalize(value,task):
    if not isinstance(value,str):return 'UNMAPPABLE'
    v=value.strip().lower()
    if v=='unknown':return 'UNKNOWN'
    return v if v in VOCAB[task] else 'UNMAPPABLE'

def parse_answer(decoded,task,token_limit=False):
    """Separate transport/format failures from a valid visual abstention."""
    start=decoded.find('{');end=decoded.rfind('}')
    try:
        if start<0 or end<start:raise ValueError('No complete JSON object')
        value=json.loads(decoded[start:end+1])
    except (ValueError,TypeError):
        return {'prediction':'UNMAPPABLE','output_valid':False,'output_error':'TOKEN_LIMIT' if token_limit else 'JSON_PARSE_ERROR'}
    key=task+'_family'
    if not isinstance(value,dict) or set(value)!={key} or not isinstance(value[key],str):
        return {'prediction':'UNMAPPABLE','output_valid':False,'output_error':'SCHEMA_ERROR'}
    prediction=normalize(value[key],task)
    return {'prediction':prediction,'output_valid':prediction!='UNMAPPABLE',
            'output_error':'OUT_OF_VOCABULARY' if prediction=='UNMAPPABLE' else None}

def token_constraint(tokenizer,task,prompt_length,eos_token_id):
    """Finite JSON language; only declared labels and UNKNOWN are reachable."""
    endings=eos_token_id if isinstance(eos_token_id,list) else [eos_token_id]
    paths=[tokenizer.encode(json.dumps({task+'_family':label}),add_special_tokens=False)
           for label in [*VOCAB[task],'UNKNOWN']]
    trie={}
    for path in paths:
        node=trie
        for token in path:node=node.setdefault(token,{})
        for token in endings:node[token]={}
    def allowed(_batch,input_ids):
        node=trie
        for token in input_ids[prompt_length:].tolist():
            if token not in node:raise ValueError('Generated tokens left the declared JSON language')
            node=node[token]
        return list(node) or endings
    return allowed,max(len(p) for p in paths)+1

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
            current_task=request.get('task',task)
            if current_task not in VOCAB:raise ValueError('Unsupported visual task')
            decoder=request.get('decoder','legacy')
            if decoder not in ('legacy','constrained','choice'):raise ValueError('Unsupported decoder')
            image=ImageOps.exif_transpose(Image.open(request['input'])).convert('RGB')
            messages=[{'role':'user','content':[{'type':'image'},{'type':'text','text':choice_prompt(current_task) if decoder=='choice' else prompt(current_task)}]}]
            inputs=processor(text=[processor.apply_chat_template(messages,add_generation_prompt=True)],images=[image],padding=True,return_tensors='pt').to(device)
            if decoder=='choice':
                labels,ids=choice_token_ids(processor.tokenizer,current_task)
                # One forward pass; classify only the declared single-token
                # choices. The conditional scores are not calibrated confidence.
                with torch.inference_mode():logits=model(**inputs,logits_to_keep=1).logits[0,-1,ids].float()
                scores=logits.softmax(-1).cpu().tolist();selected=max(range(len(scores)),key=scores.__getitem__)
                print(json.dumps({'prediction':labels[selected],'status':'EVALUATED','output_valid':True,'output_error':None,
                    'decoder':decoder,'runtime_ms':(time.perf_counter()-t)*1000,'generated_tokens':0,'stop_reason':'allowed_choice_scores',
                    'conditional_choice_scores':dict(zip(labels,scores)),'scores_calibrated':False}),flush=True)
                continue
            options={'max_new_tokens':32,'do_sample':False}
            eos=model.generation_config.eos_token_id
            if decoder=='constrained':
                allowed,limit=token_constraint(processor.tokenizer,current_task,inputs['input_ids'].shape[-1],eos)
                options.update(prefix_allowed_tokens_fn=allowed,max_new_tokens=limit)
            with torch.inference_mode():output=model.generate(**inputs,**options)
            generated=output[:,inputs['input_ids'].shape[-1]:]
            decoded=processor.batch_decode(generated,skip_special_tokens=True)[0]
            endings=eos if isinstance(eos,list) else [eos]
            limited=generated.shape[-1]>=options['max_new_tokens'] and int(generated[0,-1]) not in endings
            print(json.dumps({**parse_answer(decoded,current_task,limited),'runtime_ms':(time.perf_counter()-t)*1000,
                'status':'EVALUATED','decoder':decoder,'generated_tokens':int(generated.shape[-1]),
                'max_new_tokens':options['max_new_tokens'],'stop_reason':'token_limit' if limited else 'eos'}),flush=True)
        except Exception as error:print(json.dumps({'prediction':None,'status':'INFERENCE_FAILURE','output_valid':False,
            'output_error':'INFERENCE_FAILURE','error_type':type(error).__name__,'runtime_ms':(time.perf_counter()-t)*1000}),flush=True)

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

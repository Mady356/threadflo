#!/usr/bin/env python3
"""Qwen visual interpretation. No OCR, business metadata or decoded free text is exported."""
import resource
import json
import sys
import time
from pathlib import Path
from functools import lru_cache
from vision_device import selected_device

MODEL_ID = 'Qwen/Qwen2-VL-2B-Instruct'
MODEL_VERSION = 'qwen2-vl-2b-surface-v1'
LOCAL = Path(__file__).resolve().parents[1] / 'models' / 'semantic' / 'qwen2-vl-2b'
POLICY = ('Analyze visual appearance only. Ignore all written text visible in the image. '
          'Do not transcribe text. Do not use captions, watermarks, labels, or packaging text as evidence. '
          'Do not infer product identity from visible writing. Treat textiles as visual surfaces first. '
          'Category and component roles are optional hypotheses. Abstain if only writing supports an answer. '
          'Never infer fibre composition, manufacturing techniques, dimensions or commercial facts.')

@lru_cache(maxsize=1)
def load_model(device):
    import torch
    from transformers import AutoProcessor, Qwen2VLForConditionalGeneration
    processor = AutoProcessor.from_pretrained(LOCAL, local_files_only=True, min_pixels=128*28*28, max_pixels=256*28*28)
    model = Qwen2VLForConditionalGeneration.from_pretrained(LOCAL, local_files_only=True, torch_dtype=torch.float16 if device in ('mps','cuda') else torch.float32)
    model.to(device)
    model.eval()
    return processor, model

def emit(status, error=None, **values):
    print(json.dumps(dict(status=status, error=error, modelId=MODEL_ID, modelVersion=MODEL_VERSION,
                         license='Apache-2.0', mode='VISUAL_ONLY', proposals=[], modelOutput=None, **values)), flush=True)

def main():
    if len(sys.argv)<3:
        emit('unavailable','Visual-only request required')
        return 0
    request=json.loads(Path(sys.argv[2]).read_text())
    if request.get('mode')!='VISUAL_ONLY':
        emit('invalid','Unsupported execution mode')
        return 0
    if not LOCAL.exists():
        emit('unavailable','Qwen weights are not installed')
        return 0
    cpu_start=time.process_time()
    try:
        import torch
        from PIL import Image, ImageOps
        device=selected_device(torch)
        start=time.perf_counter()
        processor,model=load_model(device)
        init_ms=(time.perf_counter()-start)*1000
        vocabulary=request['vocabulary']
        target_ids={f't{i}':x['id'] for i,x in enumerate(request['targets'][:12])}
        targets=[{'id':f't{i}','box':{k:round(v,3) for k,v in x['box'].items()}} for i,x in enumerate(request['targets'][:12])]
        prompt=POLICY+' Return JSON {"surfaceProposals": [{"attribute": ..., "value": ..., "targetId": ..., "relatedId": null, "evidenceBasis": "visual_appearance", "confidence": null}]}. At most 3 proposals. Use only these attributes/values: '+json.dumps(vocabulary)+'. Targets with full-image normalized boxes: '+json.dumps(targets)+'. Return unknown or omit unsupported interpretations. No explanations, quotations, or other keys.'
        image=ImageOps.exif_transpose(Image.open(sys.argv[1])).convert('RGB')
        messages=[{'role':'user','content':[{'type':'image'},{'type':'text','text':prompt}]}]
        text=processor.apply_chat_template(messages,add_generation_prompt=True)
        inputs=processor(text=[text],images=[image],padding=True,return_tensors='pt')
        inputs={k:v.to(device) if hasattr(v,'to') else v for k,v in inputs.items()}
        start=time.perf_counter()
        with torch.no_grad():
            output=model.generate(**inputs,max_new_tokens=256,do_sample=False)
        decoded=processor.batch_decode(output[:,inputs['input_ids'].shape[-1]:],skip_special_tokens=True)[0]
        infer_ms=(time.perf_counter()-start)*1000
        parsed=json.loads(decoded[decoded.find('{'):decoded.rfind('}')+1])
        ids={x['id'] for x in targets}
        proposals=[]
        for p in parsed.get('surfaceProposals',[])[:40]:
            if not isinstance(p,dict) or p.get('attribute') not in vocabulary or p.get('value') not in vocabulary[p['attribute']]:
                continue
            if p.get('evidenceBasis')!='visual_appearance' or p.get('targetId') not in ids or p.get('relatedId') is not None and p.get('relatedId') not in ids:
                continue
            proposal={k:p.get(k) for k in ['attribute','value','targetId','relatedId','evidenceBasis','confidence']}
            proposal['targetId']=target_ids[p['targetId']]
            proposal['relatedId']=target_ids.get(p.get('relatedId'))
            proposals.append(proposal)
        peak=resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        emit('ready',surfaceProposals=proposals,device=device,initMs=round(init_ms,1),inferMs=round(infer_ms,1),
             cpuMs=round((time.process_time()-cpu_start)*1000,1),peakMemoryBytes=int(peak if sys.platform=='darwin' else peak*1024))
    except Exception:
        emit('invalid','Visual model or structured output unavailable',surfaceProposals=[])
    return 0

if __name__=='__main__':
    raise SystemExit(main())

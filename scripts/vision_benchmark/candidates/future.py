"""Prepared official-model adapters. Nothing is installed/downloaded implicitly."""
import argparse
import json
import time
from pathlib import Path
from PIL import Image

def dinov3(image,model_dir):
    import torch
    from transformers import AutoImageProcessor,AutoModel
    start=time.perf_counter()
    processor=AutoImageProcessor.from_pretrained(model_dir,local_files_only=True,trust_remote_code=False)
    model=AutoModel.from_pretrained(model_dir,local_files_only=True,trust_remote_code=False,use_safetensors=True).eval()
    init=(time.perf_counter()-start)*1000;start=time.perf_counter()
    with torch.inference_mode():output=model(**processor(images=image,return_tensors='pt'))
    tokens=output.last_hidden_state;registers=model.config.num_register_tokens
    return {'status':'EVALUATED','model':'dinov3','dimension':int(tokens.shape[-1]),
            'embedding':tokens[0,0].tolist(),'patch_features':tokens[0,1+registers:].tolist(),
            'processed_size':list(processor(images=image,return_tensors='pt')['pixel_values'].shape[-2:]),
            'patch_size':model.config.patch_size,'excluded_register_tokens':registers,
            'runtime':{'initialization_ms':init,'inference_ms':(time.perf_counter()-start)*1000},
            'device':'cpu','fine_tuned':False}

def sam3(image,checkpoint,prompt):
    import torch
    if not torch.cuda.is_available():return {'status':'NOT_EVALUATED','reason':'Official isolated CUDA runtime required'}
    from sam3.model_builder import build_sam3_image_model
    from sam3.model.sam3_image_processor import Sam3Processor
    from scripts.vision_pretrained import mask_runs
    start=time.perf_counter()
    model=build_sam3_image_model(checkpoint_path=str(checkpoint),load_from_HF=False,device='cuda')
    processor=Sam3Processor(model);init=(time.perf_counter()-start)*1000;start=time.perf_counter()
    with torch.inference_mode():
        state=processor.set_image(image)
        output=processor.set_text_prompt(state=state,prompt=prompt)
    torch.cuda.synchronize()
    return {'status':'EVALUATED','model':'sam3','masks':[mask_runs(m.squeeze().cpu().numpy()>0) for m in output['masks']],
            'boxes':output['boxes'].cpu().tolist(),'scores':output['scores'].cpu().tolist(),
            'mask_encoding':'row_runs','width':image.width,'height':image.height,'prompt':prompt,
            'runtime':{'initialization_ms':init,'inference_ms':(time.perf_counter()-start)*1000},'device':'cuda'}

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--model',choices=['dinov3','sam3'],required=True)
    p.add_argument('--checkpoint',type=Path,required=True);p.add_argument('--revision',required=True)
    p.add_argument('--input',type=Path,required=True);p.add_argument('--output',type=Path,required=True)
    p.add_argument('--prompt',choices=['fabric','textile','garment','clothing','piece of fabric'],default='textile')
    args=p.parse_args()
    from ..core import write_json,digest
    import hashlib
    def checksum(path):
        h=hashlib.sha256()
        with path.open('rb') as f:
            for chunk in iter(lambda:f.read(1024*1024),b''):h.update(chunk)
        return h.hexdigest()
    checkpoint_hashes={}
    with Image.open(args.input) as im:image=Image.frombytes('RGB',im.size,im.convert('RGB').tobytes())
    try:
        if not args.checkpoint.exists():raise FileNotFoundError('Provision the approved official checkpoint locally first')
        files=sorted(args.checkpoint.glob('*.safetensors')) if args.checkpoint.is_dir() else [args.checkpoint]
        if not files:raise FileNotFoundError('Official safetensors checkpoint missing')
        checkpoint_hashes={p.name:checksum(p) for p in files}
        result=dinov3(image,args.checkpoint) if args.model=='dinov3' else sam3(image,args.checkpoint,args.prompt)
    except (ImportError,FileNotFoundError) as e:result={'status':'NOT_EVALUATED','reason':str(e)}
    except Exception as e:result={'status':'INFERENCE_FAILURE','reason':str(e)}
    result.update(revision=args.revision,image_pixel_sha256=digest(image.tobytes()),benchmark_only=True,checkpoint_sha256=checkpoint_hashes)
    write_json(args.output,result)

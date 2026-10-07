"""Frozen embeddings via Threadflo's existing run_dino (same weights/preprocessing)."""
import argparse
import sys
import time
import numpy as np
from PIL import Image
from .core import ROOT,OUT,MODEL,PIPELINE,manifest,eligible,select,model_pixels,cache_path,write_json

def run(dataset,per_class=0,batch_size=32):
    sys.path.insert(0,str(ROOT/'scripts'))
    from vision_pretrained import run_dino
    rows=select(eligible(manifest(dataset)),per_class);pending=[r for r in rows if not cache_path(r).exists()]
    records=[];started=time.perf_counter()
    for start in range(0,len(pending),batch_size):
        batch=pending[start:start+batch_size];images=[];kept=[]
        for r in batch:
            try:images.append(model_pixels(r));kept.append(r)
            except Exception as e:records.append({'id':r['source_image_id'],'failure':'DINO_FAILURE','error':type(e).__name__})
        if not images:continue
        # A pixel-only packing adapter: existing run_dino crops each image and
        # applies its original resize/normalize/backbone unchanged. No labels.
        sheet=Image.new('RGB',(sum(im.width for im in images),max(im.height for im in images)))
        prompts=[];x=0
        for i,im in enumerate(images):
            sheet.paste(im,(x,0));prompts.append({'id':f'input-{i}','label':None,'level':'whole','dino':True,'box':{'x':x,'y':0,'width':im.width,'height':im.height}});x+=im.width
        t=time.perf_counter()
        try:
            result=run_dino(sheet,prompts);elapsed=(time.perf_counter()-t)*1000
            if len(result['embeddings'])!=len(kept):raise RuntimeError('Incomplete embeddings')
            for r,e in zip(kept,result['embeddings']):
                v=np.asarray(e['vector'],dtype=np.float32)
                if v.shape!=(384,) or not np.isfinite(v).all() or np.linalg.norm(v)<.1:raise RuntimeError('Invalid vector')
                dest=cache_path(r);dest.parent.mkdir(parents=True,exist_ok=True)
                np.savez_compressed(dest,vector=v,model=MODEL,pipeline=PIPELINE,sha256=r['sha256'],runtime_ms=result['inferMs']/len(kept),batch_size=len(kept))
            records.append({'batch':start,'images':len(kept),'wall_ms':elapsed,'init_ms':result['initMs'],'infer_ms':result['inferMs'],'device':result['device']})
        except Exception as e:records.append({'batch':start,'images':len(kept),'failure':'DINO_FAILURE','error':str(e)[:200]})
        print(f'{dataset}: {min(start+batch_size,len(pending))}/{len(pending)} embeddings; {time.perf_counter()-started:.1f}s',flush=True)
        write_json(OUT/'results'/f'embedding-{dataset}.json',{'dataset':dataset,'selected':len(rows),'reused':len(rows)-len(pending),'records':records})
    return records

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--dataset',required=True,choices=['ai4culture','indofashion']);p.add_argument('--per-class',type=int,default=0);p.add_argument('--batch-size',type=int,default=32);a=p.parse_args();run(a.dataset,a.per_class,a.batch_size)

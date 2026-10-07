"""Deterministic, prediction-blind review pool. Never modifies historical runs."""
import argparse
import collections
import math
from .core import digest, model_pixels, read_rows, run_folder, write_json, write_rows

def sample(rows, approved, count=100):
    unique={}
    for r in sorted(rows,key=lambda r:r['source_image_id']):
        if not r.get('automatic_rejection') and not r.get('duplicate_of'):
            unique.setdefault(r['split_group_id'],r)
    candidates=list(unique.values())
    selected=[r for r in candidates if r['source_image_id'] in approved]
    selected.sort(key=lambda r:digest(['queue-v1',r['source_image_id']]))
    selected=selected[:count];seen={r['source_image_id'] for r in selected}
    buckets=collections.defaultdict(list)
    for r in candidates:
        if r['source_image_id'] in seen:continue
        # Pixels only; no semantic inference from source names or written labels.
        im=model_pixels(r).resize((16,16));rgb=im.resize((1,1)).getpixel((0,0))
        key=(int(r['source_page'])//10,round(math.log2(r['width']/r['height'])),
             int(math.log2(r['width']*r['height'])),tuple(v//64 for v in rgb))
        buckets[key].append(r)
    for pool in buckets.values():pool.sort(key=lambda r:digest(['queue-v1',r['source_image_id']]))
    ordered=sorted(buckets,key=lambda k:digest(k))
    while len(selected)<min(count,len(candidates)):
        for key in ordered:
            if buckets[key] and len(selected)<count:selected.append(buckets[key].pop())
    return selected

def prepare(run_id='v1-pretrained-bakeoff',count=100):
    if run_id in ('v0-first','v0-real-pdf'):raise ValueError('Historical runs are immutable')
    folder=run_folder(run_id)
    if folder.exists():raise ValueError('Run already exists; reviews will not be overwritten')
    source=run_folder('v0-real-pdf')
    assets=read_rows(source/'pdf-candidates.jsonl')
    approved={r['source_image_id'] for r in read_rows(source/'asset-reviews.jsonl')
              if r['eligibility']=='VISUAL_BENCHMARK_ELIGIBLE'}
    selected=sample(assets,approved,count)
    for i,r in enumerate(selected):
        r.update(queue_position=i+1,eligibility='MANUAL_REVIEW_REQUIRED',eligible_for_visual_benchmark=False,
                 benchmark_partition='holdout' if int(digest(['partition-v1',r['split_group_id']])[:8],16)%5==0 else 'development')
    write_rows(folder/'pdf-candidates.jsonl',selected)
    write_json(folder/'bakeoff-config.json',{
        'version':'bakeoff-v1','source_run':'v0-real-pdf','queue_size':len(selected),
        'sampling':'prior approved + round-robin page/aspect/area/RGB bins; one duplicate group representative',
        'dino_clustering':'NOT_USED: no complete candidate embedding pool',
        'human_adjudication_minimum':30,'human_adjudication_target':50,
        'decorative_subset_target':20,'predictions_hidden_during_annotation':True,
        'prompt_matrix':{'GDINO_A':['fabric'],'GDINO_B':['textile'],'GDINO_C':['garment','fabric'],'GDINO_D':['clothing','textile']},
        'prompt_selection_partition':'development','final_evaluation_partition':'holdout',
        'queue_identity':digest([(r['source_image_id'],r['sha256'],r['benchmark_partition']) for r in selected]),
        'status':'WAITING_FOR_HUMAN_ANNOTATIONS','production_promotion_allowed':False})
    from .review_real_assets import refresh
    refresh(run_id)
    return {'run_id':run_id,'queue_size':len(selected),'prior_approved_included':sum(r['source_image_id'] in approved for r in selected),
            'partitions':dict(collections.Counter(r['benchmark_partition'] for r in selected))}

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--run-id',default='v1-pretrained-bakeoff');p.add_argument('--count',type=int,default=100)
    a=p.parse_args()
    if not 30<=a.count<=200:p.error('count must be 30–200')
    print(prepare(a.run_id,a.count))

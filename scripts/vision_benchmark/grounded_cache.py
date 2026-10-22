"""Optional development-only cache warming; never selects or scores a prompt.

Use a disjoint tail while the ordinary runner processes the head. This process
never writes run results. Concurrent CPU timings are workload observations, not
isolated latency measurements. Do not run it for holdout.
"""
import argparse
import json
from PIL import Image
from .core import read_rows,run_folder
from .candidates.grounded import GroundedSAM2,PROMPTS
from .cache_lock import image_lock

def run(run_id,tail):
    folder=run_folder(run_id)
    if (folder/'selected-config.json').exists():raise ValueError('Development already frozen')
    rows=[r for r in read_rows(folder/'real-manifest.jsonl') if r['benchmark_partition']=='development']
    if not 1<=tail<=len(rows)//3:raise ValueError('Only a small disjoint development tail can be prewarmed')
    candidate=GroundedSAM2()
    for row in reversed(rows[-tail:]):
        with Image.open(folder/'gallery'/row['source_image_id']/'input.png') as im:image=im.convert('RGB')
        for prompt in PROMPTS:
            with image_lock(image):
                detection=candidate.predict(image,prompt);candidate.refine(image,detection)
        print('Cached development image '+row['source_image_id'],flush=True)

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--run-id',default='v2-grounded-surfaces');p.add_argument('--tail',type=int,default=20)
    args=p.parse_args();run(args.run_id,args.tail)

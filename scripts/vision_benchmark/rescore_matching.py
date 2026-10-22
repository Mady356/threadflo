"""Re-score frozen baseline, grounded, grouped and decoration masks without inference."""
import argparse
import collections
import json
from pathlib import Path
import numpy as np
from scipy.optimize import linear_sum_assignment
from .core import digest,read_rows,run_folder,write_json,write_rows
from .bakeoff_metrics import instances
from .score_real import ground_truth,regions_for,decode_mask
from .candidates.grounded import mask_array


def compare(predicted,truth,valid):
    scores=instances(predicted,truth,valid);iou=np.zeros((len(predicted),len(truth)))
    for i,a in enumerate(predicted):
        for j,b in enumerate(truth):
            a1=a&valid;b1=b&valid;iou[i,j]=(a1&b1).sum()/max(1,(a1|b1).sum())
    ii,jj=linear_sum_assignment(-iou)
    old=[(int(i),int(j),float(iou[i,j])) for i,j in zip(ii,jj) if iou[i,j]>=.5]
    return {'old_matches':len(old),'new_matches':len(scores['matches']),
            'old_matched_iou':float(np.mean([m[2] for m in old])) if old else None,
            'new_matched_iou':scores['mean_matched_iou'],
            'new_precision':scores['surface_precision'],'new_recall':scores['surface_recall'],
            'truth_count':len(truth),'prediction_count':len(predicted),
            'changed':old!=scores['matches']}


def run(run_id):
    source=run_folder('v2-grounded-surfaces');folder=run_folder(run_id)
    identity={'source_run':'v2-grounded-surfaces','matching':'maximum threshold-valid cardinality, then total IoU',
              'code_sha256':digest(Path(__file__).read_bytes()+Path(__file__).with_name('bakeoff_metrics.py').read_bytes()),
              'source_sha256':{name:digest((source/name).read_bytes()) for name in ('surface-annotations.jsonl','grounded-results.jsonl','baseline-mask-scores.jsonl')},
              'inference':False,'production':False}
    if (folder/'protocol.json').exists() and json.loads((folder/'protocol.json').read_text())!=identity:raise ValueError('Changed run identity')
    write_json(folder/'protocol.json',identity)
    anns={a['image_id']:a for a in read_rows(source/'surface-annotations.jsonl')};records=[]
    rows=read_rows(source/'real-manifest.jsonl')
    for row in rows:
        id=row['source_image_id'];a=anns[id];truth,decor,ignore,_=ground_truth(a);size=(a['width'],a['height'])
        def record(model,masks,target=truth):
            records.append({'image_id':id,'partition':row['benchmark_partition'],'model':model,**compare(masks,target,~ignore)})
        trace=json.loads((source/'gallery'/id/'trace.json').read_text())['result']
        for view in ('current_threadflo_surfaces','classical_visible_patches','sam2_surface_prompt_proposals'):
            record(view,[decode_mask(r,size) for r in regions_for(trace,view)])
        for prompt in list('ABCDEFG') if row['benchmark_partition']=='development' else ['G']:
            prediction=json.loads((source/'candidates'/id/f'{prompt}.json').read_text())
            record('grounded_'+prompt,[mask_array(m,size) for m in prediction['refinement']['masks']])
        post=json.loads((source/'candidates'/id/'postprocess.json').read_text())
        for name,group in post['grouped'].items():record('grouping_'+name,[mask_array(m,size) for m in group['masks']])
        for name,regions in post['decorators'].items():record('decoration_'+name,[mask_array(m['mask'],size) for m in regions],decor)
    write_rows(folder/'scores.jsonl',records)
    grouped=collections.defaultdict(list)
    for r in records:grouped[(r['partition'],r['model'])].append(r)
    summary={'run_id':run_id,'comparisons':len(records),'changed_assignments':[r for r in records if r['changed']],
             'changed_match_counts':[r for r in records if r['old_matches']!=r['new_matches']],'metrics':{}}
    for (phase,model),items in grouped.items():
        summary['metrics'].setdefault(phase,{})[model]={
          'images':len(items),'precision':float(np.mean([r['new_precision'] for r in items if r['new_precision'] is not None])) if any(r['new_precision'] is not None for r in items) else None,
          'recall':float(np.mean([r['new_recall'] for r in items if r['new_recall'] is not None])) if any(r['new_recall'] is not None for r in items) else None}
    write_json(folder/'summary.json',summary);print(json.dumps({k:v for k,v in summary.items() if k!='metrics'},indent=2))


if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--run-id',required=True);run(parser.parse_args().run_id)

"""Open the existing annotation UI on a NEW development-only review snapshot."""
import argparse
import copy
import json
from .core import read_rows,write_rows,write_json,run_folder,digest

def prepare(run_id='v2-grounded-surfaces'):
    folder=run_folder(run_id);protocol=json.loads((folder/'protocol.json').read_text())
    source=run_folder(protocol['source_run']);target_id=run_id+'-grouping-review';target=run_folder(target_id)
    if target.exists():return target_id
    queue=read_rows(folder/'grouping-review-queue.jsonl');ids={r['image_id'] for r in queue}
    rows=[r for r in read_rows(folder/'real-manifest.jsonl') if r['source_image_id'] in ids]
    if any(r['benchmark_partition']!='development' for r in rows):raise ValueError('Holdout excluded from development annotation queue')
    reviews=[copy.deepcopy(r) for r in read_rows(source/'asset-reviews.jsonl') if r['source_image_id'] in ids]
    # Existing polygons and human provenance remain intact. New group IDs require
    # explicit reviewer action; no model-assisted identity assignments are inserted.
    write_rows(target/'pdf-candidates.jsonl',rows);write_rows(target/'asset-reviews.jsonl',reviews)
    write_json(target/'grouping-instructions.json',{'source_run':run_id,'count':len(rows),
       'instructions':'Select each textile polygon. Assign identical group IDs only when disconnected patches belong to the same physical textile; distinct textiles get distinct IDs. Leave uncertain identities blank. Save locally. No category or material needed.',
       'scoring':'This review snapshot never mutates frozen v1/v2 results. Import explicit group labels into a future evaluation snapshot.',
       'review_status':'PENDING_GROUPING_REVIEW'})
    from .review_real_assets import refresh
    refresh(target_id)
    return target_id

def score_groups(run_id):
    """Score supplemental human IDs without replacing frozen mask ground truth."""
    from PIL import Image
    from .grounded_surfaces import validate_frozen
    from .grounded_postprocess import grouping_metrics
    from .candidates.grounded import mask_array
    from .review_real_assets import refresh
    folder=run_folder(run_id);validate_frozen(folder)
    target_id=prepare(run_id);refresh(target_id);target=run_folder(target_id)
    frozen={a['image_id']:a for a in read_rows(folder/'surface-annotations.jsonl')}
    selected=json.loads((folder/'selected-config.json').read_text())['prompt_id']
    records=[]
    for annotation in read_rows(target/'surface-annotations.jsonl'):
        id=annotation['image_id'];original=frozen[id]
        if annotation['image_sha256']!=original['image_sha256']:raise ValueError('Grouping review image changed')
        geometry=lambda a:{s['surface_id']:s['segmentation'] for s in a['surfaces']}
        if geometry(annotation)!=geometry(original):raise ValueError('Masks were edited; create a new mask-scoring snapshot before comparing grouping')
        if not all(s.get('review_status')=='human_verified' for s in annotation['surfaces']):continue
        if not all(s.get('surface_group_id') for s in annotation['surfaces']):continue
        prediction_path=folder/'candidates'/id/'postprocess.json'
        if not prediction_path.exists():raise ValueError('Complete candidate postprocessing before scoring human groups')
        prediction=json.loads(prediction_path.read_text())
        candidate=json.loads((folder/'candidates'/id/f'{selected}.json').read_text())
        size=(original['width'],original['height'])
        masks=[mask_array(m,size) for m in candidate['refinement']['masks']]
        # Only supplement group IDs; original negatives, polygons and ignored areas stay frozen.
        truth=copy.deepcopy(original);groups={s['surface_id']:s['surface_group_id'] for s in annotation['surfaces']}
        for surface in truth['surfaces']:surface['surface_group_id']=groups[surface['surface_id']]
        for name,result in prediction['grouped'].items():
            records.append({'image_id':id,'partition':'development','grouper':name,
              'physical_identity':grouping_metrics(masks,result['groups'],truth),
              'human_group_annotation_sha256':digest(annotation),'source_review_run':target_id})
    write_rows(folder/'grouping-human-scores.jsonl',records)
    print({'scored_images':len({r['image_id'] for r in records}),'grouping_records':len(records)},flush=True)
    return records

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--run-id',default='v2-grounded-surfaces');p.add_argument('--serve',action='store_true');p.add_argument('--score',action='store_true');p.add_argument('--port',type=int,default=3042)
    a=p.parse_args();target=prepare(a.run_id);print(target,flush=True)
    if a.score:score_groups(a.run_id)
    elif a.serve:
        from .review_real_assets import serve
        serve(target,a.port)

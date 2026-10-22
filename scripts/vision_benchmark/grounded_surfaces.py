"""v2 orchestration: immutable cohort, development-only selection, one holdout pass."""
import argparse
import collections
import json
import shutil
import time
import re
from pathlib import Path
import numpy as np
from PIL import Image
from .core import ROOT, digest, read_rows, write_rows, write_json, run_folder
from .bakeoff_metrics import foreground, instances, require_human_benchmark
from .score_real import ground_truth, union, latency, overlay
from .candidates.grounded import PROMPTS, CONFIG, GroundedSAM2, mask_array

VERSION = 'grounded-surfaces-v2.1'
PROTOCOL = {'version': VERSION, 'prompts': PROMPTS, 'detection': CONFIG,
 'selection': 'development only; maximize .5*IoU + .25*patch_recall + .25*patch_precision - .1*merge_rate - .1*split_rate; lexical tie break',
 'minimum_success': 'all configurations must finish every development image; no failure-based subset selection',
 'holdout': 'freeze one prompt before holdout; fixed grouping and decoration diagnostics, no holdout-based selection',
 'grouping': 'no physical identity scores without explicit human group IDs',
 'decoration': 'partial positive labels: precision/usefulness/noise null unless separately adjudicated',
 'training': False, 'production_changes': False}

def file_inventory(folder):
    return {str(p.relative_to(folder)): digest(p.read_bytes()) for p in sorted(folder.rglob('*')) if p.is_file()}

def validate_frozen(folder):
    protocol=json.loads((folder/'protocol.json').read_text())
    if digest((folder/'surface-annotations.jsonl').read_bytes())!=protocol['annotation_sha256']:
        raise ValueError('Frozen scoring annotations changed')
    rows=read_rows(folder/'real-manifest.jsonl')
    identity=digest([(r['source_image_id'],r['sha256'],r['benchmark_partition']) for r in rows])
    if identity!=protocol['cohort_sha256']:raise ValueError('Frozen cohort or split changed')
    return protocol

def prepare(run_id, source_id='v1-pretrained-bakeoff'):
    if run_id in ('v0-first', 'v0-real-pdf', 'v1-pretrained-bakeoff'): raise ValueError('Historical run is immutable')
    folder = run_folder(run_id); source = run_folder(source_id)
    if folder.exists():
        if not (folder/'protocol.json').exists(): raise ValueError('Refusing to reuse unrelated run')
        return folder
    assets = read_rows(source/'real-manifest.jsonl')
    annotations = require_human_benchmark(read_rows(source/'surface-annotations.jsonl'))
    verified = {a['image_id'] for a in annotations}
    rows = [r for r in assets if r['eligible_for_visual_benchmark'] and r['source_image_id'] in verified]
    if any(not re.fullmatch('[a-f0-9]{24}',r['source_image_id']) or not re.fullmatch('[a-f0-9]{64}',r['sha256'])
           or r['benchmark_partition'] not in ('development','holdout') for r in rows):
        raise ValueError('Invalid frozen asset identity or split')
    if len({r['sha256'] for r in rows}) != len(rows) or len({r['split_group_id'] for r in rows}) != len(rows):
        raise ValueError('Duplicate benchmark observations')
    original_summary = json.loads((source/'mask-summary.json').read_text())
    if len(rows) != original_summary['unique_scored_cohort']: raise ValueError('Cohort changed from v1')
    write_json(folder/'historical-integrity.json', {'source_run': source_id, 'files': file_inventory(source)})
    write_rows(folder/'real-manifest.jsonl', rows)
    write_rows(folder/'surface-annotations.jsonl', [a for a in annotations if a['image_id'] in {r['source_image_id'] for r in rows}])
    for name in ('mask-scores.jsonl','mask-summary.json'):
        shutil.copy2(source/name, folder/('baseline-'+name))
    for row in rows:
        src = source/'gallery'/row['source_image_id']; dst = folder/'gallery'/row['source_image_id']
        dst.mkdir(parents=True)
        for p in src.iterdir():
            if p.name in ('input.png', 'trace.json') or p.name.startswith('score-'): shutil.copy2(p, dst/p.name)
    identity = digest([(r['source_image_id'],r['sha256'],r['benchmark_partition']) for r in rows])
    write_json(folder/'protocol.json', {**PROTOCOL, 'source_run': source_id, 'cohort_sha256': identity,
               'annotation_sha256': digest((folder/'surface-annotations.jsonl').read_bytes()),
               'baseline': 'Reused identical saved v1 inference; metrics revalidated, not a new runtime run'})
    # Outcome-blind development queue: prioritize images with multiple annotated
    # patches, then stable hash order. Never infer identity from color or model masks.
    anns = {a['image_id']:a for a in annotations}
    dev = [r for r in rows if r['benchmark_partition']=='development']
    dev.sort(key=lambda r: (-min(len(anns[r['source_image_id']]['surfaces']), 2), digest(['group-review-v2',r['source_image_id']])))
    write_rows(folder/'grouping-review-queue.jsonl', [
        {'image_id':r['source_image_id'], 'partition':'development', 'status':'PENDING_HUMAN_REVIEW',
         'image_form':None, 'grouping_complete':False, 'decorative_labels_exhaustive':False,
         'surfaces':[{'surface_id':s['surface_id'], 'same_physical_surface_group':s.get('surface_group_id')}
                     for s in anns[r['source_image_id']]['surfaces']]}
        for r in dev[:40]])
    return folder

def score_masks(masks, annotation):
    truth, decor, ignore, negative = ground_truth(annotation); shape = ignore.shape
    fg = foreground(union(masks, shape), union(truth, shape), ignore,
                    negative['background'] if negative['background'].any() else None,
                    negative['person'] if negative['person'].any() else None)
    fg['non_textile_leakage_ratio'] = 1-fg['precision'] if fg['precision'] is not None else None
    inst = instances(masks, truth, ~ignore)
    return {'foreground':fg, 'surface_discovery':inst, 'proposal_count':len(masks)}

def utility(record):
    f=record['foreground'];s=record['surface_discovery']
    return .5*(f['iou'] or 0)+.25*(s['surface_recall'] or 0)+.25*(s['surface_precision'] or 0)-.1*(s['merge_rate'] or 0)-.1*(s['oversegmentation_rate'] or 0)

def choose_prompt(records, expected_ids):
    if any(r['partition']!='development' for r in records): raise ValueError('Holdout forbidden in selection')
    scores={}
    for prompt in PROMPTS:
        items=[r for r in records if r['prompt_id']==prompt]
        if len(items)!=len(expected_ids) or {r['image_id'] for r in items}!=set(expected_ids): raise ValueError('Unequal development cohorts')
        if any(r['status']!='EVALUATED' for r in items): raise ValueError('Incomplete development experiment; cannot freeze')
        scores[prompt]=float(np.mean([utility(r) for r in items]))
    return max(sorted(scores), key=lambda p:scores[p]), scores

def baseline_check(folder, rows, annotations):
    from .score_real import score_image
    saved=json.loads((folder/'baseline-mask-summary.json').read_text())
    for path,sha in saved.get('code_sha256',{}).items():
        if path.startswith('lib/') or path in ('scripts/vision_pretrained.py','scripts/vision-benchmark-pipeline.ts'):
            if digest((ROOT/path).read_bytes())!=sha:raise ValueError('Production baseline code changed: '+path)
    originals={(r['source_image_id'],r['model']):r for r in read_rows(folder/'baseline-mask-scores.jsonl')}
    output=[]
    for row in rows:
        trace=json.loads((folder/'gallery'/row['source_image_id']/'trace.json').read_text())
        scored,_=score_image(row,annotations[row['source_image_id']],trace,folder)
        for r in scored:
            old=originals[(r['source_image_id'],r['model'])]
            for field in ('foreground','surface_discovery','status'):
                if digest(r.get(field))!=digest(old.get(field)): raise ValueError('Baseline changed: '+field)
        output.extend(scored)
    write_rows(folder/'baseline-revalidated.jsonl',output)

def aggregate(records):
    result={}
    for partition in ('development','holdout'):
        result[partition]={}
        for prompt in sorted({r['prompt_id'] for r in records if r['partition']==partition}):
            allrows=[r for r in records if r['partition']==partition and r['prompt_id']==prompt]
            ok=[r for r in allrows if r['status']=='EVALUATED']
            item={'requested':len(allrows),'evaluated':len(ok),'failures':len(allrows)-len(ok)}
            for section in ('foreground','surface_discovery'):
                item[section]={}
                for key in sorted(set().union(*(r[section].keys() for r in ok)) if ok else []):
                    if key=='matches':continue
                    values=[r[section][key] for r in ok if r[section][key] is not None]
                    item[section][key]={'mean':float(np.mean(values)) if values else None,'n':len(values)}
            item['proposal_count']=float(np.mean([r['proposal_count'] for r in ok])) if ok else None
            item['runtime']={k:latency([r['runtime'].get(k) for r in ok]) for k in ('grounding_init_ms','grounding_inference_ms','sam_init_ms','sam_inference_ms','candidate_wall_ms')}
            item['runtime']['warm_grounding']=latency([r['runtime']['grounding_inference_ms'] for r in ok if r['runtime']['grounding_init_ms']==0])
            # Existing run_sam intentionally reconstructs its predictor per call.
            item['runtime']['warm_sam']=latency([r['runtime']['sam_inference_ms'] for r in ok if r['runtime']['sam_init_ms']==0 and r['proposal_count']])
            result[partition][prompt]=item
    return result

def run(run_id, phase):
    folder=prepare(run_id);protocol=validate_frozen(folder)
    if protocol['version']!=VERSION:raise ValueError('Run protocol mismatch; create new run')
    rows=read_rows(folder/'real-manifest.jsonl');anns={a['image_id']:a for a in read_rows(folder/'surface-annotations.jsonl')}
    if digest((folder/'surface-annotations.jsonl').read_bytes())!=protocol['annotation_sha256']:raise ValueError('Frozen scoring annotations changed')
    baseline_check(folder,rows,anns)
    if phase=='prepare':return
    candidate=GroundedSAM2()
    records_path=folder/'grounded-results.jsonl'
    records=read_rows(records_path) if records_path.exists() else []
    if phase=='development' and any(r['status']!='EVALUATED' for r in records):
        failed=[r for r in records if r['status']!='EVALUATED']
        write_rows(folder/'development-attempts'/f'{time.time_ns()}.jsonl',failed)
        records=[r for r in records if r['status']=='EVALUATED']
    freeze_path=folder/'selected-config.json'
    if phase=='holdout':
        if not freeze_path.exists():raise ValueError('Freeze development before holdout')
        freeze=json.loads(freeze_path.read_text())
        if freeze['candidate_identity']!=candidate.identity:raise ValueError('Candidate changed since freeze')
        if freeze['cohort_sha256']!=protocol['cohort_sha256']:raise ValueError('Cohort changed')
        if not (folder/'postprocess-protocol.json').exists():raise ValueError('Freeze grouping/decoration rules on development before holdout')
        if (folder/'holdout-complete.json').exists():
            print('Holdout already complete; no re-evaluation allowed',flush=True);return
        prompts=[freeze['prompt_id']]
    else:
        if freeze_path.exists():raise ValueError('Development frozen; use saved results')
        prompts=list(PROMPTS)
    selected=[r for r in rows if r['benchmark_partition']==phase]
    for record in records:
        if record['status']=='EVALUATED':
            saved=json.loads((folder/'candidates'/record['image_id']/f'{record["prompt_id"]}.json').read_text())
            if saved['detection']['identity']!=candidate.identity:raise ValueError('Cannot mix candidate versions within a run')
    completed={(r['image_id'],r['prompt_id']) for r in records}
    for row in selected:
        id=row['source_image_id']
        with Image.open(folder/'gallery'/id/'input.png') as im:image=im.convert('RGB')
        for prompt in prompts:
            if (id,prompt) in completed:continue
            record={'image_id':id,'image_sha256':row['sha256'],'partition':phase,'prompt_id':prompt,'interaction':'automatic'}
            start=time.perf_counter()
            try:
                from .cache_lock import image_lock
                with image_lock(image):
                    detection=candidate.predict(image,prompt);refined=candidate.refine(image,detection)
                masks=[mask_array(m,image.size) for m in refined['masks']]
                record.update(status='EVALUATED',**score_masks(masks,anns[id]))
                record['runtime']={'grounding_init_ms':detection['runtime']['initialization_ms'],
                    'grounding_inference_ms':detection['runtime']['inference_ms'],
                    'sam_init_ms':sum(b['initMs'] for b in refined['sam_batches']),
                    'sam_inference_ms':sum(b['inferMs'] for b in refined['sam_batches']),
                    'candidate_wall_ms':(time.perf_counter()-start)*1000,
                    'note':'component times are original cached inference; wall time includes cache reads/scoring; shared SAM batches are not additive across prompts'}
                write_json(folder/'candidates'/id/f'{prompt}.json',{'detection':detection,'refinement':refined})
                if phase=='holdout':overlay(folder,id,'grounded',masks)
            except Exception as error:
                record.update(status='INFERENCE_FAILURE',reason=f'{type(error).__name__}: {error}')
            records.append(record);write_rows(records_path,records)
            print(f'{phase} {len(records)} {id} {prompt} {record["status"]}',flush=True)
    write_json(folder/'grounded-summary.json',aggregate(records))
    if phase=='development':
        chosen,scores=choose_prompt([r for r in records if r['partition']=='development'],[r['source_image_id'] for r in selected])
        write_json(freeze_path,{'prompt_id':chosen,'prompts':PROMPTS[chosen],'utility':scores,
            'candidate_identity':candidate.identity,'cohort_sha256':protocol['cohort_sha256'],
            'development_results_sha256':digest(records_path.read_bytes()),'selection_protocol':PROTOCOL['selection'],
            'frozen_at_unix':time.time(),'holdout_seen':False})
        print('Frozen prompt '+chosen,flush=True)
    else:write_json(folder/'holdout-complete.json',{'completed_at_unix':time.time(),'selected_config_sha256':digest(freeze_path.read_bytes())})

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--run-id',default='v2-grounded-surfaces');p.add_argument('--phase',choices=['prepare','development','holdout'],required=True)
    args=p.parse_args();run(args.run_id,args.phase)

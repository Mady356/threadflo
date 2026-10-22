"""Frozen rule comparisons; predictions first, human scoring second."""
import argparse
import json
import time
import importlib.metadata
from pathlib import Path
import numpy as np
from .core import ROOT,digest,read_rows,write_rows,write_json,run_folder
from .score_real import ground_truth,union,overlay,decode_mask,regions_for
from .bakeoff_metrics import instances
from .grounded_surfaces import score_masks,validate_frozen
from .candidates.grounded import mask_array,PROMPTS
from .candidates.surface_rules import (RULES,GROUPERS,DECORATORS,dense_dino,features_for,pairwise,
                                      group_masks,internal_regions,refine_internal,hybrid)
from PIL import Image

LIBRARIES={name:importlib.metadata.version(name) for name in ('numpy','scipy','scikit-learn','Pillow','torch')}

def grouping_metrics(raw_masks,groups,annotation):
    """Only explicit human identity IDs; never infer same-surface truth."""
    ids=[s.get('surface_group_id') for s in annotation['surfaces']]
    if len(ids)<2 or any(not x for x in ids):
        return {'status':'NOT_ASSESSED','reason':'Human physical-surface group IDs missing',
                'precision':None,'recall':None,'f1':None,'pairs':0}
    truth,_,ignore,_=ground_truth(annotation)
    matches=instances(raw_masks,truth,~ignore)['matches']
    membership={i:g for g,group in enumerate(groups) for i in group};tp=fp=fn=tn=0
    for n,(pi,ti,_) in enumerate(matches):
        for pj,tj,_ in matches[n+1:]:
            same=ids[ti]==ids[tj];pred=membership[pi]==membership[pj]
            tp+=int(pred and same);fp+=int(pred and not same);fn+=int(not pred and same);tn+=int(not pred and not same)
    precision=tp/(tp+fp) if tp+fp else None;recall=tp/(tp+fn) if tp+fn else None
    return {'status':'EVALUATED','precision':precision,'recall':recall,'f1':2*tp/(2*tp+fp+fn) if 2*tp+fp+fn else None,
            'pairs':tp+fp+fn+tn,'tp':tp,'fp':fp,'fn':fn,'tn':tn,'matched_patches':len(matches),
            'limitation':'Conditional on raw proposals matched at IoU .5; inspect proposal recall separately'}

def decoration_metrics(predicted,annotation,parent_support=None):
    _,truth,ignore,_=ground_truth(annotation);shape=ignore.shape
    scores=instances(predicted,truth,~ignore);p=union(predicted,shape)&~ignore;t=union(truth,shape)&~ignore
    exhaustive=annotation.get('decorative_labels_exhaustive') is True
    covered=[float((m&parent_support&~ignore).sum()/max(1,(m&~ignore).sum())) for m in truth] if parent_support is not None else []
    return {'region_recall':scores['surface_recall'],'matched_iou':scores['mean_matched_iou'],
            'pixel_recall':float((p&t).sum()/t.sum()) if t.any() else None,
            'region_precision':scores['surface_precision'] if exhaustive else None,
            'pixel_precision':float((p&t).sum()/p.sum()) if exhaustive and p.any() else None,
            'missed_region_rate':scores['miss_rate'],'proposal_count':len(predicted),
            'useful_region_rate':None,'noisy_region_rate':None,'annotated_regions':len(truth),
            'parent_positive_pixel_coverage':float((parent_support&t).sum()/t.sum()) if parent_support is not None and t.any() else None,
            'region_recall_ceiling_from_parent':float(np.mean(np.asarray(covered)>=.5)) if covered else None,
            'exhaustive_truth':exhaustive,'limitation':'Partial positive labels; visual partitions are not confirmed ornament'}

def encode_masks(masks):
    from scripts.vision_pretrained import mask_runs
    return [{'id':str(i),'runs':mask_runs(m),'valid':True,'score':1} for i,m in enumerate(masks)]

def candidate_outputs(image,masks,baseline_masks,prompt,cache_identity):
    """No annotation argument: all automatic candidates use predicted surfaces."""
    import inspect
    code=digest(inspect.getsource(candidate_outputs).encode()+inspect.getsource(encode_masks).encode()+Path(__file__).with_name('candidates').joinpath('surface_rules.py').read_bytes())
    key=digest({'pixels':digest(image.tobytes()),'size':image.size,'upstream':cache_identity,'rules':RULES,'code':code,'libraries':LIBRARIES,
                'proposal_masks':[digest(m.tobytes()) for m in masks],
                'baseline_support':[digest(m.tobytes()) for m in baseline_masks]})
    path=ROOT/'benchmarks/cache/grounded-v2/postprocess'/f'{key}.json'
    if path.exists():return json.loads(path.read_text())
    start=time.perf_counter();dense,runtime=dense_dino(image)
    started=time.perf_counter();features=features_for(image,masks,dense);pairs=pairwise(features,masks,[prompt]*len(masks))
    feature_ms=(time.perf_counter()-started)*1000
    grouped={};timings={}
    for strategy in GROUPERS:
        started=time.perf_counter();merged,groups=group_masks(masks,pairs,strategy)
        timings[strategy]=(time.perf_counter()-started)*1000
        grouped[strategy]={'masks':encode_masks(merged),'groups':groups}
    # Fixed primary display strategy, NOT chosen using outcomes or unlabeled identity.
    surfaces=[mask_array(m,image.size) for m in grouped['color_dino_texture']['masks']]
    decorators={};decor_times={}
    for source in ('color_texture','dino_patch'):
        started=time.perf_counter();regions=internal_regions(image,surfaces,dense,source)
        decorators[source]=regions;decor_times[source]=(time.perf_counter()-started)*1000
    started=time.perf_counter()
    refined,sam_runtime=refine_internal(image,decorators['color_texture'],surfaces)
    decorators['sam2_subregion']=refined;decor_times['sam2_subregion']=(time.perf_counter()-started)*1000
    started=time.perf_counter();decorators['hybrid']=hybrid(decorators['color_texture']+decorators['dino_patch']+refined)
    decor_times['hybrid']=(time.perf_counter()-started)*1000
    # Fixed background-rejection ablation: retain pixels with baseline textile support.
    # Does not remove border-touching textile. Not selected as production behavior.
    shape=(image.height,image.width);support=union(baseline_masks,shape)
    clipped=[m&support for m in masks];clipped=[m for m in clipped if m.any()]
    serial={name:[{**{k:v for k,v in r.items() if k!='mask'},'mask':encode_masks([r['mask']])[0]} for r in regions]
            for name,regions in decorators.items()}
    output={'cache_key':key,'features':features,'pairs':pairs,'grouped':grouped,'decorators':serial,
            'background_rejection':encode_masks(clipped),
            'runtime':{'dense_dino':runtime,'pair_features_ms':feature_ms,'grouping_ms':timings,
                       'decoration_ms':decor_times,'decoration_sam':sam_runtime,'total_ms':(time.perf_counter()-start)*1000}}
    write_json(path,output);return output

def run(run_id,phase):
    folder=run_folder(run_id);freeze=json.loads((folder/'selected-config.json').read_text());prompt=freeze['prompt_id']
    validate_frozen(folder)
    code_files=[Path(__file__),Path(__file__).with_name('candidates')/'surface_rules.py']
    protocol={'rules':RULES,'libraries':LIBRARIES,'code_sha256':{p.name:digest(p.read_bytes()) for p in code_files},
              'primary_display':'color_dino_texture (predeclared; not an empirical identity winner)',
              'decorative_primary_display':'hybrid (predeclared; all sources reported)',
              'training':False,'uses_ground_truth_for_inference':False}
    protocol_path=folder/'postprocess-protocol.json'
    if protocol_path.exists():
        if json.loads(protocol_path.read_text())!=protocol:raise ValueError('Postprocess frozen; create new run for changes')
    elif phase=='holdout':raise ValueError('Run development first to freeze postprocessing')
    else:write_json(protocol_path,protocol)
    rows=[r for r in read_rows(folder/'real-manifest.jsonl') if r['benchmark_partition']==phase]
    anns={a['image_id']:a for a in read_rows(folder/'surface-annotations.jsonl')}
    output_path=folder/f'postprocess-{phase}.jsonl'
    records=read_rows(output_path) if output_path.exists() else [];completed={r['image_id'] for r in records}
    for row in rows:
        id=row['source_image_id']
        if id in completed:continue
        record={'image_id':id,'partition':phase,'prompt_id':prompt}
        try:
            with Image.open(folder/'gallery'/id/'input.png') as im:image=im.convert('RGB')
            candidate=json.loads((folder/'candidates'/id/f'{prompt}.json').read_text())
            expected=digest({'pixels':digest(image.tobytes()),'size':image.size,'model':candidate['detection']['identity'],'prompt':PROMPTS[prompt]})
            if expected!=candidate['detection']['key']:raise ValueError('Candidate used different image pixels/configuration')
            if candidate['detection']['identity']!=freeze['candidate_identity']:raise ValueError('Candidate changed after selection')
            masks=[mask_array(m,image.size) for m in candidate['refinement']['masks']]
            trace=json.loads((folder/'gallery'/id/'trace.json').read_text())['result']
            baseline=[decode_mask(r,image.size) for r in regions_for(trace,'current_threadflo_surfaces')]
            predictions=candidate_outputs(image,masks,baseline,prompt,candidate['detection']['key'])
            write_json(folder/'candidates'/id/'postprocess.json',predictions)
            record.update(status='EVALUATED',runtime=predictions['runtime'],grouping={},decoration={})
            for name,item in predictions['grouped'].items():
                merged=[mask_array(m,image.size) for m in item['masks']]
                record['grouping'][name]={**score_masks(merged,anns[id]),'physical_identity':grouping_metrics(masks,item['groups'],anns[id])}
                if phase=='holdout' and name=='color_dino_texture':overlay(folder,id,'grouped',merged)
            clipped=[mask_array(m,image.size) for m in predictions['background_rejection']]
            record['background_rejection']=score_masks(clipped,anns[id])
            current=[decode_mask(r,image.size) for r in trace['regions'] if r['kind'] in ('decorative_region','motif','border_band') and 'sam2' not in r['model']['id']]
            record['decoration']['current_classical']=decoration_metrics(current,anns[id],union(baseline,(image.height,image.width)))
            for name,regions in predictions['decorators'].items():
                pred=[mask_array(r['mask'],image.size) for r in regions]
                record['decoration'][name]=decoration_metrics(pred,anns[id],union(masks,(image.height,image.width)))
                if phase=='holdout':overlay(folder,id,'decor-'+name,pred)
        except Exception as error:record.update(status='INFERENCE_FAILURE',reason=f'{type(error).__name__}: {error}')
        records.append(record);write_rows(output_path,records)
        print(f'postprocess {phase} {len(records)}/{len(rows)} {record["status"]}',flush=True)

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--run-id',default='v2-grounded-surfaces');p.add_argument('--phase',choices=['development','holdout'],required=True)
    a=p.parse_args();run(a.run_id,a.phase)

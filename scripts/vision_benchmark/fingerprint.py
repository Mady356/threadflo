"""Offline fingerprint MVP on frozen PDF-derived candidates, never a production job."""
import argparse
import json
import shutil
import time
from datetime import datetime,timezone
from pathlib import Path
import numpy as np
from PIL import Image,ImageDraw
from .core import ROOT,OUT,read_rows,write_rows,write_json,run_folder,digest,model_pixels,MODEL
from .fingerprint_features import VERSION,LIMITS,box,normalized_box,shape_view,descriptors,periodicity,local_feature_matches,patch_self_similarity,proposals,cluster_proposals,medoid,layout,color_signature,texture_measurement
from .candidates.grounded import mask_array
from .candidates.surface_rules import dense_dino
from .grounded_postprocess import encode_masks
from .design_benchmark import embedding_batch
from .bakeoff_metrics import polygon_mask

RUN='v5-design-fingerprint'
SCOPE='local-research-pdf-benchmark'  # Not an authenticated production business ID.


def code_version():
    return digest({p.name:digest(p.read_bytes()) for p in [Path(__file__),Path(__file__).with_name('fingerprint_features.py'),
        Path(__file__).with_name('design_measurements.py'),Path(__file__).with_name('design_benchmark.py'),
        Path(__file__).with_name('candidates')/'surface_rules.py',ROOT/'scripts/vision_pretrained.py']})


def prepare(run_id):
    if not run_id.startswith('v5-'):raise ValueError('Use a new v5 run; older benchmarks are immutable')
    folder=run_folder(run_id)
    if (folder/'fingerprint-protocol.json').exists():return folder
    if folder.exists():raise ValueError('Existing directory is not a fingerprint run')
    from .grounded_surfaces import file_inventory
    versions={name:file_inventory(run_folder(name)) for name in ('v0-first','v0-real-pdf','v1-pretrained-bakeoff','v2-grounded-surfaces','v3-visual-design')}
    write_json(folder/'historical-inventory.json',versions)
    # Snapshot v4 without freezing or interfering with its ongoing human review.
    v4=run_folder('v4-design-ground-truth')
    for name in ('summary.json','asset-reviews.jsonl','ground-truth-protocol.json'):
        target=folder/'v4-context'/name;target.parent.mkdir(parents=True,exist_ok=True);shutil.copyfile(v4/name,target)
    rows=read_rows(run_folder('v2-grounded-surfaces')/'real-manifest.jsonl')
    write_rows(folder/'real-manifest.jsonl',rows)
    write_json(folder/'fingerprint-protocol.json',{'schema_version':'design-fingerprint-v1','feature_version':VERSION,
        'scope':SCOPE,'rows':len(rows),'limits':LIMITS,'segmentation':'Frozen v2 prompt G: piece of fabric → SAM2; ungrouped raw masks',
        'methods':['contrast-components','DINO patch self-similarity','SIFT self-match','masked autocorrelation','complete-link descriptors+DINO','region fallback'],
        'normalization':'observed contextual medoid; grayscale/autocontrast experimental; no invented pixels or rotations',
        'production':False,'training':False,'identity_inference':False,'layout_policy':'NOT_COMPARABLE without intrinsic coordinate evidence',
        'review_policy':'No human motif labels assumed from masks, v4 semantic labels, similarity, names or source pages',
        'stages_4_to_6':'NOT_IMPLEMENTED: gated on real human evaluation; no database migration/Passport/Ask integration'})
    return folder


def exclusion_mask(annotation,size):
    excluded=np.zeros((size[1],size[0]),bool)
    for r in annotation.get('ignore_regions',[]):
        excluded |= polygon_mask(r,size)
    return excluded


def embedding(vector,transform):
    return {'model':MODEL,'dimension':384,'transform':transform,'vector':vector,'normalization':'l2'}


def extract(image,masks,excluded,dense,output):
    """Pixel/mask-only inference boundary. No titles, category or source paths."""
    start=time.perf_counter();pixels=np.asarray(image).copy();pixels[excluded]=128;clean=Image.fromarray(pixels)
    regions=[];crops=[clean];embedding_objects=[];preview=image.copy();draw=ImageDraw.Draw(preview)
    accepted=[]
    for m in sorted(masks,key=lambda m:-int(m.sum())):
        m=m&~excluded
        if m.sum()<256:continue
        if any((m&other).sum()/max(1,(m|other).sum())>.85 for other in accepted):continue
        accepted.append(m)
        if len(accepted)==LIMITS['parents']:break
    for i,mask in enumerate(accepted):
        sid=f'region-{i+1}';b=box(mask);texture=texture_measurement(clean,mask)
        candidates=proposals(clean,mask,excluded) if texture.get('local_contrast_mean',0)>.012 else []
        groups=cluster_proposals(candidates,dense,image.size)
        r={'id':sid,'parent_id':None,'bbox':b,'mask':encode_masks([mask])[0],
           'pixel_coverage':float(mask.mean()),'quality':'UNVALIDATED_TEXTILE_PROPOSAL',
           'color':color_signature(clean,mask),'texture':texture,'layout':layout(groups,mask,image.size),
           'methods':{'contrast_components':{'proposal_count':len(candidates)},'patch_self_similarity':patch_self_similarity(dense,mask),
                      'local_feature_matching':local_feature_matches(clean,mask),'periodicity':periodicity(clean,mask)},
           'motifs':[],'fallback':None,'motif_status':'REPEAT_CANDIDATES' if groups else 'NO_RELIABLE_MOTIF'}
        # Keep neutral-masked region retrieval independent of motif discovery.
        rp=pixels.copy();rp[~mask]=128;region_crop=Image.fromarray(rp).crop(b)
        crops.append(region_crop);embedding_objects.append((r,'region_embedding','rgb-neutral-mask-v1'))
        for gi,group in enumerate(groups):
            chosen=medoid(group);mid=f'{sid}-prototype-{gi+1}';crop=clean.crop(chosen['bbox'])
            crop.save(output/f'{mid}.png');shape_view(crop).save(output/f'{mid}-gray.png')
            motif={'id':mid,'status':'UNVERIFIED_REPEAT_PROTOTYPE','semantic_name':None,
                   'crop':f'{mid}.png','structure_preview':f'{mid}-gray.png','source_bbox':chosen['bbox'],
                   'mask':None,'crop_quality':'CONTEXTUAL_COMPONENT_CROP_NOT_ISOLATED_OBJECT',
                   'canonicalization':'descriptor medoid, contrast tie-break; no synthetic filling/alignment',
                   'descriptor':chosen['descriptor'],'texture':texture_measurement(crop,np.ones((crop.height,crop.width),bool)),
                   'occurrences':[{'bbox':p['bbox'],'normalized_bbox':normalized_box(p['bbox'],image.size),
                                   'quality':'CANDIDATE','rotation':None,'source':'observed_contrast_component'} for p in group[:LIMITS['occurrences_per_prototype']]],
                   'observed_candidate_count':len(group),'confirmed_count':0,'estimated_unseen_repeat_count':None}
            r['motifs'].append(motif)
            crops.extend([crop,shape_view(crop)]);embedding_objects.extend([(motif,'appearance_embedding','rgb-context-v1'),(motif,'structure_embedding','gray-autocontrast-context-v1')])
            for p in group:draw.rectangle(p['bbox'],outline='#ff4080',width=2)
        if not groups and texture.get('local_contrast_mean',0)>.02:
            name=f'{sid}-region-fallback.png';region_crop.save(output/name)
            r['fallback']={'crop':name,'status':'REGION_LEVEL_ONLY_NOT_A_MOTIF','bbox':b,'text_exclusion':'neutralized','semantic_name':None}
        draw.rectangle(b,outline='#00bed0',width=2);regions.append(r)
    timings=[];vectors=[]
    for begin in range(0,len(crops),LIMITS['embedding_batch']):
        v,t=embedding_batch(crops[begin:begin+LIMITS['embedding_batch']]);vectors+=v;timings.append(t)
    for (obj,key,transform),v in zip(embedding_objects,vectors[1:]):obj[key]=embedding(v,transform)
    preview.save(output/'overlay.png');image.save(output/'input.png')
    return {'regions':regions,'whole_embedding':embedding(vectors[0],'rgb-marked-exclusions-neutral-v1'),
            'runtime':{'extraction_ms':(time.perf_counter()-start)*1000,'dino_batches':timings,'embedding_count':len(vectors),
                       'crop_count':len(list(output.glob('*prototype*.png'))),'proposal_count':sum(r['methods']['contrast_components']['proposal_count'] for r in regions)},
            'text_policy':'No OCR; marked ignore/text excluded before features and from motif crop boxes; unmarked text still possible',
            'status':'EVALUATED','identity_claim':False,'production_training_allowed':False}


def run(run_id=RUN,limit=0):
    folder=prepare(run_id);source=run_folder('v2-grounded-surfaces');rows=read_rows(folder/'real-manifest.jsonl')
    if (folder/'fingerprints.jsonl').exists():
        attempts=read_rows(folder/'attempts.jsonl') if (folder/'attempts.jsonl').exists() else []
        failures=[r for r in read_rows(folder/'fingerprints.jsonl') if r['status']!='EVALUATED']
        if failures:write_rows(folder/'attempts.jsonl',attempts+[{'at':datetime.now(timezone.utc).isoformat(),'failures':failures}])
    annotations={r['image_id']:r for r in read_rows(source/'surface-annotations.jsonl')}
    code=code_version();config={'code':code,'features':VERSION,'limits':LIMITS,'model':MODEL}
    records=[]
    for row in rows[:limit or len(rows)]:
        iid=row['source_image_id'];stage='inputs';started=time.perf_counter()
        try:
            image=model_pixels(row);excluded=exclusion_mask(annotations[iid],image.size)
            upstream=source/'candidates'/iid/'G.json';raw=json.loads(upstream.read_text())
            key=digest({'pixels':digest(image.tobytes()),'size':image.size,'exclusion':digest(excluded.tobytes()),'segmentation':digest(upstream.read_bytes()),'config':config})
            output=folder/'assets'/key;path=output/'fingerprint.json'
            if path.exists():record=json.loads(path.read_text());record['cache_hit']=True
            else:
                output.mkdir(parents=True,exist_ok=True);stage='dense_dino'
                clean=np.asarray(image).copy();clean[excluded]=128
                dense,t=dense_dino(Image.fromarray(clean));stage='extraction_and_embeddings'
                record=extract(image,[mask_array(m,image.size) for m in raw['refinement']['masks']],excluded,dense,output)
                record.update(id=key,source_image_id=iid,scope=SCOPE,product_id=None,source_hash=row['sha256'],
                              schema_version='design-fingerprint-v1',feature_version=VERSION,algorithm_sha256=code,
                              segmentation_version='v2-prompt-G-grounding-SAM2-frozen',segmentation_sha256=digest(upstream.read_bytes()),
                              duplicate_group=row['split_group_id'],partition=row['benchmark_partition'],created_at=datetime.now(timezone.utc).isoformat(),
                              asset_directory=f'assets/{key}',cache_hit=False,
                              provenance={'source_type':'pdf-derived-photo','source_file_sha256':row['source_file_sha256'],'page':row['source_page'],
                                          'rights_status':row['rights_status'],'source_asset_id':iid,'photo_size':list(image.size)},
                              dense_runtime=t)
                record['runtime']['total_ms']=(time.perf_counter()-started)*1000
                record['storage_bytes']=sum(p.stat().st_size for p in output.iterdir() if p.is_file())
                write_json(path,record)
            records.append(record)
        except Exception as e:
            records.append({'source_image_id':iid,'status':'INFERENCE_FAILURE','failure_stage':stage,'error':f'{type(e).__name__}: {e}'})
        write_rows(folder/'fingerprints.jsonl',records)
        print(f'fingerprint {len(records)}/{min(limit or len(rows),len(rows))} {records[-1]["status"]}',flush=True)
    from .fingerprint_report import report
    return report(run_id)


if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--run-id',default=RUN);p.add_argument('--limit',type=int,default=0)
    p.add_argument('--phase',choices=['run','report'],default='run');a=p.parse_args()
    if a.phase=='report':
        from .fingerprint_report import report
        report(a.run_id)
    else:run(a.run_id,a.limit)

"""User-reviewed v5 -> native-pixel motif refinement. Offline, benchmark only."""
import argparse
from collections import Counter
from datetime import datetime, timezone
import html
import json
from pathlib import Path
import shutil
import time
import zipfile

import cv2
import numpy as np
from PIL import Image
from .core import ROOT, OUT, digest, image_path, model_pixels, read_rows, run_folder, write_json, write_rows
from .fingerprint import exclusion_mask, embedding
from .fingerprint_features import box, descriptors, shape_view, local_feature_matches, patch_self_similarity
from .fingerprint_search import cosine
from .candidates.grounded import mask_array, box_iou, sam_prompts
from .candidates.surface_rules import dense_dino
from .design_benchmark import embedding_batch
from .motif_quality import quality as candidate_quality,select_candidate,CONFIG as QUALITY_CONFIG

RUN = 'v6-motif-extraction'
PROVENANCE = 'assistant-proposed, explicitly user-reviewed and approved'
CONFIG = {'version': 'motif-v6.0', 'context_scale': 2.5, 'match_threshold': .84,
          'scales': [.85, 1., 1.15], 'rotations': [-15, 0, 15], 'max_occurrences': 12,
          'min_repeats': 3, 'parent_fraction': .90, 'minimum_contrast': 8., 'minimum_laplacian_variance': 10.}


def inventory(folder):
    return {str(p.relative_to(folder)): digest(p.read_bytes()) for p in sorted(folder.rglob('*')) if p.is_file()}


def freeze(archive, source):
    raw = Path(archive).read_bytes()
    with zipfile.ZipFile(archive) as z:
        info = z.getinfo('assistant_draft_annotations.json')
        if info.file_size > 5_000_000: raise ValueError('Oversized annotation document')
        data = json.loads(z.read(info))
    records = {r['id']: r for r in read_rows(source/'fingerprints.jsonl')}
    rows = {r['source_image_id']: r for r in read_rows(source/'real-manifest.jsonl')}
    motif_allowed = {'provisional_keep','needs_better_crop','reject_as_motif','duplicate_proposal','uncertain'}
    pair_allowed = {'visually_same','visually_similar','visually_different','not_assessable','uncertain'}
    seen = set(); annotations = []
    for kind, key, allowed in [('motif','motif_candidates',motif_allowed), ('pair','pair_candidates',pair_allowed)]:
        for r in data[key]:
            if r['review_id'] in seen: raise ValueError('Duplicate review ID')
            seen.add(r['review_id'])
            decision = r['assistant_draft']['status']
            if decision not in allowed: raise ValueError('Unknown decision')
            record = records[r['source_id']]
            if kind == 'motif':
                region = next(s for s in record['regions'] if s['id'] == r['region_id'])
                motif = next(m for m in region['motifs'] if m['id'] == r['prototype_id'])
                if motif['source_bbox'] != r['source_bbox']: raise ValueError('Box mismatch')
            else: records[r['target_id']]
            annotations.append({'kind': kind, 'decision': decision, 'confirmed': True,
                'reviewer': 'User in this conversation', 'provenance': PROVENANCE,
                'identity_authenticated': False, 'blinded': False,
                'confirmation_timestamp': None, 'confirmation_timestamp_note': 'Exact message timestamp unavailable; explicit conversation attestation retained',
                'original': r})
    # Confirm all actual source bytes, not only a manifest assertion.
    for r in rows.values():
        if digest(image_path(r).read_bytes()) != r['sha256']: raise ValueError('Source image changed')
    pdf = ROOT/'datasets/real/CS 21-4-26.pdf'
    if pdf.exists() and digest(pdf.read_bytes()) not in {r['source_file_sha256'] for r in rows.values()}:
        raise ValueError('Source PDF changed')
    payload = {'name':'v5-human-reviewed-motifs','provenance':PROVENANCE,
        'attestation':'Treat the existing annotation decisions as human-reviewed and user-approved ground truth for the v6 development benchmark.',
        'source_archive_sha256':digest(raw),'annotations':annotations,
        'source_fingerprint_sha256':digest((source/'fingerprints.jsonl').read_bytes()),
        'source_manifest_sha256':digest((source/'real-manifest.jsonl').read_bytes()),
        'rights':'Original source permissions unchanged','production_training_allowed':False}
    sha = digest(payload); target = OUT/'reviews/v5-human-reviewed-motifs'/sha
    if target.exists():
        stored = json.loads((target/'snapshot.json').read_text())
        if digest(stored['payload']) != sha: raise ValueError('Frozen snapshot was modified')
    else:
        write_json(target/'snapshot.json', {'snapshot_sha256':sha,'import_timestamp':datetime.now(timezone.utc).isoformat(),'payload':payload})
        shutil.copyfile(archive,target/'original-approved-package.zip')
    return payload, sha, records, rows


def expand(b, size, scale=2.5):
    x,y,X,Y=b; cx=(x+X)/2;cy=(y+Y)/2;w=(X-x)*scale;h=(Y-y)*scale
    return [max(0,int(cx-w/2)),max(0,int(cy-h/2)),min(size[0],int(np.ceil(cx+w/2))),min(size[1],int(np.ceil(cy+h/2)))]


def quality(image, b, parent, excluded, count):
    crop=np.asarray(image.crop(b).convert('L'));x,y,X,Y=b
    coverage=float(parent[y:Y,x:X].mean());text=bool(excluded[y:Y,x:X].any())
    contrast=float(crop.std());blur=float(cv2.Laplacian(crop,cv2.CV_64F).var())
    reasons=[]
    if text:reasons.append('MARKED_IGNORE_REGION_INCLUDED')
    if coverage<CONFIG['parent_fraction']:reasons.append('PARENT_BOUNDARY_CONTAMINATION')
    if count<CONFIG['min_repeats']:reasons.append('INSUFFICIENT_REPEAT_SUPPORT')
    if contrast<CONFIG['minimum_contrast']:reasons.append('LOW_DISTINCTIVENESS')
    if blur<CONFIG['minimum_laplacian_variance']:reasons.append('LOW_EDGE_DETAIL')
    if min(crop.shape)<8:reasons.append('VERY_LOW_NATIVE_RESOLUTION')
    return {'native_width':X-x,'native_height':Y-y,'parent_fraction':coverage,'marked_text_or_ignore':text,
        'contrast_std':contrast,'laplacian_variance':blur,'proposed_repeat_count':count,
        'boundary_completeness':'UNVERIFIED','occlusion':'UNVERIFIED','unmarked_text':'UNVERIFIED',
        'mask_quality':'UNVERIFIED','reasons':reasons,
        'status':'SEARCHABLE_UNVERIFIED_CANDIDATE' if not reasons else 'NO_RELIABLE_MOTIF'}


def repeats(image, b, parent, excluded):
    """Bounded scale/rotation-aware grayscale template search; no truth input."""
    gray=np.asarray(image.convert('L')); template=gray[b[1]:b[3],b[0]:b[2]]
    if template.std()<CONFIG['minimum_contrast']:return []
    allowed=(parent & ~excluded).astype(np.float32); found=[]
    for scale in CONFIG['scales']:
        w=max(3,round(template.shape[1]*scale));h=max(3,round(template.shape[0]*scale))
        if w>=image.width or h>=image.height:continue
        scaled=cv2.resize(template,(w,h))
        occupancy=cv2.matchTemplate(allowed,np.ones((h,w),np.float32),cv2.TM_CCORR)/(h*w)
        ignored=cv2.matchTemplate(excluded.astype(np.float32),np.ones((h,w),np.float32),cv2.TM_CCORR)
        for angle in CONFIG['rotations']:
            matrix=cv2.getRotationMatrix2D((w/2,h/2),angle,1)
            # Rotation is used only for matching; never saved as reconstructed source pixels.
            t=cv2.warpAffine(scaled,matrix,(w,h),borderMode=cv2.BORDER_REFLECT)
            scores=cv2.matchTemplate(gray,t,cv2.TM_CCOEFF_NORMED)
            scores[(occupancy<CONFIG['parent_fraction']) | (ignored>.5)]=-1
            for _ in range(CONFIG['max_occurrences']):
                _,score,_,(x,y)=cv2.minMaxLoc(scores)
                if score<CONFIG['match_threshold']:break
                found.append({'bbox':[x,y,x+w,y+h],'score':float(score),'scale':scale,'rotation':angle})
                scores[max(0,y-h//2):y+h//2+1,max(0,x-w//2):x+w//2+1]=-1
    kept=[]
    for p in sorted(found,key=lambda p:(-p['score'],p['bbox'])):
        if not any(box_iou(p['bbox'],q['bbox'])>.15 for q in kept):kept.append(p)
        if len(kept)>=CONFIG['max_occurrences']:break
    return kept


def deduplicate(candidates):
    """Conservative same-photo geometry dedup; never merge cross-photo identity."""
    kept=[];duplicates=[]
    for p in sorted(candidates,key=lambda p:(-len(p['occurrences']),p['id'])):
        match=next((q for q in kept if q['source_id']==p['source_id'] and box_iou(p['bbox'],q['bbox'])>.65),None)
        if match:duplicates.append({'id':p['id'],'duplicate_of':match['id'],'reason':'overlapping_same_photo_proposal'})
        else:kept.append(p)
    return kept,duplicates


def comparison(a,b):
    da,db=a['descriptor'],b['descriptor']
    edge=1-float(np.abs(np.array(da['edge_orientation_histogram'])-db['edge_orientation_histogram']).sum())/2
    geometry=float(np.exp(-abs(np.log(da['aspect_ratio']/db['aspect_ratio']))))
    gray=cosine(a.get('gray_embedding'),b.get('gray_embedding'))
    lab=float(np.linalg.norm(np.array(a['lab_mean'])-b['lab_mean']))
    return {'color_dino':cosine(a.get('rgb_embedding'),b.get('rgb_embedding')),'grayscale_dino':gray,
        'edge':edge,'geometry':geometry,'combined_structure':.65*gray+.25*edge+.1*geometry if gray is not None else None,
        'palette':float(np.exp(-lab/25)), 'calibrated_probability':False}


def execute(archive,run_id=RUN):
    source=run_folder('v5-design-fingerprint');before=inventory(source)
    payload,snapshot,records,rows=freeze(archive,source)
    folder=run_folder(run_id)
    protocol={'snapshot_sha256':snapshot,'config':CONFIG,'quality_config':QUALITY_CONFIG,
        'code_sha256':digest(Path(__file__).read_bytes()+Path(__file__).with_name('motif_quality.py').read_bytes()),
        'task':'V5-seeded refinement, not independent whole-image discovery','production':False,'training':False}
    protocol_path=folder/'protocol.json'
    if protocol_path.exists() and json.loads(protocol_path.read_text())!=protocol:
        raise ValueError('Run configuration changed: preserve existing run and choose a new version')
    write_json(protocol_path,protocol)
    annotations={r['image_id']:r for r in read_rows(run_folder('v2-grounded-surfaces')/'surface-annotations.jsonl')}
    reviewed_ids={a['original']['source_id'] for a in payload['annotations']}
    reviewed_ids|={a['original']['target_id'] for a in payload['annotations'] if a['kind']=='pair'}
    groups={records[i]['duplicate_group'] for i in reviewed_ids}
    pages={(records[i]['provenance']['source_file_sha256'],records[i]['provenance']['page']) for i in reviewed_ids}
    reserved=[r for r in records.values() if r['id'] not in reviewed_ids and r['duplicate_group'] not in groups
        and (r['provenance']['source_file_sha256'],r['provenance']['page']) not in pages]
    write_json(folder/'holdout-plan.json',{'status':'RESERVED_UNLABELED_NOT_INDEPENDENT_VALIDATION',
        'reserved_ids':[r['id'] for r in reserved],'reviewed_development_ids':sorted(reviewed_ids),
        'same_pdf_domain':True,'prior_v5_prediction_exposure':True,'evaluated':False,
        'requirement':'New permission-confirmed high-resolution photos; whole source/design groups isolated; human localized positive and negative pairs; evaluate once after method selection.'})
    outputs=[];failures=[];started=time.perf_counter()
    motif_rows=[a for a in payload['annotations'] if a['kind']=='motif']
    for source_id in sorted({a['original']['source_id'] for a in motif_rows}):
        asset=folder/'assets'/source_id;asset.mkdir(parents=True,exist_ok=True)
        cache=asset/'experiment.json'
        if cache.exists():outputs.extend(json.loads(cache.read_text()));continue
        image_start=time.perf_counter();record=records[source_id];row=rows[record['source_image_id']]
        image=model_pixels(row);excluded=exclusion_mask(annotations[record['source_image_id']],image.size)
        rgb=np.asarray(image).copy();rgb[excluded]=128;clean=Image.fromarray(rgb)
        image.save(asset/'input.png')
        selected=[a for a in motif_rows if a['original']['source_id']==source_id]
        prompts=sam_prompts([{'box':expand(a['original']['source_bbox'],image.size)} for a in selected])
        sam={};sam_error=None
        try:
            from scripts.vision_pretrained import run_sam
            sam=run_sam(clean,prompts,None)
            if not sam.get('ok'):sam_error=sam.get('error','SAM failed')
        except Exception as e:sam_error=str(e)
        write_json(asset/'sam.json',sam if sam else {'error':sam_error})
        try:dense,dense_time=dense_dino(clean)
        except Exception as e:dense=None;dense_time={'error':str(e)}
        photo=[];embed_crops=[];embed_targets=[]
        for a,prompt in zip(selected,prompts):
            original=a['original'];rid=original['review_id'];region=next(s for s in record['regions'] if s['id']==original['region_id'])
            parent=mask_array(region['mask'],image.size)&~excluded
            b=original['source_bbox'];context=expand(b,image.size)
            variants={'original':b,'context':context}
            patch_diagnostics=patch_self_similarity(dense,parent) if dense is not None else dense_time
            feature_diagnostics=local_feature_matches(clean,parent)
            # Candidate centers are observed correspondences, not inferred motif labels.
            center=np.array([(b[0]+b[2])/2,(b[1]+b[3])/2])
            def centered(point):
                w=context[2]-context[0];h=context[3]-context[1]
                return [max(0,int(point[0]-w/2)),max(0,int(point[1]-h/2)),
                        min(image.width,int(point[0]+w/2)),min(image.height,int(point[1]+h/2))]
            for pair in patch_diagnostics.get('pairs',[]):
                left=(np.array(pair['left_yx'])[::-1]+.5)*np.array(image.size)/32
                right=(np.array(pair['right_yx'])[::-1]+.5)*np.array(image.size)/32
                if np.linalg.norm(left-center)<max(b[2]-b[0],b[3]-b[1]):
                    variants['dino_patch_correspondence']=centered(right);break
            for match in feature_diagnostics.get('matches',[]):
                if np.linalg.norm(np.array(match['left'])-center)<max(b[2]-b[0],b[3]-b[1]):
                    variants['local_feature_correspondence']=centered(match['right']);break
            repeated=repeats(clean,context,parent,excluded)
            if len(repeated)>=3:
                # Actual observed medoid, using contextual descriptors; no image synthesis.
                from .fingerprint_features import descriptor_similarity
                desc=[descriptors(clean.crop(p['bbox'])) for p in repeated]
                medoid=max(range(len(desc)),key=lambda i:sum(descriptor_similarity(desc[i],d) for d in desc))
                variants['repetition_medoid']=repeated[medoid]['bbox']
            sm=next((m for m in sam.get('masks',[]) if m['id']==prompt['id'] and m.get('valid')),None)
            if sm:
                mask=mask_array(sm,image.size)&parent
                window=np.zeros_like(parent);window[context[1]:context[3],context[0]:context[2]]=True
                refined=box(mask & window)
                if refined:variants['sam_refined']=refined
            candidates=[]
            for method,bbox in variants.items():
                occurrences=repeats(clean,bbox,parent,excluded)
                q=candidate_quality(clean,bbox,parent,excluded,occurrences);crop=clean.crop(bbox)
                name=f'{rid}-{method}.png';crop.save(asset/name)
                shape_view(crop).save(asset/f'{rid}-{method}-gray.png')
                lab=cv2.cvtColor(np.asarray(crop).astype(np.float32)/255,cv2.COLOR_RGB2LAB).mean((0,1)).tolist()
                candidate={'id':f'{rid}-{method}','source_id':source_id,'review_id':rid,'method':method,
                    'bbox':bbox,'crop':f'assets/{source_id}/{name}','quality':q,'occurrences':occurrences,
                    'descriptor':descriptors(crop),'lab_mean':lab,'human_v6_judgment':None,
                    'representative_occurrence':'Actual native source crop','parent_region':region['id']}
                candidates.append(candidate)
                # Neutralized excluded pixels may be shown for diagnostics but never searchable.
                embed_crops.extend([crop,shape_view(crop)]);embed_targets.append(candidate)
            chosen=select_candidate(candidates)
            photo.append({'review_id':rid,'source_id':source_id,'source_image_id':record['source_image_id'],
                'human_decision':a['decision'],'human_reason':original['assistant_draft'].get('reason'),
                'reason_provenance':PROVENANCE,'diagnostics_not_manual_labels':True,
                'original_source_size':list(image.size),'source_sha256':row['sha256'],
                'candidates':candidates,'selected_id':chosen['id'] if chosen else None,
                'status':'NO_RELIABLE_MOTIF' if chosen is None else 'UNVERIFIED_REFINEMENT',
                'sam_error':sam_error,'dino_patch':patch_diagnostics,
                'local_features':feature_diagnostics,'color_fingerprint':region['color'],
                'layout_fingerprint':region['layout'],'source_rights':row['rights_status'],'production_training_allowed':False})
        try:
            vectors=[]
            for i in range(0,len(embed_crops),16):vectors.extend(embedding_batch(embed_crops[i:i+16])[0])
            for i,target in enumerate(embed_targets):
                target['rgb_embedding']=embedding(vectors[2*i],'rgb-context-v1')
                target['gray_embedding']=embedding(vectors[2*i+1],'gray-autocontrast-context-v1')
        except Exception as e:failures.append({'source_id':source_id,'stage':'embedding','error':str(e)})
        for r in photo:r['photo_runtime_ms']=(time.perf_counter()-image_start)*1000
        write_json(cache,photo);outputs.extend(photo)
        print(f'v6: {len(outputs)}/{len(motif_rows)} reviewed seeds processed',flush=True)
    write_rows(folder/'results.jsonl',outputs)
    selected=[next(c for c in r['candidates'] if c['id']==r['selected_id']) for r in outputs if r['selected_id']]
    # Approved rejected/duplicate decisions are audit labels, not visual-model inputs.
    audited_rejected={r['review_id'] for r in outputs if r['human_decision'] in ('reject_as_motif','duplicate_proposal','uncertain')}
    eligible=[p for p in selected if p['review_id'] not in audited_rejected]
    kept,duplicates=deduplicate(eligible)
    write_json(folder/'prototypes.json',{'prototypes':kept,'duplicates':duplicates,'status':'UNVERIFIED_NATIVE_CROP_CANDIDATES'})
    matches=[]
    for query in kept:
        scores=[{'target_id':target['id'],'target_crop':target['crop'],'target_source':target['source_id'],
                 'scores':comparison(query,target)} for target in kept if target['source_id']!=query['source_id']]
        matches.append({'query_id':query['id'],'query_crop':query['crop'],
            'rankings':{method:sorted([s for s in scores if s['scores'][method] is not None],key=lambda s:-s['scores'][method])[:5]
                        for method in ('color_dino','grayscale_dino','edge','geometry','combined_structure')}})
    write_json(folder/'matches.json',matches)
    pairs=[{'decision':a['decision'],'source_id':a['original']['source_id'],'target_id':a['original']['target_id'],
            'review_id':a['original']['review_id'],'scope':'WHOLE_PHOTO_PAIR_NOT_LOCALIZED',
            'motif_metric_eligible':False,'reason':'No localized valid source/target motif identity annotation',
            'reason_from_review':a['original']['assistant_draft'].get('reason')} for a in payload['annotations'] if a['kind']=='pair']
    write_json(folder/'pair-evaluation.json',pairs)
    counts=Counter(a['decision'] for a in motif_rows)
    summary={'run_id':run_id,'review_snapshot_sha256':snapshot,'review_provenance':PROVENANCE,
        'reviewed_motifs':len(outputs),'confirmed_review_decisions':len(payload['annotations']),
        'motif_decisions':dict(counts),'pair_decisions':dict(Counter(p['decision'] for p in pairs)),
        'fully_accepted_motifs':0,'provisional_usefulness_rate':counts['provisional_keep']/len(outputs),
        'rejected_proposal_rate':counts['reject_as_motif']/len(outputs),'reviewed_duplicate_rate':counts['duplicate_proposal']/len(outputs),
        'v6_selected_before_review_filter':len(selected),'v6_searchable_unverified_after_filter_and_dedup':len(kept),
        'algorithmic_duplicates_removed':len(duplicates),'automatic_gate_by_human_decision':{
            k:{'total':sum(r['human_decision']==k for r in outputs),'passed':sum(r['human_decision']==k and r['selected_id'] is not None for r in outputs)} for k in counts},
        'algorithmic_gate_failure_counts':dict(Counter(reason for r in outputs for c in r['candidates'] for reason in c['quality']['reasons'])),
        'extraction_evaluation':{'v5_seeded_development_only':True,'v6_acceptance_rate':None,'discovery_recall':None,
            'boundary_quality':None,'false_motif_rate_v6':None,'reason':'No new human v6 crop judgments or exhaustive motif boundaries'},
        'retrieval_metrics':{'status':'NOT_EVALUATED','recall_at_1':None,'recall_at_5':None,'roc_auc':None,
            'false_match_rate':None,'colorway_recall':None,'reason':'No localized approved positive/negative motif pairs; unassessable is not negative'},
        'reserved_unlabeled_images':len(reserved),'independent_validation_images':0,
        'processing_seconds_this_invocation':time.perf_counter()-started,'failures':failures,
        'recommendation':'Collect permission-confirmed high-resolution motif/detail photos with localized same-motif cross-colorway and hard-negative pairs.'}
    if before!=inventory(source):raise ValueError('V5 changed during experiment')
    summary['v5_integrity_verified']=True
    write_json(folder/'summary.json',summary)
    render(folder,outputs,matches,pairs,summary)
    summary['storage_bytes']=sum(p.stat().st_size for p in folder.rglob('*') if p.is_file())
    write_json(folder/'summary.json',summary)
    print(json.dumps(summary,indent=2),flush=True)


def render(folder,outputs,matches,pairs,summary):
    esc=lambda v:html.escape(str(v))
    cards=[]
    for r in outputs:
        variants=''.join(f'<figure><img src="{esc(c["crop"])}"><figcaption>{esc(c["method"])} · {c["quality"]["native_width"]}×{c["quality"]["native_height"]} native px<br>{esc(c["quality"]["status"])} · {len(c["occurrences"])} proposed repeats</figcaption></figure>' for c in r['candidates'])
        cards.append(f'<article><h2>{esc(r["review_id"])} · {esc(r["human_decision"])}</h2><p>{esc(r["human_reason"])}</p><img class="source" src="assets/{r["source_id"]}/input.png"><div class="row">{variants}</div><p>Selected: {esc(r["selected_id"])}. Complete boundary and occurrence identity remain unverified.</p></article>')
    gallery=[]
    for m in matches:
        ranks=''
        for method,items in m['rankings'].items():
            ranks+=f'<h3>{esc(method)}</h3><div class="row">'+''.join(f'<figure><img src="{esc(s["target_crop"])}"><figcaption>{esc(s["target_id"])}<br>{esc(s["scores"])}</figcaption></figure>' for s in items)+'</div>'
        gallery.append(f'<article><h2>Query {esc(m["query_id"])}</h2><img src="{esc(m["query_crop"])}">{ranks}</article>')
    body=f'''<!doctype html><html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Threadflo v6 motif extraction</title>
    <style>body{{font:16px system-ui;background:#f2f3f5;color:#17212b;margin:24px}}article{{background:white;padding:20px;margin:20px 0;border-radius:12px}}.row{{display:flex;flex-wrap:wrap;gap:12px}}figure{{margin:0;max-width:260px}}img{{max-width:240px;max-height:260px;object-fit:contain}}.source{{max-width:340px;width:100%}}figcaption{{overflow-wrap:anywhere}}pre{{white-space:pre-wrap;overflow-wrap:anywhere}}h1{{font-size:28px}}</style>
    <h1>Threadflo v6 · motif extraction development</h1><p>{PROVENANCE}. Native pixels only; no generative reconstruction. Candidate similarities are not identity probabilities.</p>
    <p>This is a v5-seeded recropping experiment, not a measured improvement in automatic whole-image discovery. No independent validation or fine-tuning. Uncertainty is preserved.</p>
    <h2>Review and experiment summary</h2><pre>{esc(json.dumps(summary,indent=2))}</pre><h2>Before / after native crop comparisons</h2>{''.join(cards)}
    <h2>Structure versus color retrieval diagnostics</h2>{''.join(gallery)}<h2>Approved pair judgments</h2><pre>{esc(json.dumps(pairs,indent=2))}</pre></html>'''
    (folder/'report.html').write_text(body)


if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--archive',required=True);parser.add_argument('--run-id',default=RUN)
    args=parser.parse_args();execute(args.archive,args.run_id)

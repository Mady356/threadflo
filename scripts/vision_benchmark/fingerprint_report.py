"""Candidate galleries and label-gated retrieval evaluation, separate from extraction."""
import json
from pathlib import Path
import numpy as np
from PIL import Image,ImageDraw
from .core import run_folder,read_rows,write_rows,write_json,digest
from .fingerprint_search import MODES,VERSION,search,provisional_clusters
from .fingerprint import SCOPE


def public_record(r):
    return {'id':r['id'],'image_id':r['source_image_id'],'directory':r['asset_directory'],
            'partition':r['partition'],'regions':[{'id':s['id'],'motif_status':s['motif_status'],
              'color':{'representative':s['color'].get('observed_medoid_hex'),'swatches':[{'hex':c['swatch'],'weight':c['relative_area']} for c in s['color']['observed_color_distribution']],
                       'ground_candidate':s['color']['ground_family'],'quality':s['color']['quality']},
              'layout':s['layout'],'fallback':s['fallback'],
              'motifs':[{k:m[k] for k in ('id','crop','structure_preview','source_bbox','crop_quality','observed_candidate_count','confirmed_count','occurrences')} for m in s['motifs']]} for s in r['regions']]}


def gallery_derivatives(folder,record):
    """Derived mask display and numbered observed crops; fingerprints stay immutable."""
    from .candidates.grounded import mask_array
    directory=folder/record['asset_directory'];source=Image.open(directory/'input.png').convert('RGB')
    target=directory/'mask-overlay-v1.png'
    if not target.exists():
        rgb=np.asarray(source).astype(float)
        colors=[(0,190,200),(235,170,40),(150,80,220)]
        for i,region in enumerate(record['regions']):
            m=mask_array(region['mask'],source.size);rgb[m]=.7*rgb[m]+.3*np.array(colors[i%len(colors)])
        overlay=Image.fromarray(rgb.astype('uint8'));draw=ImageDraw.Draw(overlay)
        for region in record['regions']:
            for motif in region['motifs']:
                for i,o in enumerate(motif['occurrences']):
                    draw.rectangle(o['bbox'],outline='#ff2080',width=2);draw.text(o['bbox'][:2],str(i),fill='white',stroke_width=1,stroke_fill='black')
        overlay.save(target)
    for region in record['regions']:
        for motif in region['motifs']:
            for i,o in enumerate(motif['occurrences']):
                target=directory/f'{motif["id"]}-occurrence-{i}.png'
                if not target.exists():source.crop(o['bbox']).save(target)


def evaluate_reviews(reviews,matches,records=()):
    """Only explicit pair-specific human judgments; one task per denominator."""
    confirmed=[r for r in reviews if r.get('reviewer_kind')=='human' and r.get('confirmed_by_human') is True and r.get('kind')=='pair']
    latest={(r['source_id'],r.get('source_motif_id'),r['target_id'],r.get('target_motif_id')):r for r in confirmed}
    labels=[r for r in latest.values() if r['label']!='UNCERTAIN']
    # Initial UI reviews whole photo/design pairs, not localized motif pairs.
    result={'reviewed_design_pairs':len(labels),'reviewed_uncertain_pairs':sum(r['label']=='UNCERTAIN' for r in latest.values()),
            'motif_retrieval':{'status':'NOT_EVALUATED','reason':'Localized human motif-pair truth and exhaustive query relevance needed'},
            'layout_retrieval':{'status':'NOT_EVALUATED','reason':'No comparable intrinsic layout truth'},
            'palette_retrieval':{'status':'NOT_EVALUATED','reason':'Independent human palette relevance labels needed'},
            'overall_design_retrieval':{'status':'NOT_EVALUATED','reason':'Adjudicated query pools and split-frozen evaluation not yet available'},
            'color_invariance':{'status':'NOT_EVALUATED','reason':'No verified real colorway motif pairs'},
            'extraction_precision':None,'extraction_recall':None,'false_motif_rate':None,
            'note':'No missing label is counted negative; synthetic/unit tests are not real retrieval accuracy.'}
    from .fingerprint_search import cosine
    from .fingerprint_features import descriptor_similarity
    lookup={r['id']:r for r in records}
    methods={k:[] for k in ('original_color_dino','grayscale_dino','edge_shape','combined_structure')}
    for r in labels:
        a,b=lookup.get(r['source_id']),lookup.get(r['target_id'])
        if a is None or b is None or a['scope']!=b['scope']:continue
        find=lambda f,id:next((m for s in f['regions'] for m in s['motifs'] if m['id']==id),None)
        left,right=find(a,r.get('source_motif_id')),find(b,r.get('target_motif_id'))
        if not left or not right:continue
        rgb=cosine(left.get('appearance_embedding'),right.get('appearance_embedding'))
        gray=cosine(left.get('structure_embedding'),right.get('structure_embedding'))
        shape=descriptor_similarity(left['descriptor'],right['descriptor'])
        for name,value in zip(methods,(rgb,gray,shape,.7*gray+.3*shape if gray is not None else None)):
            if value is not None:methods[name].append({'query':(a['id'],left['id']), 'positive':r['label'] in ('SAME_VISUAL_MOTIF','SIMILAR_MOTIF','SAME_MOTIF_DIFFERENT_COLOR'),
                'score':value,'label':r['label'],'scenario':r.get('scenario'),'partition':a['partition'] if a['partition']==b['partition'] else 'cross_partition'})
    scored={}
    from sklearn.metrics import roc_auc_score
    for name,items in methods.items():
        by_partition={}
        for partition in ('development','holdout'):
            part=[x for x in items if x['partition']==partition]
            if not part:by_partition[partition]={'status':'NOT_EVALUATED','pairs':0};continue
            positive=[x for x in part if x['positive']];negative=[x for x in part if not x['positive']]
            query_metrics=[]
            for q in {x['query'] for x in part}:
                pool=sorted([x for x in part if x['query']==q],key=lambda x:-x['score'])
                relevant=sum(x['positive'] for x in pool)
                if relevant==0 or relevant==len(pool):continue
                ap=sum(sum(p['positive'] for p in pool[:i+1])/(i+1) for i,x in enumerate(pool) if x['positive'])/relevant
                query_metrics.append((sum(x['positive'] for x in pool[:1])/relevant,sum(x['positive'] for x in pool[:5])/relevant,ap))
            colorways=[x for x in part if x['label']=='SAME_MOTIF_DIFFERENT_COLOR']
            confusing=[x for x in negative if x['scenario']=='same_color_different_motif']
            by_partition[partition]={'status':'MEASURED_ON_REVIEWED_PAIRS_ONLY','pairs':len(part),
                'roc_auc':float(roc_auc_score([x['positive'] for x in part],[x['score'] for x in part])) if positive and negative else None,
                'mean_positive_similarity':float(np.mean([x['score'] for x in positive])) if positive else None,
                'mean_negative_similarity':float(np.mean([x['score'] for x in negative])) if negative else None,
                'fixed_exploratory_threshold':.8,'false_match_rate':float(np.mean([x['score']>=.8 for x in negative])) if negative else None,
                'same_motif_different_color_recall':float(np.mean([x['score']>=.8 for x in colorways])) if colorways else None,
                'same_color_different_motif_confusion':float(np.mean([x['score']>=.8 for x in confusing])) if confusing else None,
                'reviewed_pool_recall_at_1':float(np.mean([x[0] for x in query_metrics])) if query_metrics else None,
                'reviewed_pool_recall_at_5':float(np.mean([x[1] for x in query_metrics])) if query_metrics else None,
                'reviewed_pool_map':float(np.mean([x[2] for x in query_metrics])) if query_metrics else None,
                'corpus_recall':None,'bias':'Prediction-visible candidate-selected review pool; not independent retrieval validation'}
        scored[name]=by_partition
    result['representation_comparison']=scored
    if any(methods.values()):result['motif_retrieval']={'status':'REVIEWED_POOL_ONLY','results':scored}
    if any(x['label']=='SAME_MOTIF_DIFFERENT_COLOR' for items in methods.values() for x in items):result['color_invariance']={'status':'REVIEWED_PAIRS_ONLY','representation_comparison':scored}
    return result


def report(run_id):
    folder=run_folder(run_id);records=read_rows(folder/'fingerprints.jsonl');good=[r for r in records if r['status']=='EVALUATED']
    from .grounded_surfaces import file_inventory
    for name,expected in json.loads((folder/'historical-inventory.json').read_text()).items():
        if file_inventory(run_folder(name))!=expected:raise ValueError('Historical result changed: '+name)
    identity=digest({'version':VERSION,'records':[(r['id'],r['algorithm_sha256']) for r in good]})
    path=folder/'retrieval-cache'/f'{identity}.json'
    if path.exists():matches=json.loads(path.read_text())
    else:
        matches={};cache={}
        for i,r in enumerate(good):
            matches[r['id']]={m:search(good,SCOPE,r['id'],m,6,cache) for m in MODES}
            print(f'retrieval {i+1}/{len(good)}',flush=True)
        write_json(path,matches)
    write_json(folder/'similarity-candidates.json',matches)
    write_json(folder/'motif-clusters.json',provisional_clusters(good,SCOPE))
    reviews=read_rows(folder/'fingerprint-review-history.jsonl') if (folder/'fingerprint-review-history.jsonl').exists() else []
    crop_reviews={(r['source_id'],r['motif_id']):r for r in reviews if r.get('kind')=='crop' and r.get('reviewer_kind')=='human' and r.get('confirmed_by_human') is True}
    approved=[r for r in crop_reviews.values() if r['label']=='APPROVE' and not r.get('adjusted_bbox')]
    runtimes=[r['runtime']['total_ms'] for r in good];regions=[s for r in good for s in r['regions']];motifs=[m for s in regions for m in s['motifs']]
    summary={'run_id':run_id,'images_attempted':len(records),'images_evaluated':len(good),'failures':len(records)-len(good),
             'regions':len(regions),'repeat_candidate_prototypes':len(motifs),'confirmed_motif_prototypes':len(approved),
             'candidate_occurrences':sum(m['observed_candidate_count'] for m in motifs),'confirmed_occurrences':sum(len(r.get('same_visual_occurrences',[])) for r in approved),
             'regions_without_reliable_motif':sum(s['motif_status']=='NO_RELIABLE_MOTIF' for s in regions),
             'region_fallbacks':sum(s['fallback'] is not None for s in regions),
             'layout_comparable_images':0,'processing_ms':{'mean':float(np.mean(runtimes)) if runtimes else None,
             'p50':float(np.percentile(runtimes,50)) if runtimes else None,'p95':float(np.percentile(runtimes,95)) if runtimes else None},
             'embedding_count':sum(r['runtime']['embedding_count'] for r in good),'cache_hits':sum(r.get('cache_hit',False) for r in good),
             'metrics':evaluate_reviews(reviews,matches,good),'production_integration':'NOT_IMPLEMENTED; gated on human evaluation',
             'recommendation':'Annotate motif crop validity and localized real same-motif/different-color pairs before changing encoders or training.'}
    write_rows(folder/'results.jsonl',[{'image_id':r['source_image_id'],'status':r['status'],
                                       'fingerprint_id':r.get('id'),'failure_stage':r.get('failure_stage'),'error':r.get('error')} for r in records])
    for r in good:gallery_derivatives(folder,r)
    payload={'records':[public_record(r) for r in good],'matches':matches,'summary':summary,'modes':list(MODES)}
    template=Path(__file__).with_name('fingerprint_review.html').read_text()
    (folder/'report.html').write_text(template.replace('__DATA__',json.dumps(payload).replace('<','\\u003c')))
    summary['storage_bytes']=sum(p.stat().st_size for p in folder.rglob('*') if p.is_file())
    write_json(folder/'summary.json',summary)
    print(json.dumps(summary,indent=2),flush=True)
    return summary


def save_review(folder,data):
    """Append-only local review; production identity relationships are not writable."""
    from datetime import datetime,timezone
    records={r['id']:r for r in read_rows(folder/'fingerprints.jsonl') if r['status']=='EVALUATED'}
    source=records.get(data.get('source_id'))
    if source is None:raise ValueError('Unknown fingerprint')
    if not isinstance(data.get('reviewer'),str) or not 1<=len(data['reviewer'].strip())<=160:raise ValueError('Reviewer required')
    if data.get('reviewer_kind')!='human' or data.get('confirmed_by_human') is not True:raise ValueError('Explicit human confirmation required; drafts are not truth')
    kind=data.get('kind');allowed={}
    if kind=='pair':
        target=records.get(data.get('target_id'))
        if target is None or target['scope']!=source['scope'] or target['id']==source['id']:raise ValueError('Invalid scoped pair')
        if data.get('label') not in ('SAME_VISUAL_MOTIF','SIMILAR_MOTIF','DIFFERENT_MOTIF','UNCERTAIN','SAME_MOTIF_DIFFERENT_COLOR'):raise ValueError('Invalid visual pair label')
        if data.get('possible_colorway') not in (None,True,False):raise ValueError('Invalid candidate colorway review')
        allowed={'target_id':target['id'],'label':data['label'],'possible_colorway':data.get('possible_colorway'),
                 'identity_status':'CANDIDATE_ONLY_NOT_COMMERCIAL_IDENTITY','annotation_scope':'whole_photo_pair_not_localized_motif_pair'}
        if data.get('source_motif_id') or data.get('target_motif_id'):
            for side,record in [('source',source),('target',target)]:
                if data.get(side+'_motif_id') not in {m['id'] for s in record['regions'] for m in s['motifs']}:raise ValueError('Choose valid localized motifs on both sides')
            allowed.update(source_motif_id=data['source_motif_id'],target_motif_id=data['target_motif_id'],annotation_scope='localized_motif_pair')
        scenario=data.get('scenario')
        if scenario not in (None,'same_color_different_motif','same_motif_different_scale','rotation','different_photo_quality','similar_motif_different_details','similar_silhouette','folded_occluded'):
            raise ValueError('Invalid visual scenario')
        allowed['scenario']=scenario
    elif kind=='crop':
        motifs={m['id']:m for r in source['regions'] for m in r['motifs']};m=motifs.get(data.get('motif_id'))
        if m is None or data.get('label') not in ('APPROVE','REJECT','NOT_ASSESSABLE'):raise ValueError('Invalid crop review')
        bbox=data.get('adjusted_bbox')
        if bbox is not None:
            if not isinstance(bbox,list) or len(bbox)!=4 or any(not isinstance(v,(int,float)) or isinstance(v,bool) or not 0<=v<=1 for v in bbox):raise ValueError('Normalized bbox x,y,width,height required')
            if bbox[2]<=0 or bbox[3]<=0 or bbox[0]+bbox[2]>1 or bbox[1]+bbox[3]>1:raise ValueError('Crop outside image')
        ids=data.get('same_visual_occurrences',[])
        if not isinstance(ids,list) or len(set(ids))!=len(ids) or any(not isinstance(i,int) or isinstance(i,bool) or i<0 or i>=len(m['occurrences']) for i in ids):raise ValueError('Invalid occurrence indexes')
        allowed={'motif_id':m['id'],'label':data['label'],'adjusted_bbox':bbox,'same_visual_occurrences':ids,
                 'correction_status':'REVIEW_METADATA_ONLY; new crop/embedding version required before scoring'}
    else:raise ValueError('Unknown review kind')
    history=read_rows(folder/'fingerprint-review-history.jsonl') if (folder/'fingerprint-review-history.jsonl').exists() else []
    prior=next((r for r in reversed(history) if r['source_id']==source['id'] and r['kind']==kind and all(r.get(k)==allowed.get(k) for k in ('target_id','motif_id','source_motif_id','target_motif_id'))),None)
    entry={'run_id':folder.name,'scope':source['scope'],'source_id':source['id'],'kind':kind,**allowed,
           'reviewer':data['reviewer'].strip(),'reviewer_kind':'human','confirmed_by_human':True,
           'timestamp':datetime.now(timezone.utc).isoformat(),'version':len(history)+1,'previous_version':prior['version'] if prior else None,
           'review_source':'local_explicit_human_review','predictions_seen':True}
    write_rows(folder/'fingerprint-review-history.jsonl',history+[entry]);return entry

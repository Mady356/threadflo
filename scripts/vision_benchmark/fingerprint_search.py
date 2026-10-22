"""Exact local, scope-filtered candidate retrieval. No product identity writes."""
import numpy as np
from scipy.optimize import linear_sum_assignment, linprog

VERSION='fingerprint-search-v1.0'
MODES=('same_motif_different_color','similar_color_different_motif','similar_motif_different_layout','similar_overall_design','color_independent_design')


def cosine(a,b):
    if not a or not b or any(a.get(k)!=b.get(k) for k in ('model','dimension','transform')):return None
    x,y=np.asarray(a['vector'],float),np.asarray(b['vector'],float)
    if x.shape!=y.shape or x.shape!=(a['dimension'],) or not np.isfinite(x).all() or not np.isfinite(y).all() or not np.linalg.norm(x)*np.linalg.norm(y):return None
    return float(np.clip((x@y/(np.linalg.norm(x)*np.linalg.norm(y))+1)/2,0,1))


def set_similarity(left,right,key):
    # Unmatched prototypes penalize score; individuality is retained by the assignment.
    if not left or not right:return None,[],0.
    matrix=np.full((len(left),len(right)),-1.)
    for i,a in enumerate(left):
        for j,b in enumerate(right):
            c=cosine(a.get(key),b.get(key))
            if c is not None:matrix[i,j]=c
    i,j=linear_sum_assignment(-matrix)
    pairs=[{'left':left[x]['id'],'right':right[y]['id'],'score':float(matrix[x,y])} for x,y in zip(i,j) if matrix[x,y]>=0]
    if not pairs:return None,[],0.
    return sum(p['score'] for p in pairs)/max(len(left),len(right)),pairs,len(pairs)/max(len(left),len(right))


def palette(a,b):
    def distribution(f):
        entries=[]
        for r in f['regions']:
            for c in r['color']['observed_color_distribution']:
                entries.append((c['lab'],c['relative_area']*r['pixel_coverage']))
        if not entries:return None
        labs=np.array([x[0] for x in entries],float);weights=np.array([x[1] for x in entries],float)
        if not np.isfinite(labs).all() or not np.isfinite(weights).all() or weights.sum()<=0:return None
        weights/=weights.sum()
        return labs,weights
    left,right=distribution(a),distribution(b)
    if left is None or right is None:return None
    x,w=left;y,v=right;cost=np.linalg.norm(x[:,None]-y[None,:],axis=2)
    n,m=cost.shape;eq=np.zeros((n+m,n*m))
    for i in range(n):eq[i,i*m:(i+1)*m]=1
    for j in range(m):eq[n+j,j::m]=1
    result=linprog(cost.ravel(),A_eq=eq,b_eq=np.r_[w,v],bounds=(0,None),method='highs')
    return float(np.exp(-result.fun/25)) if result.success else None


def compare(a,b):
    motifs_a=[m for r in a['regions'] for m in r['motifs']]
    motifs_b=[m for r in b['regions'] for m in r['motifs']]
    structure,pairs,coverage=set_similarity(motifs_a,motifs_b,'structure_embedding')
    appearance,_,_=set_similarity(motifs_a,motifs_b,'appearance_embedding')
    scores={'motif_structure_similarity':structure,'motif_appearance_similarity':appearance,
            'palette_similarity':palette(a,b),'whole_image_similarity':cosine(a.get('whole_embedding'),b.get('whole_embedding')),
            'layout_similarity':None}
    # Layout is deliberately excluded until comparable intrinsic coordinates exist.
    return {'scores':{k:{'value':v,'comparable':v is not None,'algorithm_version':VERSION,
                        'feature_versions':[a['feature_version'],b['feature_version']],
                        'confidence':'UNCALIBRATED_EXPERIMENT','coverage':coverage if k.startswith('motif') else None} for k,v in scores.items()},
            'motif_matches':pairs,'identity_claim':False,'possible_colorway':'NOT_ESTABLISHED: comparable layout and review required'}


def rank_value(evidence,mode):
    s={k:v['value'] for k,v in evidence['scores'].items()};m=s['motif_structure_similarity'];p=s['palette_similarity'];w=s['whole_image_similarity'];l=s['layout_similarity']
    if mode=='same_motif_different_color':return None if m is None or p is None else m*(1-p)
    if mode=='similar_color_different_motif':return None if m is None or p is None else p*(1-m)
    if mode=='similar_motif_different_layout':return None if m is None or l is None else m*(1-l)
    if mode=='color_independent_design':return m  # no color-aware whole-image fallback
    values=[(m,.5),(p,.25),(w,.25)]
    present=[(v,weight) for v,weight in values if v is not None]
    return sum(v*weight for v,weight in present)/sum(weight for _,weight in present) if present else None


def search(records,scope,source_id,mode,limit=8,evidence_cache=None):
    if not scope or mode not in MODES or not 1<=limit<=30:raise ValueError('Explicit scope, valid mode and bounded limit required')
    allowed=[r for r in records if r.get('scope')==scope and r.get('status')=='EVALUATED']
    source=next((r for r in allowed if r['id']==source_id),None)
    if source is None:raise ValueError('Source unavailable in authorized scope')
    matches=[]
    for target in allowed:
        if target['id']==source_id or target['duplicate_group']==source['duplicate_group']:continue
        key=(scope,source_id,target['id'],VERSION)
        evidence=evidence_cache.get(key) if evidence_cache is not None else None
        if evidence is None:
            evidence=compare(source,target)
            if evidence_cache is not None:evidence_cache[key]=evidence
        score=rank_value(evidence,mode)
        if score is not None:matches.append({'source_id':source_id,'target_id':target['id'],'rank_score':score,**evidence})
    return sorted(matches,key=lambda x:(-x['rank_score'],x['target_id']))[:limit]


def provisional_clusters(records,scope,threshold=.94):
    """Complete-link clusters, versioned export; no identities or records merged."""
    motifs=[(r['id'],m) for r in records if r.get('scope')==scope and r.get('status')=='EVALUATED' for region in r['regions'] for m in region['motifs']]
    groups=[]
    for item in motifs:
        for group in groups:
            if all((cosine(item[1].get('structure_embedding'),other[1].get('structure_embedding')) or 0)>=threshold for other in group):
                group.append(item);break
        else:groups.append([item])
    result=[]
    for i,g in enumerate(groups):
        if len(g)<2:continue
        representative=max(g,key=lambda item:sum(cosine(item[1]['structure_embedding'],other[1]['structure_embedding']) or 0 for other in g))
        result.append({'cluster_id':f'candidate-{i+1}','version':VERSION,'threshold':threshold,'review_status':'UNREVIEWED',
                       'representative':{'fingerprint_id':representative[0],'motif_id':representative[1]['id'],'selection':'embedding medoid'},
                       'members':[{'fingerprint_id':p,'motif_id':m['id']} for p,m in g],'identity_claim':False})
    return result

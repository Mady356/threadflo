"""Evaluator-only human-mask metrics; never imported by candidate runners."""
import numpy as np
from PIL import Image,ImageDraw
from scipy.optimize import linear_sum_assignment

def polygon_mask(region,size):
    image=Image.new('1',size)
    ImageDraw.Draw(image).polygon([(round(x*(size[0]-1)),round(y*(size[1]-1)))
                                  for x,y in region['segmentation']],fill=1)
    return np.asarray(image,dtype=bool)

def _ratio(n,d):return float(n/d) if d else None

def foreground(predicted,truth,ignore=None,background=None,person=None):
    p=np.asarray(predicted,dtype=bool);t=np.asarray(truth,dtype=bool)
    if p.shape!=t.shape:raise ValueError('Prediction and truth must share original dimensions')
    valid=np.ones(t.shape,bool) if ignore is None else ~np.asarray(ignore,bool)
    p=p&valid;t=t&valid;tp=(p&t).sum();npred=p.sum();ngt=t.sum()
    return {'iou':_ratio(tp,(p|t).sum()),'dice':_ratio(2*tp,npred+ngt),
            'precision':_ratio(tp,npred),'recall':_ratio(tp,ngt),
            'background_leakage_ratio':_ratio((p&np.asarray(background,bool)).sum(),npred) if background is not None else None,
            'person_leakage_ratio':_ratio((p&np.asarray(person,bool)).sum(),npred) if person is not None else None}

def instances(predicted,truth,valid,threshold=.5):
    p=[np.asarray(x,bool)&valid for x in predicted];t=[np.asarray(x,bool)&valid for x in truth]
    iou=np.zeros((len(p),len(t)));overlap=np.zeros_like(iou)
    for i,a in enumerate(p):
        for j,b in enumerate(t):
            iou[i,j]=_ratio((a&b).sum(),(a|b).sum()) or 0
            overlap[i,j]=_ratio((a&b).sum(),b.sum()) or 0
    # Maximize valid-match count first, then total IoU. Matching sub-threshold
    # edges first can otherwise displace a valid match during thresholding.
    eligible=iou>=threshold
    reward=eligible.astype(float)*(min(len(p),len(t))+1+iou)
    pi,ti=linear_sum_assignment(-reward)
    matches=[(int(i),int(j),float(iou[i,j])) for i,j in zip(pi,ti) if iou[i,j]>=threshold]
    return {'surface_precision':_ratio(len(matches),len(p)),'surface_recall':_ratio(len(matches),len(t)),
            'mean_matched_iou':float(np.mean([m[2] for m in matches])) if matches else None,
            'miss_rate':_ratio(len(t)-len(matches),len(t)),
            'oversegmentation_rate':_ratio(((overlap>=.1).sum(axis=0)>1).sum(),len(t)),
            'merge_rate':_ratio(((overlap>=.1).sum(axis=1)>1).sum(),len(p)),
            'matches':matches}

def require_human_benchmark(annotations,minimum=30):
    # One image hash is one observation, regardless of duplicate rows.
    adjudicated={a['image_sha256']:a for a in annotations if a.get('annotation_complete')
                 and a.get('surfaces') and all(s.get('review_status')=='human_verified' for s in a['surfaces'])}
    if len(adjudicated)<minimum:raise ValueError(f'Need {minimum} human-adjudicated images; found {len(adjudicated)}')
    return list(adjudicated.values())

def select_prompt(development_results):
    if not development_results or any(r['partition']!='development' for r in development_results):
        raise ValueError('Prompt selection accepts development only')
    if any(r['interaction']!='automatic' for r in development_results):raise ValueError('Do not mix assisted and automatic results')
    groups={}
    for r in development_results:groups.setdefault(r['prompt_version'],[]).append(r)
    cohorts=[{r['image_sha256'] for r in rows} for rows in groups.values()]
    if any(c!=cohorts[0] for c in cohorts):raise ValueError('Prompt configurations must use same images')
    if any(len(rows)!=len({r['image_sha256'] for r in rows}) for rows in groups.values()):raise ValueError('Duplicate observations')
    return max(sorted(groups),key=lambda k:np.mean([r['iou'] for r in groups[k]]))

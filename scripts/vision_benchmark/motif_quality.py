"""Conservative pixel-only motif gate. Passing remains an unverified proposal."""
import cv2
import numpy as np

VERSION='motif-quality-v2'
CONFIG={'minimum_native_side':24,'minimum_native_area':576,'minimum_other_occurrences':2,
        'parent_fraction':.90,'minimum_contrast':8.,'minimum_laplacian_variance':10.,
        'maximum_salient_border_fraction':.35}


def overlap(a,b):
    inter=max(0,min(a[2],b[2])-max(a[0],b[0]))*max(0,min(a[3],b[3])-max(a[1],b[1]))
    return inter/max(1,(a[2]-a[0])*(a[3]-a[1])+(b[2]-b[0])*(b[3]-b[1])-inter)


def quality(image,b,parent,excluded,occurrences):
    x,y,X,Y=b
    if not (0<=x<X<=image.width and 0<=y<Y<=image.height):raise ValueError('Invalid native crop box')
    if parent.shape!=excluded.shape or parent.shape!=(image.height,image.width):raise ValueError('Mask/image dimensions differ')
    rgb=np.asarray(image.crop(b).convert('RGB'));gray=cv2.cvtColor(rgb,cv2.COLOR_RGB2GRAY)
    coverage=float(parent[y:Y,x:X].mean());ignored=bool(excluded[y:Y,x:X].any())
    contrast=float(gray.std());detail=float(cv2.Laplacian(gray,cv2.CV_64F).var())
    # Exclude the template itself and overlapping sightings before counting
    # independent supporting occurrences. Repeated rotations are not new units.
    independent=[]
    for occurrence in sorted(occurrences,key=lambda r:(-r['score'],r['bbox'])):
        box=occurrence['bbox']
        if overlap(b,box)>.15 or any(overlap(box,p['bbox'])>.15 for p in independent):continue
        if not (0<=box[0]<box[2]<=image.width and 0<=box[1]<box[3]<=image.height):continue
        if excluded[box[1]:box[3],box[0]:box[2]].any():continue
        if parent[box[1]:box[3],box[0]:box[2]].mean()<CONFIG['parent_fraction']:continue
        independent.append(occurrence)
    # A salient component continuing across several crop edges is evidence of
    # fragmentation, not a verified semantic boundary or a glare classifier.
    lab=cv2.cvtColor(rgb.astype(np.float32)/255,cv2.COLOR_RGB2LAB)
    distance=np.linalg.norm(lab-np.median(lab.reshape(-1,3),axis=0),axis=2)
    salient=distance>=max(12.,float(np.percentile(distance,75))*.5)
    rim=max(1,round(min(gray.shape)*.06))
    sides=[salient[:rim].mean(),salient[-rim:].mean(),salient[:,:rim].mean(),salient[:,-rim:].mean()]
    border=float(np.mean(sides));touches=int(sum(v>=CONFIG['maximum_salient_border_fraction'] for v in sides))
    reasons=[]
    if min(gray.shape)<CONFIG['minimum_native_side'] or gray.size<CONFIG['minimum_native_area']:reasons.append('INSUFFICIENT_NATIVE_DETAIL')
    if ignored:reasons.append('MARKED_IGNORE_REGION_INCLUDED')
    if coverage<CONFIG['parent_fraction']:reasons.append('PARENT_BOUNDARY_CONTAMINATION')
    if len(independent)<CONFIG['minimum_other_occurrences']:reasons.append('INSUFFICIENT_INDEPENDENT_REPEAT_SUPPORT')
    if contrast<CONFIG['minimum_contrast']:reasons.append('LOW_DISTINCTIVENESS')
    if detail<CONFIG['minimum_laplacian_variance']:reasons.append('LOW_EDGE_DETAIL')
    if border>CONFIG['maximum_salient_border_fraction'] and touches>=2:reasons.append('POSSIBLE_TRUNCATED_VISUAL_UNIT')
    return {'version':VERSION,'native_width':X-x,'native_height':Y-y,'parent_fraction':coverage,
            'marked_text_or_ignore':ignored,'contrast_std':contrast,'laplacian_variance':detail,
            'proposed_repeat_count':len(occurrences),'independent_other_repeat_count':len(independent),
            'salient_border_fraction':border,'salient_border_sides':touches,
            'boundary_completeness':'UNVERIFIED','occlusion':'UNVERIFIED','unmarked_text':'UNVERIFIED',
            'mask_quality':'UNVERIFIED','reasons':reasons,
            'status':'NO_RELIABLE_MOTIF' if reasons else 'SEARCHABLE_UNVERIFIED_CANDIDATE'}


def select_candidate(candidates):
    viable=[c for c in candidates if c['quality']['status']=='SEARCHABLE_UNVERIFIED_CANDIDATE']
    # Prefer observed support and clean margins; preserve native information on
    # ties. Method names and shrinking the crop provide no quality bonus.
    return max(viable,key=lambda c:(c['quality']['independent_other_repeat_count'],
              -c['quality']['salient_border_fraction'],
              c['quality']['native_width']*c['quality']['native_height'],c['id'])) if viable else None

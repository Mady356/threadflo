"""Experimental pixel-only design memory. Proposals are never verified motifs."""
import math
import numpy as np
from PIL import Image, ImageOps, ImageFilter
from scipy import ndimage, signal
from .design_measurements import color_measurement, texture_measurement
from .candidates.surface_rules import lab_pixels

VERSION = 'fingerprint-features-v1.0'
LIMITS = {'parents': 6, 'proposals_per_parent': 48, 'prototypes_per_parent': 3,
          'occurrences_per_prototype': 40, 'min_occurrences': 3, 'embedding_batch': 16}


def box(mask):
    y, x = np.where(mask)
    return [int(x.min()), int(y.min()), int(x.max())+1, int(y.max())+1] if len(x) else None


def normalized_box(b, size):
    w,h=size
    return [b[0]/w,b[1]/h,(b[2]-b[0])/w,(b[3]-b[1])/h]


def shape_view(crop):
    return ImageOps.autocontrast(crop.convert('L'), cutoff=1).convert('RGB')


def descriptors(crop):
    gray=np.asarray(shape_view(crop).resize((32,32)),float)/255
    gx=ndimage.sobel(gray,1);gy=ndimage.sobel(gray,0);strength=np.hypot(gx,gy)
    angles=np.mod(np.arctan2(gy,gx),np.pi)
    hist=np.histogram(angles,bins=12,range=(0,np.pi),weights=strength)[0]
    hist/=max(hist.sum(),1e-9)
    # Contextual patch descriptors, not an isolated object's contour/Hu moments.
    small=np.asarray(shape_view(crop).resize((8,8)),float).ravel()/255
    small-=small.mean();small/=max(np.linalg.norm(small),1e-9)
    return {'edge_orientation_histogram':hist.tolist(),'contrast_patch':small.tolist(),
            'aspect_ratio':crop.width/max(crop.height,1),'horizontal_symmetry':float(1-np.mean(abs(gray-gray[:,::-1]))),
            'vertical_symmetry':float(1-np.mean(abs(gray-gray[::-1]))),'contour_hu':None,
            'geometry_status':'CONTEXTUAL_CROP_NOT_VERIFIED_MOTIF_MASK'}


def descriptor_similarity(a,b):
    appearance=(float(np.dot(a['contrast_patch'],b['contrast_patch']))+1)/2
    orientation=1-float(np.abs(np.array(a['edge_orientation_histogram'])-b['edge_orientation_histogram']).sum())/2
    aspect=math.exp(-abs(math.log(max(a['aspect_ratio'],1e-6)/max(b['aspect_ratio'],1e-6))))
    return float(.6*appearance+.25*orientation+.15*aspect)


def periodicity(image,mask):
    gray=np.asarray(image.convert('L').resize((128,128)),float)/255
    m=np.asarray(Image.fromarray(mask).resize((128,128),Image.Resampling.NEAREST),bool)
    if m.sum()<64:return {'status':'NOT_COMPARABLE','peaks':[]}
    residual=gray-ndimage.gaussian_filter(gray,2);residual[~m]=0
    ac=signal.fftconvolve(residual,residual[::-1,::-1],mode='full')
    center=ac[127,127]
    if center<1e-5:return {'status':'NO_PERIODIC_SIGNAL','peaks':[]}
    ac/=center;yy,xx=np.indices(ac.shape);distance=np.hypot(yy-127,xx-127)
    valid=(distance>=8)&(distance<=50)&(yy>=127)
    peaks=(ac==ndimage.maximum_filter(ac,9))&valid&(ac>.15)
    ranked=sorted(zip(*np.where(peaks)),key=lambda p:-ac[p])[:6]
    return {'status':'EXPERIMENTAL_PHOTOGRAPHIC_SIGNAL','peaks':[{'dx':int(x-127),'dy':int(y-127),'correlation':float(ac[y,x])} for y,x in ranked],
            'grid_size':128,'intrinsic_design_layout':False}


def local_feature_matches(image,mask):
    """Bounded SIFT self-matching; geometric diagnostics, never motif truth."""
    import cv2
    gray=np.asarray(image.convert('L'));detector=cv2.SIFT_create(nfeatures=240)
    kp,des=detector.detectAndCompute(gray,mask.astype('uint8')*255)
    if des is None or len(kp)<4:return {'status':'INSUFFICIENT_FEATURES','matches':[]}
    matches=[]
    for neighbors in cv2.BFMatcher().knnMatch(des,des,k=min(6,len(des))):
        i=neighbors[0].queryIdx
        eligible=[v for v in neighbors if v.trainIdx!=i and np.linalg.norm(np.array(kp[i].pt)-kp[v.trainIdx].pt)>16]
        if len(eligible)<2 or eligible[0].distance>=.75*eligible[1].distance:continue
        j=eligible[0].trainIdx
        if j<=i:continue
        ratio=kp[j].size/max(kp[i].size,1e-6)
        if not .5<=ratio<=2:continue
        matches.append({'left':list(kp[i].pt),'right':list(kp[j].pt),'scale_ratio':ratio,
                        'rotation_degrees':float((kp[j].angle-kp[i].angle+180)%360-180)})
    return {'status':'UNVALIDATED_LOCAL_MATCHES','keypoints':len(kp),'matches':matches[:48],
            'note':'Scale/rotation-aware local correspondences; not verified repeat instances'}


def patch_self_similarity(dense,mask):
    m=np.asarray(Image.fromarray(mask).resize((32,32),Image.Resampling.NEAREST),bool)
    coords=np.argwhere(m);v=dense[m]
    if len(v)<2:return {'status':'INSUFFICIENT_PATCHES','pairs':[]}
    sims=v@v.T;distance=np.linalg.norm(coords[:,None]-coords[None,:],axis=2)
    sims[(distance<3)|np.eye(len(v),dtype=bool)]=-2
    pairs=[]
    for i,j in enumerate(sims.argmax(1)):
        if j>i and sims[i,j]>.85:pairs.append({'left_yx':coords[i].tolist(),'right_yx':coords[j].tolist(),'cosine':float(sims[i,j])})
    return {'status':'PATCH_REPEAT_CANDIDATES_NOT_MOTIFS','pairs':sorted(pairs,key=lambda p:-p['cosine'])[:32]}


def proposals(image,mask,excluded):
    """Connected contrast components only; avoid arbitrary fixed-grid motif claims."""
    rgb=np.asarray(image,float)/255
    residual=np.linalg.norm(rgb-ndimage.gaussian_filter(rgb,(3,3,0)),axis=2)
    threshold=max(.09,float(np.percentile(residual[mask],75))) if mask.any() else 1
    seeds=(residual>threshold)&mask&~excluded
    seeds=ndimage.binary_closing(seeds,iterations=1)
    labels,n=ndimage.label(seeds);output=[]
    for i,sl in enumerate(ndimage.find_objects(labels),1):
        if sl is None:continue
        y,x=sl;area=int((labels[sl]==i).sum());w=x.stop-x.start;h=y.stop-y.start
        if not 20<=area<=mask.sum()*.08 or min(w,h)<5 or not .15<=w/max(h,1)<=6:continue
        margin=2;b=[max(0,x.start-margin),max(0,y.start-margin),min(image.width,x.stop+margin),min(image.height,y.stop+margin)]
        rect=(slice(b[1],b[3]),slice(b[0],b[2]))
        if excluded[rect].any() or mask[rect].mean()<.9:continue
        crop=image.crop(b);d=descriptors(crop)
        output.append({'bbox':b,'descriptor':d,'quality':float(residual[sl].mean()),'component_area':area})
    return sorted(output,key=lambda p:(-p['quality'],p['bbox']))[:LIMITS['proposals_per_parent']]


def cluster_proposals(candidates,dense,size):
    groups=[];w,h=size
    def feature(p):
        x1,y1,x2,y2=p['bbox'];v=dense[min(31,int((y1+y2)/2/h*32)),min(31,int((x1+x2)/2/w*32))];return v
    for p in candidates:
        placed=False
        for group in groups:
            if all(descriptor_similarity(p['descriptor'],q['descriptor'])>=.88 and float(feature(p)@feature(q))>=.75 for q in group):
                group.append(p);placed=True;break
        if not placed:groups.append([p])
    return sorted((g for g in groups if len(g)>=LIMITS['min_occurrences']),key=lambda g:-len(g))[:LIMITS['prototypes_per_parent']]


def medoid(group):
    scores=[sum(descriptor_similarity(p['descriptor'],q['descriptor']) for q in group)/len(group) for p in group]
    # Most central observed instance, then contrast quality; never largest by default.
    return group[max(range(len(group)),key=lambda i:(scores[i],group[i]['quality']))]


def layout(groups,parent,size):
    b=box(parent);stats=[]
    for group in groups:
        boxes=np.asarray([p['bbox'] for p in group]);centers=(boxes[:,:2]+boxes[:,2:])/2
        widths=boxes[:,2]-boxes[:,0];heights=boxes[:,3]-boxes[:,1]
        distances=np.linalg.norm(centers[:,None]-centers[None,:],axis=2);np.fill_diagonal(distances,np.inf)
        nn=distances.min(1)/max(1,math.sqrt(parent.sum()))
        stats.append({'observed_candidate_occurrences':len(group),'confirmed_occurrences':0,
                      'median_nearest_spacing':float(np.median(nn)),'spacing_cv':float(nn.std()/max(nn.mean(),1e-6)),
                      'median_bbox_area_ratio':float(np.median(widths*heights)/parent.sum()),
                      'median_width_ratio':float(np.median(widths)/max(1,b[2]-b[0]))})
    return {'layout_quality':'NOT_COMPARABLE','coordinate_space':'PHOTOGRAPH_ONLY',
            'reason':'No flatness/perspective/fold reconstruction evidence; intrinsic layout not inferred',
            'local_candidate_statistics':stats,'intrinsic_arrangement':None,'decorative_coverage':None}


def color_signature(image,mask):
    out=color_measurement(image,mask)
    # Quantiles of observed Delta-E distance from an observed medoid, not RGB min/max.
    rgb=np.asarray(image);lab=lab_pixels(image);v=lab[mask]
    if len(v):
        indices=np.flatnonzero(mask);selected=indices[np.argmin(np.linalg.norm(v-np.median(v,axis=0),axis=1))]
        reference=lab.reshape(-1,3)[selected];dist=np.linalg.norm(v-reference,axis=1)
        out['observed_delta_e_quantiles']={str(q):float(np.percentile(dist,q)) for q in (10,50,90)}
        out['observed_medoid_hex']='#'+''.join(f'{c:02x}' for c in rgb.reshape(-1,3)[selected])
    out['physical_color_confidence_interval']=False;out['reviewed_catalog_color']=None
    out['version']='v3-measured-palette-plus-observed-medoid-v1'
    return out

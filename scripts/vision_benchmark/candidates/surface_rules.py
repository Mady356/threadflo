"""Non-learned grouping/internal-region experiments. No annotation input."""
import json
import time
from pathlib import Path
import numpy as np
from PIL import Image
from scipy import ndimage
from sklearn.cluster import KMeans
from ..core import ROOT, digest, write_json

GROUPERS = ('color_only','dino_only','color_dino','color_dino_texture','current_threadflo_grouper','weighted_rule')
DECORATORS = ('color_texture','dino_patch','sam2_subregion','hybrid')
RULES = {'version':'surface-rules-v2.1','dense_input':448,'clusters_per_surface':3,
 'minimum_region_fraction':.025,'maximum_regions_per_surface':4,
 'color_delta_e':18,'dino_cosine':.85,'texture_distance':.15,
 'grouping_linkage':'complete','annotation_input':False,
 'decorative_types':['plain_field','repeated_motif_field','dense_decorative_region','edge_band','curved_band','focal_motif','transition_region','unknown']}

def lab_pixels(image):
    rgb=np.asarray(image.convert('RGB'),float)/255
    rgb=np.where(rgb>.04045,((rgb+.055)/1.055)**2.4,rgb/12.92)
    xyz=rgb@np.array([[.4124564,.3575761,.1804375],[.2126729,.7151522,.0721750],[.0193339,.1191920,.9503041]]).T
    xyz/=np.array([.95047,1,1.08883]);v=np.where(xyz>(6/29)**3,np.cbrt(xyz),xyz/(3*(6/29)**2)+4/29)
    return np.stack([116*v[...,1]-16,500*(v[...,0]-v[...,1]),200*(v[...,1]-v[...,2])],axis=-1)

def dense_dino(image):
    """The same pinned DINOv2 loader, with its public x_norm_patchtokens output."""
    import torch
    from scripts.vision_pretrained import dino_model,DINO_PREPROCESS,DINO_SOURCE_SHA256
    import inspect
    identity={'preprocess':{'size':448,'normalization':DINO_PREPROCESS,'output':'l2-x_norm_patchtokens'},
              'source':DINO_SOURCE_SHA256,'checkpoint':'b938bf1bc15cd2ec0feacfe3a1bb553fe8ea9ca46a7e1d8d00217f29aef60cd9',
              'code':digest(inspect.getsource(dense_dino)),'loader':digest((ROOT/'scripts/vision_pretrained.py').read_bytes()),
              'torch':torch.__version__,'size':image.size,'pixels':digest(image.convert('RGB').tobytes())}
    path=ROOT/'benchmarks/cache/grounded-v2/dense'/f'{digest(identity)}.npz'
    if path.exists():
        with np.load(path,allow_pickle=False) as f:return f['features'],json.loads(str(f['runtime']))
    started=time.perf_counter();model,device,fallback=dino_model('cpu');init=(time.perf_counter()-started)*1000
    tensor=torch.from_numpy(np.array(image.resize((448,448),Image.Resampling.BICUBIC))).permute(2,0,1).float()/255
    tensor=(tensor-torch.tensor(DINO_PREPROCESS['mean'])[:,None,None])/torch.tensor(DINO_PREPROCESS['std'])[:,None,None]
    started=time.perf_counter()
    with torch.inference_mode():features=model.forward_features(tensor[None].to(device))['x_norm_patchtokens']
    features=torch.nn.functional.normalize(features.float(),dim=-1)[0].cpu().numpy().reshape(32,32,384)
    runtime={'init_ms':init,'inference_ms':(time.perf_counter()-started)*1000,'device':device,'fallback':fallback}
    path.parent.mkdir(parents=True,exist_ok=True);np.savez_compressed(path,features=features,runtime=json.dumps(runtime))
    return features,runtime

def features_for(image,masks,dense):
    lab=lab_pixels(image);gray=np.asarray(image.convert('L'),float)/255
    texture=np.sqrt(np.maximum(0,ndimage.uniform_filter(gray**2,7)-ndimage.uniform_filter(gray,7)**2))
    features=[]
    for mask in masks:
        y,x=np.where(mask);grid=np.asarray(Image.fromarray(mask).resize((32,32),Image.Resampling.NEAREST))
        vector=dense[grid].mean(0) if grid.any() else np.zeros(384)
        vector/=max(np.linalg.norm(vector),1e-8)
        hist=np.histogram(texture[mask],bins=8,range=(0,.5))[0].astype(float);hist/=max(1,hist.sum())
        features.append({'lab':lab[mask].mean(0).tolist(),'dino':vector.tolist(),'texture':hist.tolist(),
           'centroid':[float(x.mean()/image.width),float(y.mean()/image.height)],'area':int(mask.sum()),
           'rough_texture':float((np.abs(gray-np.roll(gray,-1,axis=1))[mask]).mean()*255)})
    return features

def pairwise(features,masks,prompts=None):
    output=[]
    for i,a in enumerate(features):
        for j in range(i+1,len(features)):
            b=features[j];lab=np.asarray(a['lab'])-b['lab']
            output.append({'left':i,'right':j,'dino_cosine':float(np.dot(a['dino'],b['dino'])),
              'color_distance':float(np.linalg.norm(lab)),'chroma_distance':float(np.linalg.norm(lab[1:])),
              'luminance_distance':abs(float(lab[0])),
              'texture_distance':float(np.linalg.norm(np.asarray(a['texture'])-b['texture'])),
              'rough_texture_distance':abs(a['rough_texture']-b['rough_texture']),
              'spatial_distance':float(np.linalg.norm(np.asarray(a['centroid'])-b['centroid'])),
              'relative_area':min(a['area'],b['area'])/max(a['area'],b['area']),
              'mask_iou':float((masks[i]&masks[j]).sum()/max(1,(masks[i]|masks[j]).sum())),
              'adjacent':bool((ndimage.binary_dilation(masks[i],iterations=3)&masks[j]).any()),
              'same_grounding_prompt':bool(prompts and prompts[i]==prompts[j]),
              'boundary_similarity':None,'motif_similarity':None})
    return output

def compatible(pair,strategy):
    color=pair['color_distance']<18;dino=pair['dino_cosine']>=.85;texture=pair['texture_distance']<.15
    if strategy=='color_only':return color
    if strategy=='dino_only':return dino
    if strategy=='color_dino':return color and dino
    if strategy=='color_dino_texture':return color and dino and texture
    if strategy=='current_threadflo_grouper':
        # Same complete-link compatibility thresholds as surface-engine.ts,
        # applied to candidate mask means. Not an unchanged production output.
        return pair['chroma_distance']<14 and pair['luminance_distance']<35 and pair['rough_texture_distance']<24
    if strategy=='weighted_rule':
        score=.45*pair['dino_cosine']+.30*np.exp(-pair['color_distance']/18)+.15*np.exp(-pair['texture_distance']/.15)+.10*int(pair['adjacent'])
        return score>=.75 and pair['color_distance']<30
    raise ValueError('Unknown grouping strategy')

def group_masks(masks,pairs,strategy):
    lookup={(p['left'],p['right']):p for p in pairs};groups=[]
    for i in range(len(masks)):
        match=next((g for g in groups if all(compatible(lookup[(min(i,j),max(i,j))],strategy) for j in g)),None)
        if match is None:groups.append([i])
        else:match.append(i)
    return [np.logical_or.reduce([masks[i] for i in g]) for g in groups],groups

def partition_surface(image,surface,dense,source):
    """Internal visual partitions, not semantic ornament labels or root surfaces."""
    small=np.asarray(Image.fromarray(surface).resize((64,64),Image.Resampling.NEAREST))
    if small.sum()<20:return []
    im=image.resize((64,64),Image.Resampling.BILINEAR);lab=lab_pixels(im)/np.array([100,128,128])
    gray=np.asarray(im.convert('L'),float)/255
    tex=np.sqrt(np.maximum(0,ndimage.uniform_filter(gray**2,5)-ndimage.uniform_filter(gray,5)**2))
    if source=='color_texture':data=np.dstack([lab,tex*3])
    elif source=='dino_patch':data=np.repeat(np.repeat(dense,2,axis=0),2,axis=1)
    else:raise ValueError('Invalid partition source')
    if np.std(data[small],axis=0).mean()<1e-5:return []
    labels=KMeans(n_clusters=3,n_init=3,random_state=20261007).fit_predict(data[small])
    regions=[]
    for k in range(3):
        mask=np.zeros((64,64),bool);mask[small]=labels==k
        # Preserve disconnected motif fields; close only small grid gaps and clip.
        mask=ndimage.binary_closing(mask,iterations=1)&small
        full=np.asarray(Image.fromarray(mask).resize(image.size,Image.Resampling.NEAREST))&surface
        fraction=full.sum()/max(1,surface.sum())
        if .025<=fraction<=.85:
            regions.append({'kind':'decorative_region','neutral_type':'unknown','source':source,'mask':full,
                            'limitation':'visual partition; may represent plain field, fold, or decoration'})
    return regions[:4]

def internal_regions(image,surfaces,dense,source):
    regions=[]
    for i,surface in enumerate(surfaces):
        for r in partition_surface(image,surface,dense,source):r['parent_surface']=i;regions.append(r)
    return regions

def refine_internal(image,regions,surfaces):
    from scripts.vision_pretrained import run_sam,box_from_mask
    from .grounded import mask_array
    prompts=[{'id':f'decor-{i}','sam':True,'level':'decorative','box':box_from_mask(r['mask'])} for i,r in enumerate(regions)]
    if not prompts:return [],None
    output=run_sam(image,prompts,None)
    if not output['ok']:raise RuntimeError(output.get('error'))
    result=[]
    for raw in output['masks']:
        if not raw['valid']:continue
        i=int(raw['id'].split('-')[-1]);parent=regions[i]['parent_surface']
        mask=mask_array(raw,image.size)&surfaces[parent]
        if mask.sum()>=32 and mask.sum()<surfaces[parent].sum()*.9:
            result.append({**regions[i],'mask':mask,'source':'sam2_subregion'})
    return result,{k:v for k,v in output.items() if k!='masks'}

def hybrid(regions):
    kept=[]
    for r in regions:
        if not any((r['mask']&k['mask']).sum()/max(1,(r['mask']|k['mask']).sum())>.8 for k in kept):kept.append(r)
    # Fixed bound, independent of ground truth. Never promote these to surfaces.
    return sorted(kept,key=lambda r:(r['parent_surface'],-int(r['mask'].sum())))[:24]

"""Pixels + predicted geometry only. Human labels never enter this module."""
import colorsys
import numpy as np
from PIL import Image
from scipy import ndimage
from sklearn.cluster import KMeans
from .candidates.surface_rules import lab_pixels

VERSION='design-measurements-v3.1'

def family(rgb):
    r,g,b=np.asarray(rgb)/255.;h,s,v=colorsys.rgb_to_hsv(r,g,b);h*=360
    if v<.20:return 'black'
    if s<.12:return 'white' if v>.83 else 'grey'
    if 30<=h<65 and s<.30 and v>.72:return 'cream'
    if 15<=h<55 and v<.58:return 'brown'
    if h<15 or h>=345:return 'pink' if v>.65 and (s<.55 or h>=345) else 'red'
    if h<40:return 'orange'
    if h<70:return 'yellow'
    if h<155:return 'green'
    if h<195:return 'teal'
    if h<255:return 'blue'
    if h<295:return 'purple'
    return 'pink'

def color_measurement(image,mask):
    # Bounded grid, deterministic sampling. Measurements describe this photograph.
    im=image.resize((96,96),Image.Resampling.BILINEAR)
    m=np.asarray(Image.fromarray(mask).resize((96,96),Image.Resampling.NEAREST),bool)
    if m.sum()<12:return {'ground_family':'unknown','quality':'insufficient','observed_color_distribution':[],'accent_colors':[]}
    rgb=np.asarray(im);lab=lab_pixels(im);values=lab[m];k=min(5,len(np.unique(np.round(values),axis=0)))
    labels=KMeans(n_clusters=max(1,k),n_init=3,random_state=20261009).fit_predict(values)
    grid=np.full(m.shape,-1);grid[m]=labels;lum=lab[:,:,0]
    smooth=ndimage.gaussian_filter(lum,2);distribution=[]
    for c in range(k):
        area=grid==c;relative=float(area.sum()/m.sum());components,n=ndimage.label(area)
        sizes=np.bincount(components.ravel())[1:];continuity=float(sizes.max()/area.sum()) if len(sizes) else 0
        stable=float((np.abs(lum[area]-smooth[area])<6).mean())
        tiles=np.array([[area[y:y+16,x:x+16].any() for x in range(0,96,16)] for y in range(0,96,16)])
        spread=float(tiles.mean());mean_rgb=rgb[area].mean(0)
        score=.35*relative+.30*continuity+.20*stable+.15*spread
        distribution.append({'rgb':mean_rgb.round(2).tolist(),'lab':lab[area].mean(0).round(3).tolist(),
          'lab_std':lab[area].std(0).round(3).tolist(),'swatch':'#'+''.join(f'{int(v):02x}' for v in mean_rgb),
          'broad_family':family(mean_rgb),'relative_area':relative,'ground_score':score,
          'continuity':continuity,'low_frequency_consistency':stable,'spatial_spread':spread})
    ranked=sorted(distribution,key=lambda x:-x['ground_score']);ground=ranked[0]
    dark=float((lum[m]<10).mean());bright=float((lum[m]>97).mean());shadow=float(np.percentile(lum[m],90)-np.percentile(lum[m],10))
    quality='poor' if dark>.35 or bright>.35 else 'limited' if dark>.1 or bright>.1 or shadow>65 else 'uncalibrated'
    margin=ground['ground_score']-ranked[1]['ground_score'] if len(ranked)>1 else 1.
    accents=[x for x in distribution if x is not ground and x['relative_area']>=.04 and np.linalg.norm(np.asarray(x['lab'])-ground['lab'])>=12]
    return {'ground_family':ground['broad_family'] if quality!='poor' else 'unknown',
      'ground_color_candidates':ranked[:3],'representative_color':ground,'observed_color_distribution':distribution,
      'rgb_mean':rgb[m].mean(0).tolist(),'lab_mean':values.mean(0).tolist(),'accent_colors':accents,'decoration_colors':None,
      'quality':quality,'score_margin':margin,'human_catalog_label':None,
      'lighting_quality':{'dark_fraction':dark,'clipped_bright_fraction':bright,'luminance_span':shadow,'lighting_cast':'unknown_without_reference'},
      'visibility':'unknown','material_claim':None,'limitation':'Uncalibrated photo measurements; ground/accent roles are rule hypotheses, not verified colors'}

def texture_measurement(image,mask):
    gray=np.asarray(image.convert('L'),float)/255;values=gray[mask]
    if not len(values):return {'status':'NOT_EVALUATED'}
    hist=np.histogram(values,bins=16,range=(0,1))[0].astype(float);hist/=hist.sum()
    grad=np.hypot(ndimage.sobel(gray,0),ndimage.sobel(gray,1))/8
    local=np.sqrt(np.maximum(0,ndimage.uniform_filter(gray**2,5)-ndimage.uniform_filter(gray,5)**2))
    return {'status':'MEASURED','intensity_entropy':float(-(hist[hist>0]*np.log2(hist[hist>0])).sum()),
      'edge_density':float((grad[mask]>.1).mean()),'local_contrast_mean':float(local[mask].mean()),
      'texture_histogram':np.histogram(local[mask],bins=8,range=(0,.5),density=False)[0].tolist(),
      'semantic_label':'unknown','limitation':'Image-scale descriptor; not composition, weave, or craft evidence'}

def coherent_regions(regions,parent):
    """Connected large seeds, nearest-seed completion inside parent; bounded output.

    This avoids tiny disconnected cluster fragments. It is not proof that the
    resulting partitions are meaningful decoration. Never creates root surfaces.
    """
    seeds=[]
    for r in regions:
        labels,n=ndimage.label(r&parent)
        sizes=np.bincount(labels.ravel());sizes[0]=0
        for label in np.argsort(-sizes)[:3]:
            if sizes[label]>=max(32,parent.sum()*.025):seeds.append(labels==label)
    seeds=sorted(seeds,key=lambda m:-m.sum())[:3]
    if not seeds:return []
    grid=np.zeros(parent.shape,np.int16)
    for i,m in enumerate(seeds):grid[m]=i+1
    nearest=ndimage.distance_transform_edt(grid==0,return_distances=False,return_indices=True)
    filled=grid[tuple(nearest)]
    return [m for i in range(len(seeds)) if 0<(m:=(filled==i+1)&parent).sum()/max(1,parent.sum())<.95]

def masked_crop(image,mask):
    if mask.shape!=(image.height,image.width) or not mask.any():raise ValueError('Invalid candidate mask')
    y,x=np.where(mask);pixels=np.asarray(image).copy();pixels[~mask]=128
    return Image.fromarray(pixels).crop((int(x.min()),int(y.min()),int(x.max())+1,int(y.max())+1))

def region_type(mask,parent,texture):
    if texture['edge_density']<.012 and texture['local_contrast_mean']<.025:return 'plain_field'
    return 'unknown_region'

def motif_unknown():
    return {'motif_family':'unknown','arrangement':'unknown','density':'unknown','relative_scale':'unknown',
      'decorated_area_ratio':None,'instances':[],'median_nearest_neighbor_distance':None,'spacing_variation':None,
      'repeat_regularity':None,'orientation_consistency':None,'status':'INSUFFICIENT_LABELS'}

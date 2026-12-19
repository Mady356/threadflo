"""Pinned existing SAM/DINO plus deterministic masked photo measurements and Tesseract. No remote compute."""
import os,sys,json,pathlib,time,hashlib,subprocess
os.environ.setdefault('OMP_NUM_THREADS','2');os.environ.setdefault('THREADFLO_VISION_DEVICE','cpu')
W=pathlib.Path(__file__).resolve().parents[2];sys.path.insert(0,str(W/'scripts'));import vision_pretrained as v
from PIL import Image,ImageOps
import numpy as np,torch
torch.set_num_threads(2)
R=pathlib.Path(sys.argv[1]);out=R/'specialists';(R/'derived').mkdir(exist_ok=True);photos=json.loads((R/'photos.prepared.json').read_text());results=[]
for n,f in enumerate(photos):
 target=out/(f['sha256']+'.json')
 if target.exists():results.append(json.loads(target.read_text()));continue
 start=time.perf_counter();im=ImageOps.exif_transpose(Image.open((R/f['file'])if(R/f['file']).exists()else f['absolute'])).convert('RGB');seed=json.loads((out/(f['sha256']+'.seed.json')).read_text());box=seed['box'];sam=None;error=None
 try:sam=v.run_sam(im,[{'id':'surface','level':'whole','box':box,'sam':True}],seed['classicalRuns']) if box else None
 except Exception as e:error=str(e)
 mask=next((m for m in (sam or {}).get('masks',[]) if m['valid']),None);bbox=(mask or {}).get('bbox');crops=[]
 for kind,b in [('sam_surface',bbox)]+[('decorative_candidate',m['box']) for m in seed['motifs'][:1]]:
  if not b:continue
  x=max(0,int(b['x']));y=max(0,int(b['y']));w=min(im.width-x,int(b['width']));h=min(im.height-y,int(b['height']))
  if min(w,h)<12:continue
  crop=im.crop((x,y,x+w,y+h));path=R/'derived'/(f['sha256']+'-'+kind+'.png');crop.save(path);crops.append({'file':str(path.relative_to(R)),'sha256':hashlib.sha256(path.read_bytes()).hexdigest(),'parentSha256':f['sha256'],'box':{'x':x/im.width,'y':y/im.height,'width':w/im.width,'height':h/im.height},'kind':kind})
 measures={};ocr={'status':'unsupported_no_region','text':None}
 if mask:
  binary=np.zeros((im.height,im.width),bool)
  for y,x0,x1 in mask['runs']:binary[y,x0:x1+1]=True
  # D65 sRGB -> CIELAB via standard piecewise conversion, no white balance inference.
  rgb=np.asarray(im,dtype=float)[binary]/255;lin=np.where(rgb<=.04045,rgb/12.92,((rgb+.055)/1.055)**2.4);xyz=lin@np.array([[.4124564,.3575761,.1804375],[.2126729,.7151522,.072175],[.0193339,.119192,.9503041]]).T/np.array([.95047,1,1.08883]);z=np.where(xyz>(6/29)**3,np.cbrt(xyz),xyz/(3*(6/29)**2)+4/29);lab=np.stack([116*z[:,1]-16,500*(z[:,0]-z[:,1]),200*(z[:,1]-z[:,2])],1);spread=float(np.percentile(lab[:,0],95)-np.percentile(lab[:,0],5));chroma=float(np.median(np.hypot(lab[:,1],lab[:,2])));quant=np.round(lab/15).astype(int);keys,counts=np.unique(quant,axis=0,return_counts=True);top=counts.argsort()[-8:][::-1];palette=[{'lab':np.round(lab[(quant==keys[i]).all(1)].mean(0),2).tolist(),'weight':round(int(counts[i])/len(lab),5)} for i in top];measures={'cap.colour.contrast':'low' if spread<20 else 'medium' if spread<=45 else 'high','cap.colour.saturation':'muted' if chroma<12 else 'medium' if chroma<=35 else 'vivid','cap.colour.palette':{'space':'CIELAB_D65_sRGB','colours':palette},'l_spread':spread,'median_chroma':chroma,'scope':'unverified SAM surface; may include background or omit cap regions; photo appearance only'}
 if crops:
  try:
   proc=subprocess.run(['/opt/homebrew/bin/tesseract',str(R/crops[0]['file']),'stdout','--psm','11'],capture_output=True,text=True,timeout=30);text=proc.stdout.strip()[:300];ocr={'status':'proposed' if text else 'abstained','text':text or None,'engine':'tesseract-5.5.2','scope':'unverified crop, may read background; never brand identity','raw_stderr':proc.stderr}
  except Exception as e:ocr={'status':'execution_error','text':None,'error':str(e)}
 prompt={'id':'whole','box':{'x':0,'y':0,'width':im.width,'height':im.height},'dino':True};dino=v.run_dino(im,[prompt]);parity=None
 if n<3:
  repeat=v.run_dino(im,[prompt]);a=dino['embeddings'][0]['vector'];b=repeat['embeddings'][0]['vector'];parity={'recipe':'existing run_dino full-frame call repeated from same original bytes, unmodified preprocessing','maxAbsDifference':max(abs(x-y) for x,y in zip(a,b)),'passed':a==b}
 result={'sha256':f['sha256'],'product':f['product'],'sam':sam,'samError':error,'crops':crops,'measurements':measures,'ocr':ocr,'dino':dino,'referenceParity':parity,'elapsedMs':round((time.perf_counter()-start)*1000,2)};target.write_text(json.dumps(result)+'\n');results.append(result);print(json.dumps({'photo':n+1,'total':len(photos),'sam':bool(mask),'ms':result['elapsedMs']}),flush=True)
(R/'specialists.results.json').write_text(json.dumps(results)+'\n')

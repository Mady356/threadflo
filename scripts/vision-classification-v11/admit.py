"""Frozen visual admission, source-object grouping and independently randomized review packets."""
import pathlib,json,hashlib,random,shutil,sys
from PIL import Image,ImageOps,ImageDraw
R=pathlib.Path(sys.argv[1]);W=pathlib.Path(__file__).resolve().parents[2];oldroot=W/'docs/vision/classification/benchmark';old=json.loads((oldroot/'manifest.frozen.json').read_text());p=json.loads((R/'expansion.proposed.json').read_text())['products'];by={r['candidate_id']:r for r in p}
admit=[2,3,5,8,9,10,13,15,18,19,20,22,24,28,29,31,33,34,35,37,41,45,55,60,61,62,63,64,65,66,68,69,70,72,76,78,82,90,92,104,108,112,118,131,133,134,135,140]
groups={8:[8,12,25,130],18:[18,27]}
products=[];used=set()
for n in admit:
 k=f'N{n:03}';r=json.loads(json.dumps(by[k]));r['id']=f'H{len(products)+1:03}';r['split']='heldout';r['admission']='one visually identifiable primary cap; source-object/design group conservatively deduplicated; exact SKU unverified';r['group_members']=[f'N{x:03}' for x in groups.get(n,[n])];r['grouping_evidence']='same named object, author and source description in sequential image series' if n in groups else 'single source photograph; uncertain repeated event designs excluded';r['photos']=[]
 for i in groups.get(n,[n]):
  s=by[f'N{i:03}'];r['photos'].append(s['photos'][0]|{'source_record_id':s['source_record_id'],'source_page':s['source_url']});used.add(f'N{i:03}')
 products.append(r)
# Audit perceptual near-duplicates, including different-resolution source deliveries. Do not silently discard by a score.
def dhash(f):
 im=ImageOps.exif_transpose(Image.open(f)).convert('L').resize((9,8));a=list(im.getdata());return sum((a[y*9+x]>a[y*9+x+1])<<(y*8+x) for y in range(8) for x in range(8))
oldprints=[(r['id'],f['sha256'],dhash(oldroot/f['file'])) for r in old['products'] for f in r['photos']];pairs=[]
for r in products:
 for f in r['photos']:
  h=dhash(R/f['file']);closest=min(((h^s).bit_count(),i,sha) for i,sha,s in oldprints)
  if closest[0]<=5:pairs.append({'candidate':r['id'],'photo':f['sha256'],'baseline':closest[1],'distance':closest[0]})
manifest={'schema':'threadflo.public-cap-expansion.v1','status':'source_roster_frozen_before_new_model_inference','original_products':60,'new_source_groups':len(products),'total_source_groups':60+len(products),'not_claimed':'verified commercial SKUs or unseen design identities; no merchant photos','new_photo_count':sum(len(r['photos']) for r in products),'products':products,'exclusions':[{'candidate_id':r['candidate_id'],'reason':'scene without a single sufficiently large primary cap, ambiguous collection, composite, isolated detail, or conservatively repeated design/event'} for r in p if r['candidate_id'] not in used],'near_duplicate_audit':pairs,'label_authorities':['source_metadata_only','independent_AI_A','independent_AI_B'],'human_labels':0}
(R/'expansion.frozen.json').write_text(json.dumps(manifest,indent=2)+'\n')
base=json.loads(pathlib.Path('/private/tmp/threadflo-visual-review-20261212/reviewer-a/packet.json').read_text());mapping={};photos=[(r,f) for r in products for f in r['photos']]
for side,seed in [('a',71298),('b',41032)]:
 dest=pathlib.Path('/private/tmp/threadflo-visual-review-20261212')/('heldout-'+side);(dest/'images').mkdir(parents=True,exist_ok=True);(dest/'sheets').mkdir(exist_ok=True);seq=photos.copy();random.Random(seed).shuffle(seq);records=[];mapping[side]={}
 for i,(r,f) in enumerate(seq,1):
  id='X'+str(i).zfill(3);file='images/'+id+pathlib.Path(f['file']).suffix;shutil.copyfile(R/f['file'],dest/file);records.append({'id':id,'file':file});mapping[side][id]={'product':r['id'],'sha256':f['sha256']}
 packet=base|{'reviewer':'heldout_'+side,'photos':records};(dest/'packet.json').write_text(json.dumps(packet,indent=2)+'\n');shutil.copyfile('/private/tmp/threadflo-visual-review-20261212/reviewer-a/INSTRUCTIONS.txt',dest/'INSTRUCTIONS.txt');(dest/'PACKET_SHA256.txt').write_text(hashlib.sha256((dest/'packet.json').read_bytes()).hexdigest()+'\n')
 for k in range(0,len(records),6):
  sheet=Image.new('RGB',(1800,940),'#eee');draw=ImageDraw.Draw(sheet)
  for j,rec in enumerate(records[k:k+6]):
   im=ImageOps.exif_transpose(Image.open(dest/rec['file'])).convert('RGB');im.thumbnail((575,420));x=(j%3)*600;y=(j//3)*470;sheet.paste(im,(x+(600-im.width)//2,y+40+(420-im.height)//2));draw.text((x+12,y+10),rec['id'],fill='black',font_size=24)
  sheet.save(dest/'sheets'/f'{k//6+1:02}.jpg')
(R/'heldout-review-mapping.private.json').write_text(json.dumps(mapping,indent=2)+'\n');print(json.dumps({k:manifest[k] for k in ['new_source_groups','total_source_groups','new_photo_count','near_duplicate_audit']}))
